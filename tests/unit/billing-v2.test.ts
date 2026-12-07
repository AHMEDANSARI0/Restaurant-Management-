import { describe, expect, it } from "vitest";
import {
  BILLING_VERSION,
  BillingV2Error,
  assertTotalsConsistentV2,
  computeOrderV2,
  isWindowActive,
  reverseLineQuantity,
  splitEqual,
  type BillingInput2,
  type TaxRule,
} from "@restaurant/billing";

const EXCLUSIVE_16: TaxRule = { rateId: "gst16", name: "GST 16%", rateBps: 1600, mode: "exclusive" };
const INCLUSIVE_16: TaxRule = { rateId: "gst16i", name: "GST 16% inclusive", rateBps: 1600, mode: "inclusive" };

function totals(input: BillingInput2) {
  const result = computeOrderV2(input);
  assertTotalsConsistentV2(result);
  return result;
}

describe("§5.3 golden example 1 — exclusive tax", () => {
  const result = totals({
    lines: [
      { itemId: "karahi", name: "Karahi", unitPriceMinor: 185_000, quantityMilli: 1000, tax: EXCLUSIVE_16 },
      { itemId: "naan", name: "Naan", unitPriceMinor: 4_000, quantityMilli: 4000, tax: EXCLUSIVE_16 },
    ],
    orderDiscountMinor: 20_100,
    settings: {
      serviceCharge: { percentBps: 500 },
      roundingUnitMinor: 100,
    },
  });

  it("subtotal 2,010.00", () => expect(result.subtotalMinor).toBe(201_000));
  it("10% order discount = 201.00", () => expect(result.orderDiscountMinor).toBe(20_100));
  it("net = 1,809.00", () =>
    expect(result.lines.reduce((sum, line) => sum + line.netMinor, 0)).toBe(180_900));
  it("service charge 5% of net = 90.45", () => expect(result.serviceChargeMinor).toBe(9_045));
  it("tax 16% of net = 289.44 (service charge non-taxable)", () => expect(result.taxMinor).toBe(28_944));
  it("total before rounding = 2,188.89", () => expect(result.nonCashPayableMinor).toBe(218_889));
  it("cash payable rounds to Rs 2,189 with +0.11 adjustment", () => {
    expect(result.cashPayableMinor).toBe(218_900);
    expect(result.roundingMinor).toBe(11);
  });
  it("billingVersion snapshot ke sath aata hai", () => expect(result.billingVersion).toBe(BILLING_VERSION));
});

describe("§5.3 golden example 2 — inclusive tax", () => {
  it("Rs 1,160 inclusive 16% = net 1,000 + tax 160", () => {
    const result = totals({
      lines: [{ itemId: "a", name: "A", unitPriceMinor: 116_000, quantityMilli: 1000, tax: INCLUSIVE_16 }],
    });
    expect(result.lines[0]?.netMinor).toBe(100_000);
    expect(result.taxMinor).toBe(16_000);
    expect(result.totalMinor).toBe(116_000);
  });
});

describe("§5.3 golden example 3 — equal split", () => {
  it("Rs 1,000 among 3 = 333.34 / 333.33 / 333.33", () => {
    expect(splitEqual(100_000, 3)).toEqual([33_334, 33_333, 33_333]);
  });

  it("har split ka jama exact hota hai", () => {
    for (const total of [1, 999, 100_000, 123_457]) {
      for (const parts of [1, 2, 3, 7, 13]) {
        const shares = splitEqual(total, parts);
        expect(shares.reduce((a, b) => a + b, 0)).toBe(total);
        expect(Math.max(...shares) - Math.min(...shares)).toBeLessThanOrEqual(1);
      }
    }
  });
});

