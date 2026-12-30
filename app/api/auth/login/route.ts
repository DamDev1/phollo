import { withAudit } from '@/lib/audit';
import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import connectToDatabase from '@/lib/mongodb';
import User from '@/models/User';
import {
  comparePassword,
  hashPassword,
  signAdminOtpChallenge,
  signToken,
  verifyAdminOtpChallenge,
} from '@/lib/auth';
import {
  generateSixDigitOtp,
  hashOtp,
  sendAdminLoginOtpEmail,
  sendVerificationOtpEmail,
  verifyOtpHash,
} from '@/lib/email';
import {
  enforceRateLimits,
  getClientIp,
  rateLimitExceededResponse,
} from '@/lib/rateLimit';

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
    const { email, password, adminOtp, adminChallengeToken } = body;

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

    // 1. Check dedicated Admin credentials only when explicitly configured via env
    const adminEmail = process.env.ADMIN_EMAIL?.toLowerCase().trim();
    const adminPassword = process.env.ADMIN_PASSWORD;

    if (
      adminEmail &&
      adminPassword &&
      normalizedEmail === adminEmail &&
      safeStringEqual(String(password), adminPassword)
    ) {
      const requireAdminOtp = process.env.ADMIN_REQUIRE_OTP?.trim().toLowerCase() === 'true';
      if (requireAdminOtp) {
        const otpDestination = process.env.ADMIN_OTP_EMAIL?.trim() || adminEmail;
        const cleanAdminOtp = String(adminOtp || '').replace(/\s+/g, '').trim();
        const cleanChallenge = typeof adminChallengeToken === 'string' ? adminChallengeToken.trim() : '';

        if (!cleanAdminOtp || !cleanChallenge) {
          const otp = generateSixDigitOtp();
          const challenge = signAdminOtpChallenge(adminEmail, hashOtp(otp));
          const sent = await sendAdminLoginOtpEmail({
            to: otpDestination,
            otp,
            ipAddress: clientIp,
          });
          if (!sent.delivered) {
            return NextResponse.json(
              {
                error:
                  'Admin 2FA code could not be emailed. Check RESEND_API_KEY and ADMIN_OTP_EMAIL configuration.',
              },
              { status: 503 }
            );
          }

          return NextResponse.json({
            success: false,
            requiresAdminOtp: true,
            adminChallengeToken: challenge,
            maskedEmail: maskEmailAddress(otpDestination),
            message: `Enter the 6-digit security code sent to ${maskEmailAddress(otpDestination)}.`,
          });
        }

        const verifiedChallenge = verifyAdminOtpChallenge(cleanChallenge);
        if (
          !verifiedChallenge ||
          verifiedChallenge.email !== adminEmail ||
          !verifyOtpHash(cleanAdminOtp, verifiedChallenge.otpHash)
        ) {
          return NextResponse.json(
            { error: 'Invalid or expired admin security code. Please try again.' },
            { status: 401 }
          );
        }
      }
      let adminId = 'admin_master';
      let adminName = 'Platform Admin';

      try {
        await connectToDatabase();
        let adminUser = await User.findOne({ email: adminEmail });
        if (!adminUser) {
          const passwordHash = await hashPassword(adminPassword);
          adminUser = await User.create({
            name: 'Platform Admin',
            email: adminEmail,
            password: passwordHash,
            role: 'ADMIN',
          });
        } else if (adminUser.role !== 'ADMIN') {
          adminUser.role = 'ADMIN';
          await adminUser.save();
        }
        adminId = String(adminUser._id);
        adminName = adminUser.name;
      } catch {
        // Allow Admin login even if MongoDB is temporarily unreachable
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

    const user = await User.findOne({ email: normalizedEmail }).select('+password');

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
