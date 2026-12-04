/**
 * Phase 35 — tax / GST summary (return file karne ke liye).
 *
 * Har order ke saath `tax_breakdown` (jsonb) mehfooz hota hai:
 *   [{ name: "GST 16%", rateBps: 1600, taxMinor: 6207, taxableMinor: 38793 }]
 *
 * Yahan un tukhron ko rate ke hisaab se jama karte hain — accountant ko bas
 * itna chahiye: kis rate par kitna tax bana.
 */

export type TaxBucketInput = {
  name: string;
  rateBps: number;
  taxMinor: number;
  taxableMinor: number;
};

export type TaxOrderRow = {
  status: string;
  taxMinor: number;
  breakdown: readonly TaxBucketInput[] | null;
};

export type TaxBucket = {
  rateBps: number;
  name: string;
  taxableMinor: number;
  taxMinor: number;
  orders: number;
};

const VOIDED = "voided";

/**
 * Breakdown ko rate ke hisaab se jama karein.
 * Voided order nahi ginte (us ka tax bana hi nahi).
 */
export function summarizeTax(rows: readonly TaxOrderRow[]): TaxBucket[] {
  const map = new Map<number, TaxBucket>();

  for (const row of rows) {
    if (row.status === VOIDED) continue;

    const buckets = row.breakdown && row.breakdown.length > 0
      ? row.breakdown
      : // breakdown na ho (purana order) to poora tax ek bucket mein
        [{ name: "Tax", rateBps: 0, taxMinor: row.taxMinor, taxableMinor: 0 }];

    for (const bucket of buckets) {
      const rate = Math.round(bucket.rateBps);
      const entry =
        map.get(rate) ??
        ({ rateBps: rate, name: bucket.name, taxableMinor: 0, taxMinor: 0, orders: 0 } satisfies TaxBucket);

      entry.taxableMinor += Math.max(0, Math.round(bucket.taxableMinor));
      entry.taxMinor += Math.max(0, Math.round(bucket.taxMinor));
      entry.orders += 1;
      map.set(rate, entry);
    }
  }

  return [...map.values()].sort((a, b) => b.taxMinor - a.taxMinor);
}

/** Sab ka jorh. */
export function taxTotals(buckets: readonly TaxBucket[]): { taxableMinor: number; taxMinor: number } {
  return buckets.reduce(
    (sum, bucket) => ({
      taxableMinor: sum.taxableMinor + bucket.taxableMinor,
      taxMinor: sum.taxMinor + bucket.taxMinor,
    }),
    { taxableMinor: 0, taxMinor: 0 },
  );
}

/** CSV — accountant ko Excel mein kholne ke liye (koi quoting drama nahi). */
export function taxCsv(buckets: readonly TaxBucket[]): string {
  const lines = ["rate_percent,taxable,tax,orders"];
  for (const bucket of buckets) {
    lines.push(
      [
        (bucket.rateBps / 100).toFixed(2),
        (bucket.taxableMinor / 100).toFixed(2),
        (bucket.taxMinor / 100).toFixed(2),
        bucket.orders,
      ].join(","),
    );
  }
  return `${lines.join("\n")}\n`;
}