describe("§5.3 golden example 4 — partial refund of an inclusive line", () => {
  it("refund + remaining = original, tax share proportional", () => {
    const result = totals({
      lines: [{ itemId: "a", name: "Biryani", unitPriceMinor: 116_000, quantityMilli: 1000, tax: INCLUSIVE_16 }],
    });
    const line = result.lines[0]!;
    const refund = reverseLineQuantity(line, 1000);
    expect(refund.totalMinor + (line.totalMinor - refund.totalMinor)).toBe(line.totalMinor);
    expect(refund.taxMinor).toBe(line.taxMinor);
    expect(refund.netMinor).toBe(line.netMinor);
  });

  it("aadha refund: har component ka share", () => {
    const result = totals({
      lines: [{ itemId: "a", name: "Karahi", unitPriceMinor: 185_000, quantityMilli: 2000, tax: EXCLUSIVE_16 }],
      settings: { serviceCharge: { percentBps: 500 } },
    });
    const line = result.lines[0]!;
    const half = reverseLineQuantity(line, 1000);
    expect(half.netMinor).toBe(Math.round(line.netMinor / 2));
    expect(half.taxMinor).toBe(Math.round(line.taxMinor / 2));
    expect(half.serviceChargeMinor + (line.serviceChargeMinor - half.serviceChargeMinor)).toBe(line.serviceChargeMinor);
  });

  it("quantity se zyada refund reject hota hai", () => {
    const result = totals({ lines: [{ itemId: "a", name: "A", unitPriceMinor: 100, quantityMilli: 1000 }] });
    expect(() => reverseLineQuantity(result.lines[0]!, 2000)).toThrow(BillingV2Error);
  });
});

describe("§5.1 order of operations", () => {
  it("deals pehle, phir line discount, phir order discount", () => {
    const result = totals({
      lines: [
        { itemId: "karahi", name: "Karahi", unitPriceMinor: 185_000, quantityMilli: 1000, tax: EXCLUSIVE_16 },
        { itemId: "naan", name: "Naan", unitPriceMinor: 4_000, quantityMilli: 2000, tax: EXCLUSIVE_16 },
      ],
      deals: [
        {
          id: "combo-1",
          name: "Karahi + 2 Naan",
          kind: "combo_fixed",
          components: [
            { itemId: "karahi", quantityMilli: 1000 },
            { itemId: "naan", quantityMilli: 2000 },
          ],
          priceMinor: 150_000,
        },
      ],
      orderDiscountMinor: 1_000,
      settings: { serviceCharge: { percentBps: 500 } },
    });
    expect(result.deals).toHaveLength(1);
    expect(result.dealDiscountMinor).toBe(193_000 - 150_000);
    expect(result.lines.every((line) => line.consumedByDealIds.includes("combo-1"))).toBe(true);
    expect(result.orderDiscountMinor).toBe(1_000);
  });

  it("ek line sirf ek deal mein khatam hoti hai", () => {
    const result = totals({
      lines: [{ itemId: "karahi", name: "Karahi", unitPriceMinor: 100_000, quantityMilli: 1000 }],
      deals: [
        { id: "d1", name: "Deal 1", kind: "combo_fixed", components: [{ itemId: "karahi", quantityMilli: 1000 }], priceMinor: 90_000 },
        { id: "d2", name: "Deal 2", kind: "bundle_price", components: [{ itemId: "karahi", quantityMilli: 1000 }], priceMinor: 80_000 },
      ],
    });
    expect(result.deals).toHaveLength(1);
    expect(result.deals[0]?.dealId).toBe("d1");
  });

  it("ties: best customer value pehle, phir deal id", () => {
    const result = totals({
      lines: [{ itemId: "karahi", name: "Karahi", unitPriceMinor: 100_000, quantityMilli: 1000 }],
      deals: [
        { id: "b", name: "B", kind: "combo_fixed", components: [{ itemId: "karahi", quantityMilli: 1000 }], priceMinor: 90_000 },
        { id: "a", name: "A", kind: "combo_fixed", components: [{ itemId: "karahi", quantityMilli: 1000 }], priceMinor: 85_000 },
      ],
    });
    expect(result.deals[0]?.dealId).toBe("a");
  });

  it("buy-x-get-y cheapest unit free karta hai", () => {
    const result = totals({
      lines: [
        { itemId: "chai", name: "Chai", unitPriceMinor: 20_000, quantityMilli: 3000 },
        { itemId: "naan", name: "Naan", unitPriceMinor: 4_000, quantityMilli: 3000 },
      ],
      deals: [
        {
          id: "bxgy",
          name: "3 lo 1 free",
          kind: "buy_x_get_y",
          components: [
            { itemId: "chai", quantityMilli: 3000 },
            { itemId: "naan", quantityMilli: 1000 },
          ],
          freeQuantityMilli: 1000,
        },
      ],
    });
    expect(result.dealDiscountMinor).toBe(4000);
    expect(result.lines.reduce((sum, line) => sum + line.dealDiscountMinor, 0)).toBe(4000);
  });

  it("service charge net par lagta hai aur per-line allocate hota hai", () => {
    const result = totals({
      lines: [
        { itemId: "a", name: "A", unitPriceMinor: 100_001, quantityMilli: 1000 },
        { itemId: "b", name: "B", unitPriceMinor: 33_333, quantityMilli: 1000 },
      ],
      settings: { serviceCharge: { percentBps: 500 } },
    });
    expect(result.serviceChargeMinor).toBe(Math.round(133_334 * 0.05));
    expect(result.lines.reduce((sum, line) => sum + line.serviceChargeMinor, 0)).toBe(result.serviceChargeMinor);
  });

  it("waived service charge = zero", () => {
    const result = totals({
      lines: [{ itemId: "a", name: "A", unitPriceMinor: 50_000, quantityMilli: 1000 }],
      settings: { serviceCharge: { percentBps: 500, waived: true } },
    });
    expect(result.serviceChargeMinor).toBe(0);
    expect(result.settings.serviceChargeWaived).toBe(true);
  });

  it("tip tax ke baad, tax nahi lagta", () => {
    const result = totals({
      lines: [{ itemId: "a", name: "A", unitPriceMinor: 100_000, quantityMilli: 1000, tax: EXCLUSIVE_16 }],
      settings: { tipMinor: 5_000 },
    });
    expect(result.tipMinor).toBe(5_000);
    expect(result.taxMinor).toBe(16_000);
    expect(result.totalMinor).toBe(121_000);
  });

  it("fees apni tax treatment ke sath alag lines hain", () => {
    const result = totals({
      lines: [{ itemId: "a", name: "A", unitPriceMinor: 100_000, quantityMilli: 1000 }],
      settings: {
        fees: [
          { id: "delivery", name: "Delivery", amountMinor: 15_000, tax: EXCLUSIVE_16 },
          { id: "packaging", name: "Packaging", amountMinor: 2_000 },
        ],
      },
    });
    expect(result.feesMinor).toBe(17_000);
    expect(result.feeTaxMinor).toBe(2_400);
    expect(result.totalMinor).toBe(100_000 + 17_000 + 2_400);
  });

  it("tax per invoice mode buckets par aik dafa round karta hai", () => {
    const lines = [
      { itemId: "a", name: "A", unitPriceMinor: 5_555, quantityMilli: 1000, tax: EXCLUSIVE_16 },
      { itemId: "b", name: "B", unitPriceMinor: 5_555, quantityMilli: 1000, tax: EXCLUSIVE_16 },
    ];
    const perLine = totals({ lines });
    const perInvoice = totals({ lines, settings: { taxComputation: "per_invoice" } });
    expect(perLine.taxMinor).toBe(889 + 889);
    expect(perInvoice.taxMinor).toBe(1_778);
    expect(perInvoice.settings.taxComputation).toBe("per_invoice");
  });
});

