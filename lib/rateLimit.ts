import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import connectToDatabase from '@/lib/mongodb';
import RateLimitBucket from '@/models/RateLimitBucket';

export function getClientIp(req: NextRequest): string {
  const cfIp = req.headers.get('cf-connecting-ip')?.trim();
  if (cfIp) return cfIp;

  const forwarded = req.headers.get('x-forwarded-for');
  if (forwarded) {
    const first = forwarded.split(',')[0]?.trim();
    if (first) return first;
  }

  const realIp = req.headers.get('x-real-ip')?.trim();
  if (realIp) return realIp;

  return 'unknown';
}

function hashIdentifier(raw: string): string {
  return crypto
    .createHash('sha256')
    .update(String(raw || '').toLowerCase().trim())
    .digest('hex')
    .slice(0, 32);
}

export interface RateLimitRule {
  scope: string;
  identifier: string;
  maxRequests: number;
  windowSeconds: number;
}

export interface RateLimitResult {
  allowed: boolean;
  retryAfterSeconds: number;
}

/**
 * MongoDB-backed fixed-window rate limiter safe for Vercel Serverless (shared across all instances).
 * Fails open gracefully if MongoDB is temporarily unreachable so DB blips never brick auth.
 */
export async function enforceRateLimits(
  rules: RateLimitRule[]
): Promise<RateLimitResult> {
  if (rules.length === 0) {
    return { allowed: true, retryAfterSeconds: 0 };
  }

  try {
    await connectToDatabase();
  } catch {
    return { allowed: true, retryAfterSeconds: 0 };
  }

  const nowMs = Date.now();
  let blockedRetrySec = 0;

  for (const rule of rules) {
    if (!rule.identifier) continue;
    const windowMs = rule.windowSeconds * 1000;
    const windowBucket = Math.floor(nowMs / windowMs);
    const expiresAt = new Date((windowBucket + 1) * windowMs);
    const key = `${rule.scope}:${windowBucket}:${hashIdentifier(rule.identifier)}`;

    try {
      const doc = await RateLimitBucket.findOneAndUpdate(
        { key },
        {
          $inc: { count: 1 },
          $setOnInsert: { expiresAt },
        },
        { upsert: true, new: true }
      ).lean();

      if (doc && doc.count > rule.maxRequests) {
        const retrySec = Math.max(
          1,
          Math.ceil((expiresAt.getTime() - nowMs) / 1000)
        );
        if (retrySec > blockedRetrySec) {
          blockedRetrySec = retrySec;
        }
      }
    } catch {
      // Ignore transient duplicate-key races or DB errors
    }
  }

  if (blockedRetrySec > 0) {
    return { allowed: false, retryAfterSeconds: blockedRetrySec };
  }

  return { allowed: true, retryAfterSeconds: 0 };
}

export function rateLimitExceededResponse(
  retryAfterSeconds: number,
  customMessage?: string
): NextResponse {
  const mins = Math.max(1, Math.ceil(retryAfterSeconds / 60));
  const message =
    customMessage ||
    `Too many attempts. Please wait ${mins} ${mins === 1 ? 'minute' : 'minutes'} and try again.`;
  const res = NextResponse.json({ error: message }, { status: 429 });
  res.headers.set('Retry-After', String(Math.max(1, retryAfterSeconds)));
  return res;
}
