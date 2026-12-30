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
