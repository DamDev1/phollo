import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import { UserRole } from '@/types';

function getJwtSecret(): string {
  const secret = process.env.JWT_SECRET?.trim();
  if (!secret) {
    throw new Error('JWT_SECRET environment variable is required.');
  }
  return secret;
}

export interface TokenPayload {
  userId: string;
  email: string;
  name: string;
  role: UserRole;
}

export async function hashPassword(password: string): Promise<string> {
  const salt = await bcrypt.genSalt(12);
  return bcrypt.hash(password, salt);
}

export async function comparePassword(password: string, hash: string): Promise<boolean> {
  return bcrypt.compare(password, hash);
}

export function signToken(payload: TokenPayload): string {
  return jwt.sign(payload, getJwtSecret(), {
    expiresIn: '7d',
  });
}

export function verifyToken(token: string): TokenPayload | null {
  try {
    return jwt.verify(token, getJwtSecret()) as TokenPayload;
  } catch {
    return null;
  }
}

export interface AdminTwoFactorChallenge {
  userId: string;
  email: string;
  name: string;
  emailOtpHash?: string;
}

interface AdminTwoFactorChallengeJwt extends AdminTwoFactorChallenge {
  purpose: 'admin_2fa_challenge';
}

export function signAdminTwoFactorChallenge(
  payload: AdminTwoFactorChallenge
): string {
  const full: AdminTwoFactorChallengeJwt = {
    purpose: 'admin_2fa_challenge',
    userId: payload.userId,
    email: payload.email.toLowerCase().trim(),
    name: payload.name,
    ...(payload.emailOtpHash ? { emailOtpHash: payload.emailOtpHash } : {}),
  };
  return jwt.sign(full, getJwtSecret(), { expiresIn: '10m' });
}

export function verifyAdminTwoFactorChallenge(
  token: string
): AdminTwoFactorChallenge | null {
  try {
    const decoded = jwt.verify(
      token,
      getJwtSecret()
    ) as Partial<AdminTwoFactorChallengeJwt>;
    if (
      decoded &&
      decoded.purpose === 'admin_2fa_challenge' &&
      typeof decoded.userId === 'string' &&
      typeof decoded.email === 'string' &&
      typeof decoded.name === 'string'
    ) {
      return {
        userId: decoded.userId,
        email: decoded.email,
        name: decoded.name,
        ...(typeof decoded.emailOtpHash === 'string'
          ? { emailOtpHash: decoded.emailOtpHash }
          : {}),
      };
    }
    return null;
  } catch {
    return null;
  }
}

interface AdminTwoFactorSetupJwt {
  purpose: 'admin_2fa_setup';
  userId: string;
  email: string;
  secret: string;
}

export function signAdminTwoFactorSetupToken(params: {
  userId: string;
  email: string;
  secret: string;
}): string {
  const payload: AdminTwoFactorSetupJwt = {
    purpose: 'admin_2fa_setup',
    userId: params.userId,
    email: params.email.toLowerCase().trim(),
    secret: params.secret,
  };
  return jwt.sign(payload, getJwtSecret(), { expiresIn: '15m' });
}

export function verifyAdminTwoFactorSetupToken(
  token: string
): { userId: string; email: string; secret: string } | null {
  try {
    const decoded = jwt.verify(
      token,
      getJwtSecret()
    ) as Partial<AdminTwoFactorSetupJwt>;
    if (
      decoded &&
      decoded.purpose === 'admin_2fa_setup' &&
      typeof decoded.userId === 'string' &&
      typeof decoded.email === 'string' &&
      typeof decoded.secret === 'string'
    ) {
      return {
        userId: decoded.userId,
        email: decoded.email,
        secret: decoded.secret,
      };
    }
    return null;
  } catch {
    return null;
  }
}

interface AdminOtpChallengePayload {
  purpose: 'admin_otp_challenge';
  email: string;
  otpHash: string;
}

export function signAdminOtpChallenge(email: string, otpHash: string): string {
  const payload: AdminOtpChallengePayload = {
    purpose: 'admin_otp_challenge',
    email: email.toLowerCase().trim(),
    otpHash,
  };
  return jwt.sign(payload, getJwtSecret(), {
    expiresIn: '10m',
  });
}

export function verifyAdminOtpChallenge(
  token: string
): { email: string; otpHash: string } | null {
  try {
    const decoded = jwt.verify(token, getJwtSecret()) as Partial<AdminOtpChallengePayload>;
    if (
      decoded &&
      decoded.purpose === 'admin_otp_challenge' &&
      typeof decoded.email === 'string' &&
      typeof decoded.otpHash === 'string'
    ) {
      return { email: decoded.email, otpHash: decoded.otpHash };
    }
    return null;
  } catch {
    return null;
  }
}
