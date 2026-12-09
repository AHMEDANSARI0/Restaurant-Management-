/**
 * Phase 57 — TOTP (RFC 4226 / 6238) 2FA.
 *
 * Yahan sab kuch pure hai: base32, HMAC-SHA1 counters, drift window. Koi network,
 * koi DB. Server route secret DB se uthata hai aur `verifyTotp` bulata hai.
 *
 * Pakistan mein staff ke phones par Google Authenticator / Authy / Microsoft
 * Authenticator — teenon standard TOTP chalate hain, is liye koi app-specific
 * cheez nahi likhi.
 */

import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

export const TOTP_DIGITS = 6;
export const TOTP_PERIOD_SECONDS = 30;
/** Ghari 30 second aage/peeche ho sakti hai — ek step dono taraf. */
export const TOTP_DRIFT_STEPS = 1;

export function base32Encode(buffer: Buffer): string {
  let bits = 0;
  let value = 0;
  let output = "";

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
  const clean = input.toUpperCase().replace(/=+$/, "").replace(/\s+/g, "");
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];

  for (const char of clean) {
    const index = BASE32_ALPHABET.indexOf(char);
    if (index === -1) throw new Error("totp_secret_not_base32");

    value = (value << 5) | index;
    bits += 5;

    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }

  return Buffer.from(bytes);
}

/** Naya 20-byte secret (160 bit — RFC 4226 ki sifarish). */
export function generateTotpSecret(): string {
  return base32Encode(randomBytes(20));
}

/** RFC 4226 — counter par 6 digit code. */
export function hotp(secret: string, counter: number, digits = TOTP_DIGITS): string {
  const key = base32Decode(secret);
  const buffer = Buffer.alloc(8);
  buffer.writeUInt32BE(Math.floor(counter / 2 ** 32), 0);
  buffer.writeUInt32BE(counter % 2 ** 32, 4);

  const digest = createHmac("sha1", key).update(buffer).digest();
  const offset = digest[digest.length - 1] & 0x0f;
  const binary =
    ((digest[offset] & 0x7f) << 24) |
    ((digest[offset + 1] & 0xff) << 16) |
    ((digest[offset + 2] & 0xff) << 8) |
    (digest[offset + 3] & 0xff);

  return String(binary % 10 ** digits).padStart(digits, "0");
}

/** Is waqt ka TOTP code (tests aur "show me current code" ke liye). */
export function totp(
  secret: string,
  atMs: number = Date.now(),
  periodSeconds = TOTP_PERIOD_SECONDS,
): string {
  return hotp(secret, Math.floor(atMs / 1000 / periodSeconds));
}

/** Code check — drift window ke saath, timing-safe compare. */
export function verifyTotp(
  secret: string,
  code: string,
  options: { atMs?: number; periodSeconds?: number; drift?: number } = {},
): boolean {
  const { atMs = Date.now(), periodSeconds = TOTP_PERIOD_SECONDS, drift = TOTP_DRIFT_STEPS } = options;

  const clean = code.replace(/\s+/g, "");
  if (!/^\d{6}$/.test(clean)) return false;

  const step = Math.floor(atMs / 1000 / periodSeconds);

  for (let delta = -drift; delta <= drift; delta += 1) {
    const candidate = hotp(secret, step + delta);
    if (
      candidate.length === clean.length &&
      timingSafeEqual(Buffer.from(candidate), Buffer.from(clean))
    ) {
      return true;
    }
  }

  return false;
}

/** otpauth:// URI — phone app isi ko QR se scan karti hai. */
export function otpauthUri(input: {
  secret: string;
  account: string;
  issuer?: string;
}): string {
  const issuer = input.issuer ?? "Restaurant SaaS";
  const label = encodeURIComponent(`${issuer}:${input.account}`);
  const params = new URLSearchParams({
    secret: input.secret,
    issuer,
    algorithm: "SHA1",
    digits: String(TOTP_DIGITS),
    period: String(TOTP_PERIOD_SECONDS),
  });
  return `otpauth://totp/${label}?${params.toString()}`;
}

/**
 * Recovery codes: 8 codes, har ek 10 characters. Screen par ek dafa dikhte hain,
 * DB mein sirf SHA-256 hash (plain nahi).
 */
export function generateRecoveryCodes(count = 8): string[] {
  const codes: string[] = [];
  for (let i = 0; i < count; i += 1) {
    const raw = randomBytes(5).toString("hex").toUpperCase(); // 10 chars
    codes.push(`${raw.slice(0, 5)}-${raw.slice(5)}`);
  }
  return codes;
}

export function hashRecoveryCode(code: string): string {
  const normalized = code.toUpperCase().replace(/[^A-Z0-9]/g, "");
  return createHash("sha256").update(normalized).digest("hex");
}

/** Recovery code match — jo code use ho gaya, uska hash wapas karo taake hata dein. */
export function matchRecoveryCode(code: string, hashes: string[]): string | null {
  const hash = hashRecoveryCode(code);
  for (const candidate of hashes) {
    if (candidate.length === hash.length && timingSafeEqual(Buffer.from(candidate), Buffer.from(hash))) {
      return candidate;
    }
  }
  return null;
}

/** Kitne seconds baad agla code aayega (UI countdown ke liye). */
export function secondsUntilNextStep(atMs: number = Date.now()): number {
  const period = TOTP_PERIOD_SECONDS * 1000;
  return Math.ceil(((Math.floor(atMs / period) + 1) * period - atMs) / 1000);
}
