import { describe, it, expect } from "vitest";
import { computeOrder, assertTotalsConsistent, BillingError } from "@restaurant/billing";
import type { TaxRule } from "@restaurant/billing";

const gst16: TaxRule = { rateId: "gst", name: "GST 16%", rateBps: 1600, mode: "inclusive" };
const gst16x: TaxRule = { rateId: "gst", name: "GST 16%", rateBps: 1600, mode: "exclusive" };
const vat5: TaxRule = { rateId: "vat", name: "VAT 5%", rateBps: 500, mode: "exclusive" };

describe("billing — inclusive tax (Pakistan menu style)", () => {
  it("extracts tax from the menu price without changing the customer total", () => {
    const totals = computeOrder({
      lines: [{ itemId: "biryani", name: "Biryani", unitPriceMinor: 45000, quantityMilli: 1000, tax: gst16 }],
    });

    expect(totals.totalMinor).toBe(45000);
    expect(totals.taxMinor).toBe(6207);
    expect(totals.lines[0]?.netMinor).toBe(38793);
    assertTotalsConsistent(totals);
  });

  it("keeps total exact for a two-unit line", () => {
    const totals = computeOrder({
      lines: [{ itemId: "naan", name: "Naan", unitPriceMinor: 3000, quantityMilli: 2000, tax: gst16 }],
    });

    expect(totals.totalMinor).toBe(6000);
    expect(totals.taxMinor).toBe(828);
    assertTotalsConsistent(totals);
  });
});

describe("billing — exclusive tax", () => {
  it("adds tax on top of the price", () => {
    const totals = computeOrder({
      lines: [{ itemId: "karahi", name: "Karahi", unitPriceMinor: 120000, quantityMilli: 1000, tax: gst16x }],
    });

    expect(totals.netSubtotalCheck ?? totals.lines[0]?.netMinor).toBe(totals.lines[0]?.netMinor);
    expect(totals.lines[0]?.taxMinor).toBe(19200);
    expect(totals.totalMinor).toBe(139200);
    assertTotalsConsistent(totals);
  });

  it("splits multiple rates into separate buckets", () => {
    const totals = computeOrder({
      lines: [
        { itemId: "rice", name: "Rice", unitPriceMinor: 20000, quantityMilli: 1000, tax: gst16x },
        { itemId: "juice", name: "Juice", unitPriceMinor: 10000, quantityMilli: 1000, tax: vat5 },
      ],
    });

    expect(totals.taxBreakdown).toHaveLength(2);
    expect(totals.taxMinor).toBe(3700);
    expect(totals.totalMinor).toBe(33700);
    assertTotalsConsistent(totals);
  });

  it("handles tax-free lines without creating a bucket", () => {
    const totals = computeOrder({
      lines: [{ itemId: "water", name: "Water", unitPriceMinor: 5000, quantityMilli: 1000, tax: null }],
    });

    expect(totals.taxMinor).toBe(0);
    expect(totals.taxBreakdown).toHaveLength(0);
    expect(totals.totalMinor).toBe(5000);
  });
});

describe("billing — modifiers and quantities", () => {
  it("charges modifier deltas per unit", () => {
    const totals = computeOrder({
      lines: [
        {
          itemId: "burger",
          name: "Burger",
          unitPriceMinor: 50000,
          quantityMilli: 2000,
          modifiers: [{ name: "Extra cheese", priceDeltaMinor: 5000, quantity: 1 }],
          tax: gst16x,
        },
      ],
    });

    expect(totals.lines[0]?.grossMinor).toBe(110000);
    expect(totals.totalMinor).toBe(127600);
    assertTotalsConsistent(totals);
  });

  it("supports weighed items in thousandths", () => {
    const totals = computeOrder({
      lines: [{ itemId: "mutabak", name: "Mutton per kg", unitPriceMinor: 250000, quantityMilli: 750, tax: gst16x }],
    });

    expect(totals.lines[0]?.grossMinor).toBe(187500);
    expect(totals.totalMinor).toBe(217500);
  });
});