describe("§5.2 edge cases", () => {
  it("zero-price line allowed hai", () => {
    const result = totals({ lines: [{ itemId: "free", name: "Complimentary", unitPriceMinor: 0, quantityMilli: 1000 }] });
    expect(result.totalMinor).toBe(0);
  });

  it("100% discount = zero total", () => {
    const result = totals({
      lines: [{ itemId: "a", name: "A", unitPriceMinor: 50_000, quantityMilli: 1000 }],
      orderDiscountMinor: 50_000,
    });
    expect(result.totalMinor).toBe(0);
    expect(result.orderDiscountMinor).toBe(50_000);
  });

  it("line se badi discount reject hoti hai", () => {
    expect(() =>
      totals({
        lines: [{ itemId: "a", name: "A", unitPriceMinor: 1_000, quantityMilli: 1000 }],
        orderDiscountMinor: 1_001,
      }),
    ).toThrow(/exceeds the discountable amount/);
  });

  it("negative modifier delta price ghatata hai", () => {
    const result = totals({
      lines: [
        {
          itemId: "a",
          name: "A",
          unitPriceMinor: 10_000,
          quantityMilli: 1000,
          modifiers: [{ name: "No cheese", priceDeltaMinor: -1_500, quantity: 1 }],
        },
      ],
    });
    expect(result.lines[0]?.grossMinor).toBe(8_500);
  });

  it("mixed inclusive + exclusive + exempt ek order mein", () => {
    const result = totals({
      lines: [
        { itemId: "a", name: "A", unitPriceMinor: 116_000, quantityMilli: 1000, tax: INCLUSIVE_16 },
        { itemId: "b", name: "B", unitPriceMinor: 100_000, quantityMilli: 1000, tax: EXCLUSIVE_16 },
        { itemId: "c", name: "C", unitPriceMinor: 50_000, quantityMilli: 1000, tax: null },
      ],
    });
    expect(result.taxBreakdown).toHaveLength(2);
    expect(result.taxMinor).toBe(16_000 + 16_000);
    expect(result.totalMinor).toBe(116_000 + 116_000 + 50_000);
  });

  it("quantity 1000 par bhi integer rehta hai", () => {
    const result = totals({ lines: [{ itemId: "a", name: "A", unitPriceMinor: 999, quantityMilli: 1000_000 }] });
    expect(result.subtotalMinor).toBe(999_000);
    expect(Number.isSafeInteger(result.totalMinor)).toBe(true);
  });

  it("cash rounding idempotent hai", () => {
    const base = { lines: [{ itemId: "a", name: "A", unitPriceMinor: 123_457, quantityMilli: 1000 }] };
    const first = totals({ ...base, settings: { roundingUnitMinor: 100 } });
    const second = totals({
      lines: [{ itemId: "a", name: "A", unitPriceMinor: first.cashPayableMinor, quantityMilli: 1000 }],
      settings: { roundingUnitMinor: 100 },
    });
    expect(second.cashPayableMinor).toBe(first.cashPayableMinor);
    expect(second.roundingMinor).toBe(0);
  });

  it("non-cash tender exact rehta hai", () => {
    const result = totals({
      lines: [{ itemId: "a", name: "A", unitPriceMinor: 123_457, quantityMilli: 1000 }],
      settings: { roundingUnitMinor: 100 },
    });
    expect(result.nonCashPayableMinor).toBe(123_457);
    expect(result.totalMinor).toBe(123_457);
  });

  it("time window: overnight window sahi chalti hai", () => {
    const window = { fromMinute: 22 * 60, toMinute: 2 * 60 };
    expect(isWindowActive(window, { orderType: "dine_in", localMinute: 23 * 60 })).toBe(true);
    expect(isWindowActive(window, { orderType: "dine_in", localMinute: 60 })).toBe(true);
    expect(isWindowActive(window, { orderType: "dine_in", localMinute: 12 * 60 })).toBe(false);
  });

  it("time window deal sirf window ke andar lagti hai", () => {
    const input: BillingInput2 = {
      lines: [{ itemId: "karahi", name: "Karahi", unitPriceMinor: 100_000, quantityMilli: 1000 }],
      deals: [
        {
          id: "happy-hour",
          name: "Happy hour",
          kind: "time_window",
          components: [{ itemId: "karahi", quantityMilli: 1000 }],
          priceMinor: 80_000,
          window: { fromMinute: 21 * 60, toMinute: 23 * 60, days: [4, 5] },
        },
      ],
      dealContext: { orderType: "dine_in", localMinute: 22 * 60, weekday: 5 },
    };
    expect(computeOrderV2(input).dealDiscountMinor).toBe(20_000);
    expect(computeOrderV2({ ...input, dealContext: { orderType: "dine_in", localMinute: 12 * 60, weekday: 5 } }).deals).toHaveLength(0);
    expect(computeOrderV2({ ...input, dealContext: { orderType: "dine_in", localMinute: 22 * 60, weekday: 1 } }).deals).toHaveLength(0);
  });

  it("order type gating kaam karti hai (takeaway deal eat-in par nahi)", () => {
    const result = totals({
      lines: [{ itemId: "a", name: "A", unitPriceMinor: 10_000, quantityMilli: 1000 }],
      deals: [
        {
          id: "dine-only",
          name: "Dine-in only",
          kind: "combo_fixed",
          components: [{ itemId: "a", quantityMilli: 1000 }],
          priceMinor: 8_000,
          orderTypes: ["dine_in"],
        },
      ],
      dealContext: { orderType: "takeaway" },
    });
    expect(result.deals).toHaveLength(0);
  });

  it("khali order reject hota hai", () => {
    expect(() => totals({ lines: [] })).toThrow(BillingV2Error);
  });
});
