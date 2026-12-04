/**
 * Phase 24 — bill split (ek bill, kai log).
 *
 * Yahan sirf hisaab hai: poora bill barabar hisson mein, bacha hua (rounding)
 * pehle hisson mein. Har hissa poora rupya (minor unit) hota hai — kahin bhi
 * "0.333" nahi banta, warna paisa kam ya zyada ho jata.
 */

/** Kis hisson mein baant sakte hain (screen par chips). */
export const SPLIT_CHOICES = [2, 3, 4, 5, 6] as const;

/**
 * `totalMinor` ko `parts` hisson mein barabar baanto.
 * Bacha hua (remainder) pehle hisson mein — jorh hamesha poora total hota hai.
 */
export function splitEvenly(totalMinor: number, parts: number): number[] {
  const total = Math.max(0, Math.round(totalMinor));
  const count = Number.isFinite(parts) ? Math.floor(parts) : 1;

  if (count < 1) return [total];

  const base = Math.floor(total / count);
  const remainder = total - base * count;

  return Array.from({ length: count }, (_, index) => base + (index < remainder ? 1 : 0));
}

/** Pehla hissa (agar bacha hua hai to 1 minor zyada). */
export function shareAmount(totalMinor: number, parts: number): number {
  return splitEvenly(totalMinor, parts)[0] ?? 0;
}

/** Kitne hisse poore ho chuke — paidMinor se hisaab. */
export function sharesPaid(totalMinor: number, paidMinor: number, parts: number): number {
  const shares = splitEvenly(totalMinor, parts);
  const paid = Math.max(0, Math.round(paidMinor));
  let covered = 0;
  let running = 0;

  for (const share of shares) {
    running += share;
    if (paid + 1e-9 >= running) covered += 1;
    else break;
  }

  return covered;
}

/** Har guest ka hissa poora ho gaya? */
export function isFullySplit(totalMinor: number, paidMinor: number, parts: number): boolean {
  return sharesPaid(totalMinor, paidMinor, parts) >= Math.max(1, Math.floor(parts));
}

/** "Har banda Rs X" se kitne hisse banenge (kam az kam 1). */
export function partsForAmount(totalMinor: number, perHeadMinor: number): number {
  const total = Math.max(0, Math.round(totalMinor));
  const perHead = Math.max(1, Math.round(perHeadMinor));
  return Math.max(1, Math.ceil(total / perHead));
}

/** Kis hisse par hain — "2 of 3" jaisa text ke liye (0-based nahi). */
export function sharePosition(totalMinor: number, paidMinor: number, parts: number): number {
  return Math.min(Math.max(1, Math.floor(parts)), sharesPaid(totalMinor, paidMinor, parts) + 1);
}

/**
 * Agla hissa kitna lena hai: agar ek hissa pehle se adhoora hai to sirf baqi,
 * warna naya hissa.
 */
export function nextShareDue(totalMinor: number, paidMinor: number, parts: number): number {
  const shares = splitEvenly(totalMinor, parts);
  const paid = Math.max(0, Math.round(paidMinor));
  let running = 0;

  for (const share of shares) {
    const target = running + share;
    if (paid < target) return target - paid;
    running = target;
  }

  return Math.max(0, totalMinor - paid);
}
