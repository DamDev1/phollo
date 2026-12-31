import { NextRequest, NextResponse } from 'next/server';
import { withAudit } from '@/lib/audit';
import {
  signAdminTwoFactorChallenge,
  verifyAdminTwoFactorChallenge,
} from '@/lib/auth';
import {
  generateSixDigitOtp,
  hashOtp,
  sendAdminTwoFactorEmailOtp,
} from '@/lib/email';
import {
  enforceRateLimits,
  getClientIp,
  rateLimitExceededResponse,
} from '@/lib/rateLimit';

function maskEmail(email: string): string {
  const [local = '', domain = ''] = email.split('@');
  if (!domain) return '***';
  const visible = local.slice(0, Math.min(2, local.length));
  return `${visible}${'•'.repeat(Math.max(2, local.length - visible.length))}@${domain}`;
}

async function handlePOST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => ({}));
    const rawToken =
      typeof body.twoFactorChallengeToken === 'string'
        ? body.twoFactorChallengeToken.trim()
        : '';

    if (!rawToken) {
      return NextResponse.json(
        { error: 'Your sign-in session expired. Please enter your password again.' },
        { status: 400 }
      );
    }

    const challenge = verifyAdminTwoFactorChallenge(rawToken);
    if (!challenge) {
      return NextResponse.json(
        { error: 'Your sign-in session expired. Please enter your password again.' },
        { status: 401 }
      );
    }

    const clientIp = getClientIp(req);
    const rateCheck = await enforceRateLimits([
      {
        scope: 'admin_2fa_email_ip',
        identifier: clientIp,
        maxRequests: 4,
        windowSeconds: 15 * 60,
      },
      {
        scope: 'admin_2fa_email_target',
        identifier: challenge.email,
        maxRequests: 3,
        windowSeconds: 15 * 60,
      },
    ]);
    if (!rateCheck.allowed) {
      return rateLimitExceededResponse(rateCheck.retryAfterSeconds);
    }

    const otp = generateSixDigitOtp();
    const destination =
      process.env.ADMIN_OTP_EMAIL?.trim() || challenge.email;

    const sent = await sendAdminTwoFactorEmailOtp({
      to: destination,
      otp,
      ipAddress: clientIp,
    });

    if (!sent.delivered) {
      return NextResponse.json(
        {
          error:
            sent.error ||
            'Could not deliver the backup email code. Please use your authenticator app.',
        },
        { status: 503 }
      );
    }

    const upgradedToken = signAdminTwoFactorChallenge({
      userId: challenge.userId,
      email: challenge.email,
      name: challenge.name,
      emailOtpHash: hashOtp(otp),
    });

    return NextResponse.json({
      success: true,
      twoFactorChallengeToken: upgradedToken,
      maskedEmail: maskEmail(destination),
      message: `A 6-digit backup code has been sent to ${maskEmail(destination)}.`,
    });
  } catch (error: unknown) {
    const message =
      error instanceof Error ? error.message : 'Failed to send backup email code';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export const POST = withAudit(handlePOST);
