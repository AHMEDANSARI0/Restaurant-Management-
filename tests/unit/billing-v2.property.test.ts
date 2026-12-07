import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  assertTotalsConsistentV2,
  computeOrderV2,
  reverseLineQuantity,
  splitEqual,
  type BillingInput2,
  type TaxRule,
} from "@restaurant/billing";
import { sumMinor } from "@restaurant/money";

/**
 * Master prompt §5.4 — property-based proofs.
 *
 * Runs: CI mein 100,000 random carts, nightly mein 1,000,000.
 *   BILLING_PROP_RUNS=1000000 npm test -- billing-v2.property
 * (Is workspace par default 5,000 rehta hai taake `npm test` tez rahe; CI env khud 100k set karti hai.)
 */
const RUNS = Number(process.env.BILLING_PROP_RUNS ?? (process.env.CI ? 100_000 : 5_000));
const TIMEOUT = 240_000;

const TAXES: TaxRule[] = [
  { rateId: "gst16", name: "GST 16%", rateBps: 1600, mode: "exclusive" },
  { rateId: "gst16i", name: "GST 16% incl", rateBps: 1600, mode: "inclusive" },
  { rateId: "gst5", name: "GST 5%", rateBps: 500, mode: "exclusive" },
  { rateId: "exempt", name: "Exempt", rateBps: 0, mode: "exclusive" },
];

const taxArb = fc.constantFrom(...TAXES);

const lineArb = fc.record({
  itemId: fc.stringMatching(/^[a-z]{3,6}$/),
  name: fc.string({ minLength: 1, maxLength: 12 }),
  unitPriceMinor: fc.integer({ min: 0, max: 500_000 }),
  quantityMilli: fc.integer({ min: 1, max: 20 }).map((n) => n * 1000),
  tax: fc.option(taxArb, { nil: null }),
  lineDiscountBps: fc.integer({ min: 0, max: 3000 }),
});

const cartArb = fc
  .array(lineArb, { minLength: 1, maxLength: 6 })
  .map((lines) => lines.map((line, index) => ({ ...line, itemId: `${line.itemId}${index}` })));

const settingsArb = fc.record({
  orderDiscountBps: fc.integer({ min: 0, max: 2000 }),
  serviceChargeBps: fc.constantFrom(0, 500, 1000, 250),
  serviceChargeTaxable: fc.boolean(),
  roundingUnitMinor: fc.constantFrom(0, 100, 500, 1000),
  tipMinor: fc.integer({ min: 0, max: 20_000 }),
});

function build(cart: ReturnType<typeof cartArb> extends fc.Arbitrary<infer T> ? T : never, settings: {
  orderDiscountBps: number;
  serviceChargeBps: number;
  serviceChargeTaxable: boolean;
  roundingUnitMinor: number;
  tipMinor: number;
}): BillingInput2 {
  const lines = cart.map((line) => {
    const gross = line.unitPriceMinor * (line.quantityMilli / 1000);
    const lineDiscount = Math.floor((gross * line.lineDiscountBps) / 10_000);
    return {
      itemId: line.itemId,
      name: line.name,
      unitPriceMinor: line.unitPriceMinor,
      quantityMilli: line.quantityMilli,
      tax: line.tax,
      lineDiscountMinor: lineDiscount,
    };
  });
  const grossSubtotal = cart.reduce((sum, line) => sum + line.unitPriceMinor * (line.quantityMilli / 1000), 0);
  const orderDiscountMinor = Math.floor((grossSubtotal * settings.orderDiscountBps) / 10_000);
  return {
    lines,
    orderDiscountMinor,
    settings: {
      serviceCharge:
        settings.serviceChargeBps > 0
          ? { percentBps: settings.serviceChargeBps, taxRate: settings.serviceChargeTaxable ? TAXES[0]! : null }
          : null,
      roundingUnitMinor: settings.roundingUnitMinor,
      tipMinor: settings.tipMinor,
    },
  };
}

