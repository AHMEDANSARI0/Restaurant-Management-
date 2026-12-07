import { describe, expect, it } from "vitest";
import { buildBillingInput, priceCartV2, priceLines, toOrderTotals, type CartLine, type MenuPricingRow, type PricingContext } from "@/lib/pos/pricing";
import { buildOrderPayload } from "@/lib/pos/payload";
import { CURRENCIES } from "@restaurant/money";
import { assertTotalsConsistentV2, computeOrderV2 } from "@restaurant/billing";

/**
 * Master prompt §5.4 — UI-to-total harness (unit level).
 *
 * POS terminal jo total dikhata hai, server jo store karta hai, aur billing package ka result —
 * teeno aik hi paisa hona chahiye. Browser-level version `tests/e2e/pos-day.spec.ts` mein hai.
 */

const MENU: MenuPricingRow[] = [
  { itemId: "karahi", name: "Chicken Karahi", basePriceMinor: 185_000, taxRateId: "gst16", taxName: "GST 16%", taxRateBps: 1600, taxInclusive: false },
  { itemId: "naan", name: "Naan", basePriceMinor: 4_000, taxRateId: "gst16", taxName: "GST 16%", taxRateBps: 1600, taxInclusive: false },
  { itemId: "raita", name: "Raita", basePriceMinor: 6_000, taxRateId: "gst16i", taxName: "GST 16% incl", taxRateBps: 1600, taxInclusive: true },
];

const menuMap = new Map(MENU.map((row) => [row.itemId, row]));

const cart: CartLine[] = [
  { lineId: "l1", itemId: "karahi", quantityMilli: 1000, modifiers: [] },
  { lineId: "l2", itemId: "naan", quantityMilli: 4000, modifiers: [] },
  { lineId: "l3", itemId: "raita", quantityMilli: 1000, modifiers: [{ optionId: "extra", name: "Extra", priceDeltaMinor: 2_000, quantity: 1 }] },
];

function context(overrides: Partial<PricingContext> = {}): PricingContext {
  return {
    menu: menuMap,
    orderDiscountMinor: 20_100,
    serviceChargePercentBps: 500,
    roundingUnitMinor: 100,
    ...overrides,
  };
}

describe("UI total = engine total = server snapshot", () => {
  it("POS terminal (client) aur server aik hi total dete hain", () => {
    const ctx = context();
    const clientTotals = priceLines(buildBillingInput(cart, ctx), ctx);
    const serverTotals = priceCartV2(cart, ctx);

    expect(toOrderTotals(serverTotals).totalMinor).toBe(clientTotals.totalMinor);
    expect(clientTotals.totalMinor).toBe(serverTotals.cashPayableMinor);
    expect(clientTotals.taxMinor).toBe(serverTotals.taxMinor);
  });

  it("order payload mein wahi total jata hai jo screen par tha", () => {
    const ctx = context();
    const displayed = priceLines(buildBillingInput(cart, ctx), ctx);
    const snapshot = priceCartV2(cart, ctx);

    const payload = buildOrderPayload({
      tenantId: "11111111-1111-1111-1111-111111111111",
      branchId: "a1111111-1111-1111-1111-111111111111",
      businessDate: "2026-12-05",
      clientOrderId: "66666666-6666-6666-6666-666666666601",
      idempotencyKey: "ui-to-total-0001",
      orderType: "takeaway",
      profileId: null,
      currency: CURRENCIES.PKR,
      taxMode: "exclusive",
      totals: toOrderTotals(snapshot),
      cart,
    });

    expect(payload.total_minor).toBe(displayed.totalMinor);
    expect(payload.total_minor).toBe(snapshot.cashPayableMinor);
    expect(payload.rounding_minor).toBe(snapshot.roundingMinor);
  });

  it("snapshot se dobara compute karke wahi total nikalta hai (audit trail)", () => {
    const snapshot = priceCartV2(cart, context());
    const replayed = computeOrderV2({
      lines: snapshot.lines.map((line) => ({
        itemId: line.itemId,
        name: line.name,
        unitPriceMinor: line.unitPriceMinor,
        quantityMilli: line.quantityMilli,
        modifiers: line.modifiers,
        tax: line.tax,
      })),
      orderDiscountMinor: snapshot.orderDiscountMinor,
      settings: {
        serviceCharge: { percentBps: snapshot.settings.serviceChargePercentBps },
        roundingUnitMinor: snapshot.settings.roundingUnitMinor,
      },
    });

    expect(replayed.cashPayableMinor).toBe(snapshot.cashPayableMinor);
    expect(replayed.taxMinor).toBe(snapshot.taxMinor);
    expect(replayed.billingVersion).toBe(snapshot.billingVersion);
    assertTotalsConsistentV2(replayed);
  });

  it("add / change / delete ke baad total dobara sahi banta hai", () => {
    const ctx = context({ orderDiscountMinor: 0 });
    const base = priceCartV2(cart, ctx);
    const added = priceCartV2([...cart, { lineId: "l4", itemId: "naan", quantityMilli: 2000, modifiers: [] }], ctx);
    const removed = priceCartV2(cart.filter((line) => line.lineId !== "l3"), ctx);
    const changed = priceCartV2(
      cart.map((line) => (line.lineId === "l2" ? { ...line, quantityMilli: 2000 } : line)),
      ctx,
    );

    expect(added.cashPayableMinor).toBeGreaterThan(base.cashPayableMinor);
    expect(removed.cashPayableMinor).toBeLessThan(base.cashPayableMinor);
    expect(changed.cashPayableMinor).toBeLessThan(base.cashPayableMinor);
    for (const result of [base, added, removed, changed]) assertTotalsConsistentV2(result);
  });

  it("billingVersion snapshot ke sath chalta hai", () => {
    const snapshot = priceCartV2(cart, context());
    expect(snapshot.billingVersion).toBe(2);
    expect(snapshot.settings.roundingUnitMinor).toBe(100);
  });
});
