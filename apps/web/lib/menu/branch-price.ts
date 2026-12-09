/**
 * Phase 58 — branch price overrides (pure).
 *
 * Masla: menu ki qeemat tenant ki thi, branch ki nahi. Airport branch ya mall
 * branch mein qeemat thori zyada hoti hai. Ab:
 *   `menu_items.base_price_minor` = default
 *   `branch_item_prices.price_minor` = us branch ka override
 *
 * POS menu loader override apply karta hai, **aur pricing bhi wahi price use
 * karti hai** — warna screen Rs 520 dikhati aur bill Rs 500 ka banta.
 */

export type BranchPriceRow = { itemId: string; priceMinor: number; updatedAt?: string | null };

export type PriceSource = "override" | "base";

export type EffectivePrice = {
  priceMinor: number;
  source: PriceSource;
};

/** Ek item ki asli qeemat us branch par. */
export function effectivePrice(
  basePriceMinor: number,
  override: BranchPriceRow | undefined,
): EffectivePrice {
  if (override && Number.isFinite(override.priceMinor) && override.priceMinor >= 0) {
    return { priceMinor: override.priceMinor, source: "override" };
  }
  return { priceMinor: basePriceMinor, source: "base" };
}

/** Poora menu map: itemId -> effective price. Overrides ka map chhota hota hai. */
export function applyBranchPrices<T extends { id: string; priceMinor: number }>(
  items: T[],
  overrides: BranchPriceRow[],
): Array<T & { basePriceMinor: number; priceSource: PriceSource }> {
  const map = new Map(overrides.map((row) => [row.itemId, row]));

  return items.map((item) => {
    const effective = effectivePrice(item.priceMinor, map.get(item.id));
    return {
      ...item,
      basePriceMinor: item.priceMinor,
      priceMinor: effective.priceMinor,
      priceSource: effective.source,
    };
  });
}

export type OverrideChange = {
  itemId: string;
  basePriceMinor: number;
  branchPriceMinor: number | null;
};

/**
 * Save ke waqt ka faisla:
 *   - branch price khali (null) ya base ke barabar -> override **hatao**
 *   - 0 se kam -> error
 *   - warna set/update
 * Is se "purana override bhool gaye" wali ghalti nahi hoti: jo row khali chhori,
 * wo base par wapas.
 */
export function planOverrideWrites(
  changes: OverrideChange[],
): { upserts: Array<{ itemId: string; priceMinor: number }>; deletes: string[]; errors: string[] } {
  const upserts: Array<{ itemId: string; priceMinor: number }> = [];
  const deletes: string[] = [];
  const errors: string[] = [];

  for (const change of changes) {
    if (change.branchPriceMinor === null || change.branchPriceMinor === change.basePriceMinor) {
      deletes.push(change.itemId);
      continue;
    }

    if (!Number.isFinite(change.branchPriceMinor) || change.branchPriceMinor < 0) {
      errors.push(`invalid_price:${change.itemId}`);
      continue;
    }

    upserts.push({ itemId: change.itemId, priceMinor: Math.trunc(change.branchPriceMinor) });
  }

  return { upserts, deletes, errors };
}

/** "Rs 520 (base Rs 500 se +4%)" — settings screen ke liye. */
export function overrideDeltaText(basePriceMinor: number, branchPriceMinor: number): string {
  if (basePriceMinor <= 0) return "";
  const deltaBps = Math.round(((branchPriceMinor - basePriceMinor) / basePriceMinor) * 10_000);
  const sign = deltaBps > 0 ? "+" : "";
  return `${sign}${(deltaBps / 100).toFixed(1)}%`;
}

/** Kis branch par kitne override hain — board ke liye. */
export function overrideSummary(
  rows: BranchPriceRow[],
  items: Array<{ id: string; priceMinor: number }>,
): { count: number; higher: number; lower: number } {
  const base = new Map(items.map((item) => [item.id, item.priceMinor]));
  let higher = 0;
  let lower = 0;

  for (const row of rows) {
    const basePrice = base.get(row.itemId);
    if (basePrice === undefined) continue;
    if (row.priceMinor > basePrice) higher += 1;
    else if (row.priceMinor < basePrice) lower += 1;
  }

  return { count: rows.length, higher, lower };
}
