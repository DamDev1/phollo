import crypto from 'crypto';

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const TOTP_STEP_SECONDS = 30;
const TOTP_DIGITS = 6;

export function encodeBase32(buffer: Buffer): string {
  let bits = 0;
  let value = 0;
  let output = '';

  for (let i = 0; i < buffer.length; i++) {
    value = (value << 8) | buffer[i];
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }

  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }

  return output;
}

export function decodeBase32(secret: string): Buffer {
  const cleaned = String(secret || '')
    .toUpperCase()
    .replace(/[\s=-]+/g, '');
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];

  for (let i = 0; i < cleaned.length; i++) {
    const idx = BASE32_ALPHABET.indexOf(cleaned[i]);
    if (idx === -1) {
      throw new Error('Invalid Base32 TOTP secret.');
    }
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }

  return Buffer.from(bytes);
}

/** Generates a 160-bit RFC 6238 TOTP secret encoded as Base32 (32 chars). */
export function generateTotpSecret(): string {
  return encodeBase32(crypto.randomBytes(20));
}

/** Builds a standard otpauth:// URI compatible with Google Authenticator, Authy, 1Password, and Apple Passwords. */
export function buildOtpAuthUri(params: {
  issuer: string;
  accountName: string;
  secret: string;
}): string {
  const issuer = params.issuer.trim();
  const account = params.accountName.trim();
  const label = `${encodeURIComponent(issuer)}:${encodeURIComponent(account)}`;
  const query = new URLSearchParams({
    secret: params.secret,
    issuer,
    algorithm: 'SHA1',
    digits: String(TOTP_DIGITS),
    period: String(TOTP_STEP_SECONDS),
  });
  return `otpauth://totp/${label}?${query.toString()}`;
}

function generateHotp(secretBuffer: Buffer, counter: number): string {
  const counterBuf = Buffer.alloc(8);
  const high = Math.floor(counter / 0x100000000);
  const low = counter >>> 0;
  counterBuf.writeUInt32BE(high, 0);
  counterBuf.writeUInt32BE(low, 4);

  const digest = crypto
    .createHmac('sha1', secretBuffer)
    .update(counterBuf)
    .digest();

  const offset = digest[digest.length - 1] & 0x0f;
  const binary =
    ((digest[offset] & 0x7f) << 24) |
    ((digest[offset + 1] & 0xff) << 16) |
    ((digest[offset + 2] & 0xff) << 8) |
    (digest[offset + 3] & 0xff);

  const mod = 10 ** TOTP_DIGITS;
  return String(binary % mod).padStart(TOTP_DIGITS, '0');
}

/**
 * Verifies a 6-digit TOTP code against a Base32 secret with ±1 step (±30s) clock-skew tolerance.
 */
export function verifyTotpCode(
  secret: string,
  code: string,
  window = 1,
  nowMs = Date.now()
): boolean {
  const normalizedCode = String(code || '').replace(/\s+/g, '').trim();
  if (!/^\d{6}$/.test(normalizedCode)) {
    return false;
  }

  let secretBuffer: Buffer;
  try {
    secretBuffer = decodeBase32(secret);
  } catch {
    return false;
  }
  if (secretBuffer.length === 0) return false;

  const currentStep = Math.floor(nowMs / 1000 / TOTP_STEP_SECONDS);
  const codeBuf = Buffer.from(normalizedCode, 'utf8');

  for (let delta = -window; delta <= window; delta++) {
    const candidate = generateHotp(secretBuffer, currentStep + delta);
    const candidateBuf = Buffer.from(candidate, 'utf8');
    if (
      candidateBuf.length === codeBuf.length &&
      crypto.timingSafeEqual(candidateBuf, codeBuf)
    ) {
      return true;
    }
  }

  return false;
}