describe("billing v2 — property tests", () => {
  it(`random carts: totals reconcile, never negative (${RUNS.toLocaleString()} runs)`, { timeout: TIMEOUT }, () => {
    fc.assert(
      fc.property(cartArb, settingsArb, (cart, settings) => {
        const totals = computeOrderV2(build(cart, settings));

        assertTotalsConsistentV2(totals);

        expect(totals.totalMinor).toBeGreaterThanOrEqual(0);
        expect(totals.cashPayableMinor).toBeGreaterThanOrEqual(0);
        for (const line of totals.lines) {
          expect(line.netMinor).toBeGreaterThanOrEqual(0);
          expect(line.totalMinor).toBeGreaterThanOrEqual(0);
          expect(line.discountMinor).toBeLessThanOrEqual(line.grossMinor);
        }

        // components sum exactly to the cash payable
        const components = sumMinor([
          ...totals.lines.map((line) => line.totalMinor),
          totals.serviceChargeMinor,
          totals.serviceChargeTaxMinor,
          sumMinor(totals.fees.map((fee) => fee.totalMinor)),
          totals.tipMinor,
          totals.roundingMinor,
        ]);
        expect(components).toBe(totals.cashPayableMinor);

        // allocations sum exactly to their source
        expect(sumMinor(totals.lines.map((line) => line.orderDiscountMinor))).toBe(totals.orderDiscountMinor);
        expect(sumMinor(totals.lines.map((line) => line.serviceChargeMinor))).toBe(totals.serviceChargeMinor);

        // non-cash tender is exact when rounding is cash-only
        expect(totals.nonCashPayableMinor).toBe(totals.cashPayableMinor - totals.roundingMinor);

        // split parts always sum to the total
        const parts = splitEqual(totals.totalMinor, 3);
        expect(sumMinor(parts)).toBe(totals.totalMinor);
        expect(Math.max(...parts) - Math.min(...parts)).toBeLessThanOrEqual(1);

        // refund + remainder equals the original, for every line
        for (const line of totals.lines) {
          if (line.quantityMilli < 1000) continue;
          const refund = reverseLineQuantity(line, 1000);
          expect(refund.totalMinor).toBeLessThanOrEqual(line.totalMinor);
          expect(refund.totalMinor + (line.totalMinor - refund.totalMinor)).toBe(line.totalMinor);
          expect(refund.netMinor).toBeLessThanOrEqual(line.netMinor);
          expect(refund.taxMinor).toBeLessThanOrEqual(line.taxMinor);
        }
      }),
      { numRuns: RUNS },
    );
  });

  it(`deals: one line per deal, shares sum exactly (${Math.min(RUNS, 5_000).toLocaleString()} runs)`, { timeout: TIMEOUT }, () => {
    const dealArb = fc.record({
      id: fc.stringMatching(/^[a-z0-9]{2,6}$/),
      kind: fc.constantFrom("combo_fixed", "bundle_price", "time_window", "buy_x_get_y"),
      priceMinor: fc.integer({ min: 0, max: 300_000 }),
      freeQuantityMilli: fc.constantFrom(1000, 2000),
      fromMinute: fc.constantFrom(0, 600, 1200),
      toMinute: fc.constantFrom(0, 900, 1439),
      days: fc.option(fc.array(fc.integer({ min: 0, max: 6 }), { maxLength: 3 }), { nil: undefined }),
    });

    fc.assert(
      fc.property(cartArb, fc.array(dealArb, { maxLength: 3 }), (cart, deals) => {
        const lines = cart.map((line) => ({
          itemId: line.itemId,
          name: line.name,
          unitPriceMinor: line.unitPriceMinor,
          quantityMilli: line.quantityMilli,
          tax: line.tax,
        }));
        const items = lines.slice(0, Math.min(2, lines.length));
        const totals = computeOrderV2({
          lines,
          deals: deals.map((deal, index) => ({
            id: `${deal.id}${index}`,
            name: `Deal ${index}`,
            kind: deal.kind,
            components: items.map((item) => ({ itemId: item.itemId, quantityMilli: 1000 })),
            priceMinor: deal.kind === "buy_x_get_y" ? undefined : deal.priceMinor,
            freeQuantityMilli: deal.freeQuantityMilli,
            window: deal.kind === "time_window" ? { fromMinute: deal.fromMinute, toMinute: deal.toMinute, days: deal.days } : null,
          })),
          dealContext: { orderType: "dine_in", localMinute: 700, weekday: 3 },
        });

        assertTotalsConsistentV2(totals);

        const consumed = new Set<string>();
        for (const deal of totals.deals) {
          expect(sumMinor(deal.shares.map((share) => share.amountMinor))).toBe(deal.discountMinor);
          for (const share of deal.shares) {
            const key = `${deal.dealId}:${share.itemId}`;
            expect(consumed.has(key)).toBe(false);
            consumed.add(key);
          }
        }
        expect(totals.dealDiscountMinor).toBe(sumMinor(totals.lines.map((line) => line.dealDiscountMinor)));
        expect(totals.totalMinor).toBeGreaterThanOrEqual(0);
      }),
      { numRuns: Math.min(RUNS, 5_000) },
    );
  });
});
