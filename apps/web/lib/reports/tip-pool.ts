/**
 * Phase 55 — tip pool ka hisaab (integer paisa, koi rounding leak nahi).
 *
 * Do cheezein ho sakti hain:
 *   1. staff ne jo tip li wo uski hai (default), lekin owner pool chahta hai to
 *   2. pool bantta hai role ke weight se (waiter 50%, cashier 25%, kitchen 15%, rider 10%).
 *
 * Paisa kabhi gayab nahi hota: largest-remainder method se bachay hue paise
 * (1-1 paisa) baray hisson ko diye jate hain, taake sum bilkul total ke barabar ho.
 */

export type PoolEntry = {
  id: string;
  name: string;
  role: string;
  /** Us staff ne kitni tip li (sirf report ke liye). */
  tipMinor: number;
};

export type PoolShare = {
  id: string;
  name: string;
  role: string;
  weightBps: number;
  tipMinor: number;
  shareMinor: number;
};

/** Role ke hisaab se default weight (basis points). */
export const ROLE_WEIGHTS_BPS: Readonly<Record<string, number>> = {
  waiter: 5_000,
  cashier: 2_500,
  kitchen: 1_500,
  rider: 1_000,
};

export const DEFAULT_WEIGHT_BPS = 1_000;

export function weightForRole(role: string): number {
  const key = role.trim().toLowerCase();
  return ROLE_WEIGHTS_BPS[key] ?? DEFAULT_WEIGHT_BPS;
}

/**
 * Pool ko weights ke mutabiq bantta hai.
 *
 * - totalMinor <= 0 ho to sab share 0.
 * - Sab weights 0 ho to barabar (1 per staff) bantta hai — paisa kahin nahi jata.
 * - Bacha hua paisa (rounding) sab se baray fraction walon ko, phir id se tarteeb.
 */
export function distributePool(
  entries: readonly PoolEntry[],
  totalMinor: number,
  weightOf: (entry: PoolEntry) => number = (entry) => weightForRole(entry.role),
): PoolShare[] {
  const total = Math.max(0, Math.trunc(totalMinor));
  if (entries.length === 0) return [];

  const weights = entries.map((entry) => Math.max(0, Math.trunc(weightOf(entry))));
  const weightSum = weights.reduce((sum, weight) => sum + weight, 0);
  const effective = weightSum > 0 ? weights : entries.map(() => 1);
  const effectiveSum = weightSum > 0 ? weightSum : entries.length;

  const exact = effective.map((weight) => (total * weight) / effectiveSum);
  const floors = exact.map((value) => Math.floor(value));
  let remainder = total - floors.reduce((sum, value) => sum + value, 0);

  const order = exact
    .map((value, index) => ({ index, fraction: value - Math.floor(value), id: entries[index].id }))
    .sort((a, b) => (b.fraction === a.fraction ? a.id.localeCompare(b.id) : b.fraction - a.fraction));

  const shares = [...floors];
  for (const item of order) {
    if (remainder <= 0) break;
    shares[item.index] += 1;
    remainder -= 1;
  }

  return entries.map((entry, index) => ({
    id: entry.id,
    name: entry.name,
    role: entry.role,
    weightBps: effective[index],
    tipMinor: Math.trunc(entry.tipMinor),
    shareMinor: shares[index],
  }));
}

/** Distribution sahi hai? (sum == total) — test aur UI dono isay poochte hain. */
export function poolBalances(shares: readonly PoolShare[], totalMinor: number): boolean {
  const sum = shares.reduce((accumulator, share) => accumulator + share.shareMinor, 0);
  return sum === Math.max(0, Math.trunc(totalMinor));
}