describe("billing — discounts", () => {
  it("distributes an order discount proportionally without losing a paisa", () => {
    const totals = computeOrder({
      lines: [
        { itemId: "a", name: "A", unitPriceMinor: 10000, quantityMilli: 1000, tax: gst16x },
        { itemId: "b", name: "B", unitPriceMinor: 20000, quantityMilli: 1000, tax: gst16x },
        { itemId: "c", name: "C", unitPriceMinor: 30000, quantityMilli: 1000, tax: gst16x },
      ],
      orderDiscountMinor: 10000,
    });

    const discounts = totals.lines.map((l) => l.discountMinor);
    expect(discounts.reduce((a, b) => a + b, 0)).toBe(10000);
    expect(discounts).toEqual([1667, 3333, 5000]);
    expect(totals.totalMinor).toBe(60000 - 10000 + Math.round((60000 - 10000) * 0.16));
    assertTotalsConsistent(totals);
  });

  it("applies per-line discounts and rejects over-discounting", () => {
    const totals = computeOrder({
      lines: [
        { itemId: "a", name: "A", unitPriceMinor: 10000, quantityMilli: 1000, tax: gst16x, lineDiscountMinor: 2000 },
      ],
    });
    expect(totals.lines[0]?.discountMinor).toBe(2000);
    expect(totals.totalMinor).toBe(9280);

    expect(() =>
      computeOrder({
        lines: [{ itemId: "a", name: "A", unitPriceMinor: 10000, quantityMilli: 1000, tax: gst16x }],
        orderDiscountMinor: 20000,
      }),
    ).toThrow(BillingError);
  });

  it("reduces inclusive tax when a discount is applied", () => {
    const totals = computeOrder({
      lines: [{ itemId: "a", name: "A", unitPriceMinor: 45000, quantityMilli: 1000, tax: gst16 }],
      orderDiscountMinor: 9000,
    });

    expect(totals.totalMinor).toBe(36000);
    expect(totals.taxMinor).toBe(4966);
    assertTotalsConsistent(totals);
  });
});

describe("billing — service charge, tip and rounding", () => {
  it("adds a non-taxable service charge", () => {
    const totals = computeOrder({
      lines: [{ itemId: "a", name: "A", unitPriceMinor: 100000, quantityMilli: 1000, tax: gst16x }],
      serviceCharge: { percentBps: 1000 },
    });

    expect(totals.serviceChargeMinor).toBe(10000);
    expect(totals.taxMinor).toBe(16000);
    expect(totals.totalMinor).toBe(126000);
    assertTotalsConsistent(totals);
  });

  it("adds a taxable service charge into the tax bucket", () => {
    const totals = computeOrder({
      lines: [{ itemId: "a", name: "A", unitPriceMinor: 100000, quantityMilli: 1000, tax: gst16x }],
      serviceCharge: { percentBps: 1000, taxRate: gst16x },
    });

    expect(totals.serviceChargeMinor).toBe(10000);
    expect(totals.serviceChargeTaxMinor).toBe(1600);
    expect(totals.taxMinor).toBe(17600);
    expect(totals.totalMinor).toBe(127600);
    assertTotalsConsistent(totals);
  });

  it("keeps the tip non-taxable and outside the tax base", () => {
    const totals = computeOrder({
      lines: [{ itemId: "a", name: "A", unitPriceMinor: 100000, quantityMilli: 1000, tax: gst16x }],
      tipMinor: 5000,
    });

    expect(totals.taxMinor).toBe(16000);
    expect(totals.totalMinor).toBe(121000);
    assertTotalsConsistent(totals);
  });

  it("rounds to the nearest rupee at total level only", () => {
    const totals = computeOrder({
      lines: [{ itemId: "a", name: "A", unitPriceMinor: 9999, quantityMilli: 1000, tax: null }],
      roundingUnitMinor: 100,
    });

    expect(totals.lines[0]?.totalMinor).toBe(9999);
    expect(totals.roundingMinor).toBe(1);
    expect(totals.totalMinor).toBe(10000);
    assertTotalsConsistent(totals);
  });
});

describe("billing — invariants", () => {
  it("rejects an empty order", () => {
    expect(() => computeOrder({ lines: [] })).toThrow(BillingError);
  });

  it("rejects negative amounts", () => {
    expect(() =>
      computeOrder({ lines: [{ itemId: "a", name: "A", unitPriceMinor: -100, quantityMilli: 1000 }] }),
    ).toThrow(BillingError);
    expect(() =>
      computeOrder({ lines: [{ itemId: "a", name: "A", unitPriceMinor: 100, quantityMilli: 1000 }], tipMinor: -1 }),
    ).toThrow(BillingError);
  });

  it("keeps integer math exact across a large mixed order", () => {
    const totals = computeOrder({
      lines: [
        { itemId: "1", name: "Chicken Biryani", unitPriceMinor: 45000, quantityMilli: 3000, tax: gst16 },
        { itemId: "2", name: "Raita", unitPriceMinor: 5000, quantityMilli: 3000, tax: gst16 },
        { itemId: "3", name: "Cola", unitPriceMinor: 12000, quantityMilli: 2000, tax: gst16x },
        {
          itemId: "4",
          name: "Burger",
          unitPriceMinor: 55000,
          quantityMilli: 1000,
          modifiers: [{ name: "Fries", priceDeltaMinor: 15000, quantity: 1 }],
          tax: gst16,
        },
      ],
      orderDiscountMinor: 5000,
      serviceCharge: { percentBps: 500 },
      tipMinor: 10000,
      roundingUnitMinor: 100,
    });

    expect(Number.isInteger(totals.totalMinor)).toBe(true);
    assertTotalsConsistent(totals);
  });
});
