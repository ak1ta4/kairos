import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function base32Encode(buffer: Buffer): string {
  let bits = 0;
  let value = 0;
  let output = '';

  for (const byte of buffer) {
    value = (value << 8) | byte;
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

export function base32Decode(input: string): Buffer {
  const cleaned = input.toUpperCase().replace(/=+$/g, '').replace(/\s+/g, '');
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];

  for (const char of cleaned) {
    const idx = BASE32_ALPHABET.indexOf(char);
    if (idx === -1) {
      throw new Error(`Invalid base32 character: ${char}`);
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

export function generateTotpSecret(byteLength = 20): string {
  return base32Encode(randomBytes(byteLength));
}

export function generateTotpUri(secret: string, username: string, issuer = 'Kairos'): string {
  const label = encodeURIComponent(`${issuer}:${username}`);
  const params = new URLSearchParams({
    secret,
    issuer,
    algorithm: 'SHA1',
    digits: '6',
    period: '30',
  });
  return `otpauth://totp/${label}?${params.toString()}`;
}

export function generateTotpCode(secret: string, timestampMs = Date.now(), stepSeconds = 30): string {
  const key = base32Decode(secret);
  const counter = Math.floor(timestampMs / 1000 / stepSeconds);
  const counterBuf = Buffer.alloc(8);
  counterBuf.writeBigUInt64BE(BigInt(counter), 0);

  const hmac = createHmac('sha1', key).update(counterBuf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const binary =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);

  const otp = binary % 1_000_000;
  return String(otp).padStart(6, '0');
}

export function verifyTotpWithStep(
  secret: string,
  code: string,
  lastStep?: number | null,
  window = 1,
  timestampMs = Date.now(),
  stepSeconds = 30
): { valid: boolean; step?: number } {
  const normalized = code.trim();
  if (!/^\d{6}$/.test(normalized)) return { valid: false };

  const currentStep = Math.floor(timestampMs / 1000 / stepSeconds);
  const codeBuf = Buffer.from(normalized, 'utf8');
  for (let delta = -window; delta <= window; delta++) {
    const step = currentStep + delta;
    const candidate = generateTotpCode(secret, step * stepSeconds * 1000, stepSeconds);
    const candidateBuf = Buffer.from(candidate, 'utf8');
    if (candidateBuf.length === codeBuf.length && timingSafeEqual(candidateBuf, codeBuf)) {
      if (lastStep !== undefined && lastStep !== null && step <= lastStep) {
        return { valid: false };
      }
      return { valid: true, step };
    }
  }
  return { valid: false };
}

export function verifyTotpCode(
  secret: string,
  code: string,
  window = 1,
  timestampMs = Date.now(),
  stepSeconds = 30
): boolean {
  return verifyTotpWithStep(secret, code, null, window, timestampMs, stepSeconds).valid;
}
