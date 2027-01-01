import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { withAudit } from '@/lib/audit';
import connectToDatabase from '@/lib/mongodb';
import WaitlistEntry, { WaitlistRole } from '@/models/WaitlistEntry';
import { getPlatformSettings } from '@/models/PlatformSettings';
import { sendWaitlistConfirmationEmail } from '@/lib/email';
import {
  enforceRateLimits,
  getClientIp,
  rateLimitExceededResponse,
} from '@/lib/rateLimit';

function generateReferralCode(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = crypto.randomBytes(6);
  let suffix = '';
  for (let i = 0; i < 6; i++) {
    suffix += alphabet[bytes[i] % alphabet.length];
  }
  return `PH${suffix}`;
}

function getBaseUrl(req: NextRequest): string {
  const envUrl =
    process.env.NEXT_PUBLIC_APP_URL?.trim() || process.env.APP_URL?.trim();
  if (envUrl) return envUrl.replace(/\/+$/, '');
  return req.nextUrl.origin.replace(/\/+$/, '');
}

async function handleGET() {
  try {
    await connectToDatabase();
    const [settings, totalCount] = await Promise.all([
      getPlatformSettings(),
      WaitlistEntry.countDocuments({}),
    ]);

    return NextResponse.json({
      waitlistModeEnabled: Boolean(settings.waitlistModeEnabled),
      signupsDisabled: Boolean(settings.signupsDisabled),
      totalCount,
    });
  } catch {
    return NextResponse.json({
      waitlistModeEnabled: false,
      signupsDisabled: false,
      totalCount: 0,
    });
  }
}

async function handlePOST(req: NextRequest) {
  try {
    const clientIp = getClientIp(req);
    const rateCheck = await enforceRateLimits([
      {
        scope: 'waitlist_signup_ip',
        identifier: clientIp,
        maxRequests: 8,
        windowSeconds: 15 * 60,
      },
    ]);
    if (!rateCheck.allowed) {
      return rateLimitExceededResponse(rateCheck.retryAfterSeconds);
    }

    const body = await req.json().catch(() => ({}));
    const name = typeof body.name === 'string' ? body.name.trim().slice(0, 80) : '';
    const email =
      typeof body.email === 'string' ? body.email.toLowerCase().trim() : '';
    const rawRole = String(body.role || 'COPIER').toUpperCase().trim();
    const role: WaitlistRole = rawRole === 'TRADER' ? 'TRADER' : 'COPIER';
    const contactHandle =
      typeof body.contactHandle === 'string'
        ? body.contactHandle.trim().slice(0, 80)
        : '';
    const referredBy =
      typeof body.ref === 'string'
        ? body.ref.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 16)
        : '';

    if (name.length < 2) {
      return NextResponse.json(
        { error: 'Please enter your name.' },
        { status: 400 }
      );
    }

    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return NextResponse.json(
        { error: 'Please enter a valid email address.' },
        { status: 400 }
      );
    }

    await connectToDatabase();

    const baseUrl = getBaseUrl(req);
    const existing = await WaitlistEntry.findOne({ email });
    if (existing) {
      // Update optional contact handle if user adds one later
      if (contactHandle && !existing.contactHandle) {
        existing.contactHandle = contactHandle;
        await existing.save().catch(() => null);
      }

      return NextResponse.json({
        success: true,
        alreadyJoined: true,
        entry: {
          name: existing.name,
          email: existing.email,
          role: existing.role,
          status: existing.status,
          position: existing.position,
          referralCode: existing.referralCode,
          referralsCount: existing.referralsCount || 0,
          referralUrl: `${baseUrl}/waitlist?ref=${encodeURIComponent(existing.referralCode)}`,
        },
        message: `You're already on the waitlist at spot #${existing.position}.`,
      });
    }

    // Determine next sequential position
    const latest = await WaitlistEntry.findOne({})
      .sort({ position: -1 })
      .select('position')
      .lean();
    const nextPosition = (latest?.position || 0) + 1;

    // Validate referral code (ignore self or invalid codes)
    let validReferrerCode: string | undefined;
    if (referredBy) {
      const referrer = await WaitlistEntry.findOne({ referralCode: referredBy });
      if (referrer && referrer.email !== email) {
        validReferrerCode = referrer.referralCode;
      }
    }

    let referralCode = generateReferralCode();
    for (let attempt = 0; attempt < 5; attempt++) {
      const exists = await WaitlistEntry.exists({ referralCode });
      if (!exists) break;
      referralCode = generateReferralCode();
    }

    const created = await WaitlistEntry.create({
      name,
      email,
      role,
      ...(contactHandle ? { contactHandle } : {}),
      status: 'WAITING',
      referralCode,
      ...(validReferrerCode ? { referredBy: validReferrerCode } : {}),
      referralsCount: 0,
      position: nextPosition,
    });

    if (validReferrerCode) {
      await WaitlistEntry.updateOne(
        { referralCode: validReferrerCode },
        { $inc: { referralsCount: 1 } }
      ).catch(() => null);
    }

    const referralUrl = `${baseUrl}/waitlist?ref=${encodeURIComponent(created.referralCode)}`;

    await sendWaitlistConfirmationEmail({
      to: created.email,
      name: created.name,
      role: created.role,
      position: created.position,
      referralUrl,
    }).catch(() => null);

    return NextResponse.json(
      {
        success: true,
        alreadyJoined: false,
        entry: {
          name: created.name,
          email: created.email,
          role: created.role,
          status: created.status,
          position: created.position,
          referralCode: created.referralCode,
          referralsCount: 0,
          referralUrl,
        },
        message: `You're #${created.position} on the Phollo waitlist!`,
      },
      { status: 201 }
    );
  } catch (error: unknown) {
    const message =
      error instanceof Error ? error.message : 'Unable to join waitlist right now.';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export const GET = withAudit(handleGET);
export const POST = withAudit(handlePOST);
