import { withAudit } from '@/lib/audit';
import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import connectToDatabase from '@/lib/mongodb';
import User from '@/models/User';
import {
  comparePassword,
  hashPassword,
  signAdminTwoFactorChallenge,
  signToken,
  verifyAdminTwoFactorChallenge,
} from '@/lib/auth';
import { decryptPassword } from '@/lib/crypto';
import {
  generateSixDigitOtp,
  hashOtp,
  sendVerificationOtpEmail,
  verifyOtpHash,
} from '@/lib/email';
import {
  enforceRateLimits,
  getClientIp,
  rateLimitExceededResponse,
} from '@/lib/rateLimit';
import { verifyTotpCode } from '@/lib/totp';

// Pre-computed dummy bcrypt hash so non-existent emails take similar time to real password checks
const DUMMY_BCRYPT_HASH =
  '$2b$12$C6UzMDM.H6dfI/f/IKcEeO9Y7vM9N6W1F3oK0d7z6qK0W5mM8e2iW';

function maskEmailAddress(email: string): string {
  const [local = '', domain = ''] = email.split('@');
  if (!domain) return '***';
  const visible = local.slice(0, Math.min(2, local.length));
  return `${visible}${'•'.repeat(Math.max(2, local.length - visible.length))}@${domain}`;
}

function safeStringEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

