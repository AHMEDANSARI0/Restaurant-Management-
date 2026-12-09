/**
 * Phase 57 — PII masking.
 *
 * Rule: jo cheez dikhane ki zaroorat nahi, wo poori na dikhe. Cashier ko guest
 * ka poora phone number chahiye hi nahi — bas aakhri 4 digits, taake wo guest ko
 * pehchan sake. Masking yahan pure functions hain (koi DB/React nahi), is liye
 * reports, CRM aur security screen — sab ek hi jagah se mask karte hain.
 *
 * Masked value ka pehla harf/marker hamesha wahi rehta hai jo format mein ho,
 * taake "kaun" samajh aaye magar number poora na ho.
 */

const DOTS = "•";

/** 03001234567 -> 0300•••4567 ; chhota number -> sirf aakhri 2 digits. */
export function maskPhone(phone: string | null | undefined): string {
  if (!phone) return "";
  const digits = phone.replace(/\D/g, "");
  if (digits.length === 0) return "";

  if (digits.length <= 4) return DOTS.repeat(digits.length);

  // Pakistani mobile: 4 prefix + mask + 4 suffix
  if (digits.length >= 10) {
    const head = digits.slice(0, 4);
    const tail = digits.slice(-4);
    return `${head}${DOTS.repeat(3)}${tail}`;
  }

  const tail = digits.slice(-2);
  return `${DOTS.repeat(digits.length - 2)}${tail}`;
}

/** ali.khan@example.com -> a•••••••@example.com (domain wahi rehta hai). */
export function maskEmail(email: string | null | undefined): string {
  if (!email) return "";
  const at = email.lastIndexOf("@");
  if (at <= 0) return DOTS.repeat(Math.min(email.length, 6));

  const local = email.slice(0, at);
  const domain = email.slice(at);
  if (local.length <= 2) return `${DOTS.repeat(Math.max(local.length, 1))}${domain}`;

  return `${local[0]}${DOTS.repeat(Math.min(local.length - 1, 6))}${domain}`;
}

/** CNIC 35202-1234567-1 -> 35202-•••••••-1 (computerized ka format barqarar). */
export function maskCnic(cnic: string | null | undefined): string {
  if (!cnic) return "";
  const digits = cnic.replace(/\D/g, "");
  if (digits.length !== 13) return maskPhone(cnic);

  return `${digits.slice(0, 5)}-${DOTS.repeat(7)}-${digits.slice(12)}`;
}

/** "Ahmed Raza" -> "A•••• R•••" (dono lafzon ka pehla harf). */
export function maskName(name: string | null | undefined): string {
  if (!name) return "";
  return name
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => `${word[0]}${DOTS.repeat(Math.min(Math.max(word.length - 1, 1), 4))}`)
    .join(" ");
}

/** Secret/token: shuru ka 4 aur aakhir ka 2 hi dikhta hai. */
export function maskSecret(secret: string | null | undefined): string {
  if (!secret) return "";
  if (secret.length <= 6) return DOTS.repeat(secret.length);
  return `${secret.slice(0, 4)}${DOTS.repeat(4)}${secret.slice(-2)}`;
}

/**
 * Kaun poora number dekh sakta hai? Jise customer edit karna hai (`customers.edit`)
 * ya jo owner/manager hai. Baqi (waiter, kitchen, cashier) ko masked.
 */
const FULL_PII_ROLES = new Set(["owner", "manager"]);

export function canSeeFullPii(role: string | null | undefined, maskEnabled: boolean): boolean {
  if (!maskEnabled) return true;
  if (!role) return false;
  return FULL_PII_ROLES.has(role);
}

/** Ek hi call mein row ko screen ke liye tayyar karna. */
export function maskCustomerForDisplay<
  T extends { name: string | null; phone: string | null },
>(row: T, allowedFull: boolean): T {
  if (allowedFull) return row;
  return { ...row, name: maskName(row.name), phone: maskPhone(row.phone) };
}
