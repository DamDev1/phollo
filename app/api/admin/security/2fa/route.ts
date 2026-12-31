import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { withAudit } from '@/lib/audit';
import connectToDatabase from '@/lib/mongodb';
import User from '@/models/User';
import {
  comparePassword,
  hashPassword,
  signAdminTwoFactorSetupToken,
  verifyAdminTwoFactorSetupToken,
  verifyToken,
} from '@/lib/auth';
import { decryptPassword, encryptPassword } from '@/lib/crypto';
import {
  buildOtpAuthUri,
  generateTotpSecret,
  verifyTotpCode,
} from '@/lib/totp';

function safeStringEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

async function resolveAdminUser(req: NextRequest) {
  const token = req.cookies.get('token')?.value;
  if (!token) return null;
  const payload = verifyToken(token);
  if (!payload || payload.role !== 'ADMIN') return null;

  await connectToDatabase();

  let adminUser =
    payload.userId !== 'admin_master'
      ? await User.findById(payload.userId).select('+password +twoFactorSecretEncrypted')
      : null;

  if (!adminUser) {
    adminUser = await User.findOne({ email: payload.email.toLowerCase().trim() }).select(
      '+password +twoFactorSecretEncrypted'
    );
  }

  if (!adminUser) {
    const envPass = process.env.ADMIN_PASSWORD || crypto.randomBytes(24).toString('hex');
    const hashed = await hashPassword(envPass);
    adminUser = await User.create({
      name: payload.name || 'Platform Admin',
      email: payload.email.toLowerCase().trim(),
      password: hashed,
      role: 'ADMIN',
      emailVerified: true,
    });
  }

  return adminUser;
}

async function handleGET(req: NextRequest) {
  try {
    const adminUser = await resolveAdminUser(req);
    if (!adminUser) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const enabled = Boolean(
      adminUser.twoFactorEnabled && adminUser.twoFactorSecretEncrypted?.encrypted
    );

    return NextResponse.json({
      enabled,
      enabledAt: adminUser.twoFactorEnabledAt
        ? adminUser.twoFactorEnabledAt.toISOString()
        : null,
      adminEmail: adminUser.email,
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Failed to load 2FA status';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

async function handlePOST(req: NextRequest) {
  try {
    const adminUser = await resolveAdminUser(req);
    if (!adminUser) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const body = await req.json().catch(() => ({}));
    const action = String(body.action || '').toUpperCase().trim();

    if (action === 'BEGIN_SETUP') {
      const secret = generateTotpSecret();
      const otpauthUri = buildOtpAuthUri({
        issuer: 'Phollo Admin',
        accountName: adminUser.email,
        secret,
      });
      const setupToken = signAdminTwoFactorSetupToken({
        userId: String(adminUser._id),
        email: adminUser.email,
        secret,
      });

      return NextResponse.json({
        success: true,
        secret,
        otpauthUri,
        setupToken,
        adminEmail: adminUser.email,
      });
    }

    if (action === 'ENABLE') {
      const setupToken = typeof body.setupToken === 'string' ? body.setupToken.trim() : '';
      const code = String(body.code || '').replace(/\s+/g, '').trim();

      if (!setupToken || !/^\d{6}$/.test(code)) {
        return NextResponse.json(
          { error: 'Enter the 6-digit code shown in your authenticator app.' },
          { status: 400 }
        );
      }

      const verifiedSetup = verifyAdminTwoFactorSetupToken(setupToken);
      if (
        !verifiedSetup ||
        verifiedSetup.userId !== String(adminUser._id) ||
        verifiedSetup.email !== adminUser.email.toLowerCase().trim()
      ) {
        return NextResponse.json(
          { error: 'Setup session expired. Please click Set up Authenticator App again.' },
          { status: 400 }
        );
      }

      if (!verifyTotpCode(verifiedSetup.secret, code)) {
        return NextResponse.json(
          {
            error:
              'That 6-digit code did not match. Double-check the code in Google Authenticator / Authy and try again.',
          },
          { status: 400 }
        );
      }

      const encrypted = encryptPassword(verifiedSetup.secret);
      adminUser.twoFactorEnabled = true;
      adminUser.twoFactorEnabledAt = new Date();
      adminUser.twoFactorSecretEncrypted = {
        encrypted: encrypted.encrypted,
        iv: encrypted.iv,
        tag: encrypted.tag,
      };
      await adminUser.save();

      return NextResponse.json({
        success: true,
        enabled: true,
        enabledAt: adminUser.twoFactorEnabledAt.toISOString(),
        message: 'Admin Authenticator 2FA is now active on your account.',
      });
    }

    if (action === 'DISABLE') {
      const password = String(body.password || '');
      const code = String(body.code || '').replace(/\s+/g, '').trim();

      if (!password) {
        return NextResponse.json(
          { error: 'Enter your Admin password to turn off 2FA.' },
          { status: 400 }
        );
      }

      const envAdminPass = process.env.ADMIN_PASSWORD;
      const matchesEnvPass =
        Boolean(envAdminPass) && safeStringEqual(password, String(envAdminPass));
      const matchesDbPass = adminUser.password
        ? await comparePassword(password, adminUser.password)
        : false;

      if (!matchesEnvPass && !matchesDbPass) {
        return NextResponse.json(
          { error: 'Incorrect Admin password.' },
          { status: 401 }
        );
      }

      if (adminUser.twoFactorEnabled && adminUser.twoFactorSecretEncrypted?.encrypted) {
        if (!/^\d{6}$/.test(code)) {
          return NextResponse.json(
            { error: 'Enter your current 6-digit authenticator code to turn off 2FA.' },
            { status: 400 }
          );
        }
        const plainSecret = decryptPassword(
          adminUser.twoFactorSecretEncrypted.encrypted,
          adminUser.twoFactorSecretEncrypted.iv,
          adminUser.twoFactorSecretEncrypted.tag
        );
        if (!verifyTotpCode(plainSecret, code)) {
          return NextResponse.json(
            { error: 'Invalid 6-digit authenticator code.' },
            { status: 401 }
          );
        }
      }

      adminUser.twoFactorEnabled = false;
      adminUser.twoFactorEnabledAt = undefined;
      adminUser.twoFactorSecretEncrypted = undefined;
      await adminUser.save();

      return NextResponse.json({
        success: true,
        enabled: false,
        enabledAt: null,
        message: 'Admin 2FA has been disabled.',
      });
    }

    return NextResponse.json({ error: 'Unsupported 2FA action.' }, { status: 400 });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : '2FA operation failed';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export const GET = withAudit(handleGET);
export const POST = withAudit(handlePOST);