async function handlePOST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => ({}));
    const { email, password, twoFactorCode, twoFactorChallengeToken } = body;

    if (!email || !password) {
      return NextResponse.json(
        { error: 'Email and password are required' },
        { status: 400 }
      );
    }

    const normalizedEmail = String(email).toLowerCase().trim();
    const clientIp = getClientIp(req);

    const rateCheck = await enforceRateLimits([
      {
        scope: 'auth_login_ip',
        identifier: clientIp,
        maxRequests: 12,
        windowSeconds: 15 * 60,
      },
      {
        scope: 'auth_login_email',
        identifier: normalizedEmail,
        maxRequests: 8,
        windowSeconds: 15 * 60,
      },
    ]);
    if (!rateCheck.allowed) {
      return rateLimitExceededResponse(rateCheck.retryAfterSeconds);
    }

    const verifyAdminTwoFactorIfEnabled = (adminDoc: {
      _id?: unknown;
      email: string;
      name: string;
      twoFactorEnabled?: boolean;
      twoFactorSecretEncrypted?: {
        encrypted?: string;
        iv?: string;
        tag?: string;
      };
    } | null): NextResponse | null => {
      if (
        !adminDoc?.twoFactorEnabled ||
        !adminDoc.twoFactorSecretEncrypted?.encrypted ||
        !adminDoc.twoFactorSecretEncrypted.iv ||
        !adminDoc.twoFactorSecretEncrypted.tag
      ) {
        return null;
      }

      const cleanCode = String(twoFactorCode || '').replace(/\s+/g, '').trim();
      const cleanChallenge =
        typeof twoFactorChallengeToken === 'string'
          ? twoFactorChallengeToken.trim()
          : '';
      const maskedEmail = maskEmailAddress(
        process.env.ADMIN_OTP_EMAIL?.trim() || adminDoc.email
      );

      if (!cleanCode || !cleanChallenge) {
        const challenge = signAdminTwoFactorChallenge({
          userId: String(adminDoc._id || 'admin_master'),
          email: adminDoc.email,
          name: adminDoc.name || 'Platform Admin',
        });
        return NextResponse.json({
          success: false,
          requiresTwoFactor: true,
          twoFactorChallengeToken: challenge,
          maskedEmail,
          message:
            'Enter the 6-digit code from your Authenticator app to open the Admin Portal.',
        });
      }

      const verifiedChallenge = verifyAdminTwoFactorChallenge(cleanChallenge);
      if (
        !verifiedChallenge ||
        verifiedChallenge.email !== adminDoc.email.toLowerCase().trim()
      ) {
        return NextResponse.json(
          { error: '2FA session expired. Please sign in again.' },
          { status: 401 }
        );
      }

      let isTotpValid = false;
      try {
        const secret = decryptPassword(
          adminDoc.twoFactorSecretEncrypted.encrypted,
          adminDoc.twoFactorSecretEncrypted.iv,
          adminDoc.twoFactorSecretEncrypted.tag
        );
        isTotpValid = verifyTotpCode(secret, cleanCode);
      } catch {
        isTotpValid = false;
      }

      const isEmailFallbackValid = Boolean(
        verifiedChallenge.emailOtpHash &&
        verifyOtpHash(cleanCode, verifiedChallenge.emailOtpHash)
      );

      if (!isTotpValid && !isEmailFallbackValid) {
        return NextResponse.json(
          {
            error:
              'Invalid 6-digit code. Check your Authenticator app (or request an email backup code).',
          },
          { status: 401 }
        );
      }

      return null;
    };

    // 1. Check dedicated Admin credentials only when explicitly configured via env
    const adminEmail = process.env.ADMIN_EMAIL?.toLowerCase().trim();
    const adminPassword = process.env.ADMIN_PASSWORD;

    if (
      adminEmail &&
      adminPassword &&
      normalizedEmail === adminEmail &&
      safeStringEqual(String(password), adminPassword)
    ) {
      let adminId = 'admin_master';
      let adminName = 'Platform Admin';
      let adminUserDoc: {
        _id?: unknown;
        email: string;
        name: string;
        twoFactorEnabled?: boolean;
        twoFactorSecretEncrypted?: {
          encrypted?: string;
          iv?: string;
          tag?: string;
        };
      } | null = null;

      try {
        await connectToDatabase();
        let adminUser = await User.findOne({ email: adminEmail }).select(
          '+twoFactorSecretEncrypted'
        );
        if (!adminUser) {
          const passwordHash = await hashPassword(adminPassword);
          adminUser = await User.create({
            name: 'Platform Admin',
            email: adminEmail,
            password: passwordHash,
            role: 'ADMIN',
            emailVerified: true,
          });
        } else if (adminUser.role !== 'ADMIN') {
          adminUser.role = 'ADMIN';
          await adminUser.save();
        }
        adminId = String(adminUser._id);
        adminName = adminUser.name;
        adminUserDoc = adminUser;
      } catch {
        // Allow Admin login even if MongoDB is temporarily unreachable
      }

      const twoFactorGate = verifyAdminTwoFactorIfEnabled(adminUserDoc);
      if (twoFactorGate) {
        return twoFactorGate;
      }

      const token = signToken({
        userId: adminId,
        email: adminEmail,
        name: adminName,
        role: 'ADMIN',
      });

      const response = NextResponse.json({
        success: true,
        user: {
          id: adminId,
          name: adminName,
          email: adminEmail,
          role: 'ADMIN',
          emailVerified: true,
          walletBalance: 0,
          escrowBalance: 0,
          totalWithdrawn: 0,
          notifications: [],
        },
      });

      response.cookies.set('token', token, {
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production',
        sameSite: 'lax',
        path: '/',
        maxAge: 60 * 60 * 24 * 7,
      });

      return response;
    }

    // 2. Standard User (COPIER / TRADER) authentication via MongoDB
    try {
      await connectToDatabase();
    } catch {
      return NextResponse.json(
        { error: 'Service temporarily unavailable. Please try again shortly.' },
        { status: 503 }
      );
    }

    const user = await User.findOne({ email: normalizedEmail }).select(
      '+password +twoFactorSecretEncrypted'
    );

    if (!user || !user.password) {
      // Mitigate timing-based email enumeration
      await comparePassword(String(password), DUMMY_BCRYPT_HASH).catch(() => false);
      return NextResponse.json(
        { error: 'Invalid email or password.' },
        { status: 401 }
      );
    }

    if (user.isSuspended) {
      return NextResponse.json(
        { error: 'Your account has been suspended by the platform administrator.' },
        { status: 403 }
      );
    }

    const isMatch = await comparePassword(String(password), user.password);
    if (!isMatch) {
      return NextResponse.json(
        { error: 'Invalid email or password.' },
        { status: 401 }
      );
    }

    if (user.role === 'ADMIN') {
      const twoFactorGate = verifyAdminTwoFactorIfEnabled(user);
      if (twoFactorGate) {
        return twoFactorGate;
      }
    }

    if (!user.emailVerified && user.role !== 'ADMIN') {
      const otp = generateSixDigitOtp();
      user.emailVerificationOtpHash = hashOtp(otp);
      user.emailVerificationExpiresAt = new Date(Date.now() + 15 * 60 * 1000);
      await user.save();
      await sendVerificationOtpEmail({
        to: user.email,
        name: user.name,
        role: user.role,
        otp,
      }).catch(() => null);
    }

    const token = signToken({
      userId: String(user._id),
      email: user.email,
      name: user.name,
      role: user.role,
    });

    const isEmailVerified = user.role === 'ADMIN' ? true : Boolean(user.emailVerified);

    const response = NextResponse.json({
      success: true,
      requiresVerification: !isEmailVerified,
      user: {
        id: String(user._id),
        name: user.name,
        email: user.email,
        role: user.role,
        emailVerified: isEmailVerified,
        walletBalance: user.walletBalance || 0,
        escrowBalance: user.escrowBalance || 0,
        totalWithdrawn: user.totalWithdrawn || 0,
        payoutBank: user.payoutBank || '',
        payoutAccount: user.payoutAccount || '',
        notifications: user.notifications || [],
        mt5Account: user.mt5Account
          ? {
            server: user.mt5Account.server,
            login: user.mt5Account.login,
            accountType: user.mt5Account.accountType,
            connectedAt: user.mt5Account.connectedAt?.toISOString(),
          }
          : undefined,
      },
    });

    response.cookies.set('token', token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      path: '/',
      maxAge: 60 * 60 * 24 * 7,
    });

    return response;
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Login failed';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export const POST = withAudit(handlePOST);
