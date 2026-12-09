/**
 * Phase 60 — recipe costing (pure).
 *
 * Sawaal jo owner roz poochta hai: "is plate par kitna kharcha aata hai, aur us par
 * kitna bachta hai?" DB `item_costing` plate ka cost deta hai; yahan us cost se
 * margin, food-cost % aur **target % par qeemat** nikalte hain.
 *
 * Niyam:
 *   - Cost hamesha `cost_per_1000_minor` (ingredient ki aakhri qeemat) se banta hai —
 *     recipe lines ki mojooda cost. Purani sale par asar nahi (wo snapshot hai).
 *   - Jin items ki recipe nahi, unhein "recipe nahi" kaha jata — 0 cost nahi dikhaya
 *     jata (warna 100% margin ka jhoota number aata hai).
 */

export type CostingInput = {
  menuItemId: string;
  itemName: string;
  categoryName?: string;
  priceMinor: number;
  /** Recipe line ki cost (minor) — jitni lines hain unka jama. */
  costMinor: number;
  hasRecipe: boolean;
};

export type CostingRow = {
  menuItemId: string;
  itemName: string;
  categoryName: string;
  priceMinor: number;
  costMinor: number;
  /** Price - cost (negative bhi ho sakta hai: loss wala item). */
  marginMinor: number;
  /** margin / price (basis points). Price 0 ho to 0. */
  marginBps: number;
  /** cost / price (basis points) — "food cost". */
  foodCostBps: number;
  hasRecipe: boolean;
  /** good (≤30%) / watch (≤45%) / bad (>45%) /unknown (recipe nahi). */
  band: "good" | "watch" | "bad" | "unknown";
  /** Target food cost par qeemat (minor), 2 decimals ke liye round. */
  priceForTargetMinor: number;
  /** Kitne % se qeemat barhani chahiye (target se neeche ho to). */
  suggestedIncreaseBps: number;
};

/** Default target: 30% food cost (restaurant ka aam standard). */
export const DEFAULT_TARGET_FOOD_COST_BPS = 3000;

function bps(part: number, whole: number): number {
  if (whole <= 0) return 0;
  return Math.round((part / whole) * 10_000);
}

export function bandFor(foodCostBps: number): "good" | "watch" | "bad" {
  if (foodCostBps <= 3000) return "good";
  if (foodCostBps <= 4500) return "watch";
  return "bad";
}

export function costItem(
  input: CostingInput,
  targetFoodCostBps: number = DEFAULT_TARGET_FOOD_COST_BPS,
): CostingRow {
  const price = Math.max(0, input.priceMinor);
  const cost = Math.max(0, input.costMinor);
  const marginMinor = price - cost;
  const foodCostBps = bps(cost, price);
  const target = Math.min(9000, Math.max(500, targetFoodCostBps));

  // Target par qeemat: cost / (target/10000). Recipe na ho to 0 (jhoot nahi).
  const priceForTargetMinor =
    input.hasRecipe && cost > 0 ? Math.round((cost * 10_000) / target) : 0;

  const suggestedIncreaseBps =
    priceForTargetMinor > price && price > 0 ? bps(priceForTargetMinor - price, price) : 0;

  return {
    menuItemId: input.menuItemId,
    itemName: input.itemName,
    categoryName: input.categoryName ?? "",
    priceMinor: price,
    costMinor: cost,
    marginMinor,
    marginBps: bps(marginMinor, price),
    foodCostBps: input.hasRecipe ? foodCostBps : 0,
    hasRecipe: input.hasRecipe,
    band: input.hasRecipe ? bandFor(foodCostBps) : "unknown",
    priceForTargetMinor,
    suggestedIncreaseBps,
  };
}

export function costItems(
  inputs: readonly CostingInput[],
  targetFoodCostBps: number = DEFAULT_TARGET_FOOD_COST_BPS,
): CostingRow[] {
  return inputs
    .map((input) => costItem(input, targetFoodCostBps))
    .sort((a, b) => {
      // Sab se kharab pehle (owner ko wohi dekhna hai), recipe na hone wale aakhir mein.
      const order = { bad: 0, watch: 1, good: 2, unknown: 3 } as const;
      if (order[a.band] !== order[b.band]) return order[a.band] - order[b.band];
      return b.foodCostBps - a.foodCostBps;
    });
}

export type CostingSummary = {
  itemsWithRecipe: number;
  itemsWithoutRecipe: number;
  /** Sirf recipe wale items par average food cost (bps). */
  averageFoodCostBps: number;
  bad: number;
  watch: number;
  /** Menu par average margin (bps) — recipe wale items. */
  averageMarginBps: number;
};

export function summarizeCosting(rows: readonly CostingRow[]): CostingSummary {
  const withRecipe = rows.filter((row) => row.hasRecipe);
  const avg = (values: number[]) =>
    values.length === 0 ? 0 : Math.round(values.reduce((sum, value) => sum + value, 0) / values.length);

  return {
    itemsWithRecipe: withRecipe.length,
    itemsWithoutRecipe: rows.length - withRecipe.length,
    averageFoodCostBps: avg(withRecipe.map((row) => row.foodCostBps)),
    bad: rows.filter((row) => row.band === "bad").length,
    watch: rows.filter((row) => row.band === "watch").length,
    averageMarginBps: avg(withRecipe.map((row) => row.marginBps)),
  };
}

/** Recipe ki lines se plate ka cost (pure) — editor ka live total. */
export type RecipeLineCost = { quantityMilli: number; costPer1000Minor: number };

export function plateCostMinor(lines: readonly RecipeLineCost[]): number {
  return lines.reduce(
    (sum, line) => sum + Math.round((line.quantityMilli * line.costPer1000Minor) / 1_000_000),
    0,
  );
}

/** "Is ingredient ki qeemat badli to plate ka cost kitna badla" (what-if). */
export function costWithPriceChange(
  lines: readonly (RecipeLineCost & { ingredientId: string })[],
  ingredientId: string,
  newCostPer1000Minor: number,
): number {
  return plateCostMinor(
    lines.map((line) =>
      line.ingredientId === ingredientId ? { ...line, costPer1000Minor: newCostPer1000Minor } : line,
    ),
  );
}
