/**
 * Phase 58 — gift card code (pure).
 *
 * Design:
 *   - Code 16 characters: 12 random + 4 ka checksum (typo se bacha).
 *   - Alphabat mein 0/O/1/I/L nahi (kashe par galat type na ho).
 *   - DB mein **sirf SHA-256 hash** jata hai; plain code ek dafa print hota hai.
 *   - Balance ka hisaab integer paisa mein; redeem se zyada kabhi nahi.
 *
 * Cashier haath se code type karta hai, is liye normalize (dashes/spaces/case)
 * aur checksum verification yahin rehte hain.
 */

const ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ"; // 31 chars — 0/1/I/L/O nahi
export const CODE_ALPHABET = ALPHABET;
export const CODE_LENGTH = 16;
export const BODY_LENGTH = 12;

/** Ek code: 12 random + 4 checksum, group of 4: XXXX-XXXX-XXXX-XXXX. */
export function generateGiftCardCode(random: (max: number) => number = defaultRandom): string {
  let body = "";
  for (let i = 0; i < BODY_LENGTH; i += 1) {
    body += ALPHABET[random(ALPHABET.length)];
  }
  return formatGiftCardCode(body + checksumFor(body));
}

function defaultRandom(max: number): number {
  const bytes = new Uint8Array(1);
  if (typeof globalThis.crypto?.getRandomValues === "function") {
    globalThis.crypto.getRandomValues(bytes);
    return bytes[0] % max;
  }
  return Math.floor(Math.random() * max);
}

/**
 * Checksum: 4 characters, 4 mukhtalif wazan wali jamaa (mod 31).
 *
 *   c1 = Σ index × (i+1)
 *   c2 = Σ index × (i+3)
 *   c3 = Σ index × (i+5)
 *   c4 = c1 + 2×c2 + c3
 *
 * Simple hai magar: ek harf ki ghalti, do harfon ki adla-badli, aur zyada tar
 * double typos pakad leta hai. 16 chars mein 4 checksum = ~1 in a million ghalti
 * bachi rehti hai, jo cashier ke haath se type karne ke liye kaafi hai.
 */
export function checksumFor(body: string): string {
  const weights = [1, 3, 5];
  const sums = [0, 0, 0];

  for (let i = 0; i < body.length; i += 1) {
    const index = ALPHABET.indexOf(body[i]);
    if (index === -1) return "";
    for (let w = 0; w < 3; w += 1) sums[w] += index * (i + weights[w]);
  }

  const fourth = sums[0] + 2 * sums[1] + sums[2];
  return [sums[0], sums[1], sums[2], fourth].map((sum) => ALPHABET[((sum % ALPHABET.length) + ALPHABET.length) % ALPHABET.length]).join("");
}

/** Dashes/spaces/case hata kar uppercase canonical form. */
export function normalizeGiftCardCode(input: string): string {
  return input.toUpperCase().replace(/[^0-9A-Z]/g, "");
}

export function formatGiftCardCode(code: string): string {
  const clean = normalizeGiftCardCode(code);
  return clean.replace(/(.{4})(?=.)/g, "$1-");
}

export type CodeCheck = { ok: true; code: string } | { ok: false; reason: "length" | "charset" | "checksum" };

/** Cashier ke typed code ki jaanch (16 chars + checksum). */
export function validateGiftCardCode(input: string): CodeCheck {
  const code = normalizeGiftCardCode(input);
  if (code.length !== CODE_LENGTH) return { ok: false, reason: "length" };
  if (![...code].every((char) => ALPHABET.includes(char))) return { ok: false, reason: "charset" };

  const body = code.slice(0, BODY_LENGTH);
  const checksum = code.slice(BODY_LENGTH);
  if (checksumFor(body) !== checksum) return { ok: false, reason: "checksum" };

  return { ok: true, code };
}

/** Display ke liye: ****-****-****-ABCD (haath mein diya hua card/receipt ke liye). */
export function maskGiftCardCode(input: string): string {
  const code = normalizeGiftCardCode(input);
  if (code.length < 4) return "•".repeat(code.length);
  return `••••-••••-••••-${last4(code)}`;
}

export function last4(code: string): string {
  // Aakhri 4 **body ke** characters (checksum nahi) — isi se card pehchana jata hai.
  const clean = normalizeGiftCardCode(code);
  const body = clean.slice(0, BODY_LENGTH);
  return body.slice(-4);
}

/**
 * SHA-256 hex — browser aur server dono ke liye. DB mein sirf ye jata hai.
 * (Is file ka pehla hissa pure hai; crypto sirf yahan chhua jata hai.)
 */
export async function hashGiftCardCode(code: string): Promise<string> {
  const clean = normalizeGiftCardCode(code);
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(clean));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

// ---------- balance ----------

export type GiftCardState = {
  initialMinor: number;
  balanceMinor: number;
  isActive: boolean;
  expiresOn: string | null;
};

export type RedeemCheck =
  | { ok: true; amountMinor: number; balanceAfterMinor: number }
  | { ok: false; reason: "inactive" | "expired" | "no_balance" | "amount_too_low" | "amount_too_high" };

/**
 * Kitna redeem ho sakta hai. `dueMinor` order par baqi raqam hai; card se us se
 * zyada nahi liya jata (change gift card se wapas nahi hota).
 */
export function checkRedeem(input: {
  card: GiftCardState;
  dueMinor: number;
  requestedMinor?: number | null;
  today?: string;
}): RedeemCheck {
  const today = input.today ?? new Date().toISOString().slice(0, 10);

  if (!input.card.isActive) return { ok: false, reason: "inactive" };
  if (input.card.expiresOn && input.card.expiresOn < today) return { ok: false, reason: "expired" };
  if (input.card.balanceMinor <= 0) return { ok: false, reason: "no_balance" };
  if (input.dueMinor <= 0) return { ok: false, reason: "no_balance" };

  const requested = input.requestedMinor ?? input.card.balanceMinor;
  if (!Number.isFinite(requested) || requested <= 0) return { ok: false, reason: "amount_too_low" };

  const amount = Math.min(Math.trunc(requested), input.card.balanceMinor, input.dueMinor);
  if (amount <= 0) return { ok: false, reason: "amount_too_low" };
  if (amount < requested) {
    // requested zyada thi — jitna mumkin hai utna le lete hain (kashe ko error nahi)
    return { ok: true, amountMinor: amount, balanceAfterMinor: input.card.balanceMinor - amount };
  }

  return { ok: true, amountMinor: amount, balanceAfterMinor: input.card.balanceMinor - amount };
}

/** Expiry date suggestion: aaj se N mahine (default 12). */
export function defaultExpiry(from: Date = new Date(), months = 12): string {
  const date = new Date(from.getTime());
  date.setMonth(date.getMonth() + months);
  return date.toISOString().slice(0, 10);
}
