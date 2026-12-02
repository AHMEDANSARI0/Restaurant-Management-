import { describe, it, expect } from "vitest";
import {
  MANUAL_DISCOUNT_ERRORS,
  describeDiscountLabel,
  isValidCodeFormat,
  manualDiscountMinor,
  normalizeCode,
  parseDiscountValue,
  percentToBps,
} from "../../apps/web/lib/discounts/math";

describe("discounts — codes", () => {
  it("normalises codes to uppercase", () => {
    expect(normalizeCode("  eid10 ")).toBe("EID10");
    expect(normalizeCode("flat-100")).toBe("FLAT-100");
  });

  it("accepts sane formats and rejects junk", () => {
    expect(isValidCodeFormat("eid10")).toBe(true);
    expect(isValidCodeFormat("FLAT_100")).toBe(true);
    expect(isValidCodeFormat("a")).toBe(false);
    expect(isValidCodeFormat("has space")).toBe(false);
    expect(isValidCodeFormat("dollar$")).toBe(false);
    expect(isValidCodeFormat("x".repeat(33))).toBe(false);
  });
});

describe("discounts — percent manual discount", () => {
  it("computes a percentage of the subtotal", () => {
    const result = manualDiscountMinor({ kind: "percent", value: 10, subtotalMinor: 100000, exponent: 2 });
    expect(result).toEqual({ ok: true, discountMinor: 10000, valueBps: 1000, label: "10% off" });
  });

  it("rounds to the nearest minor unit", () => {
    const result = manualDiscountMinor({ kind: "percent", value: 12.5, subtotalMinor: 999, exponent: 2 });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.discountMinor).toBe(125);
  });

  it("rejects percentages above 100", () => {
    const result = manualDiscountMinor({ kind: "percent", value: 120, subtotalMinor: 100000, exponent: 2 });
    expect(result).toEqual({ ok: false, error: "percent_out_of_range" });
  });

  it("rejects zero and negative values", () => {
    for (const value of [0, -5]) {
      const result = manualDiscountMinor({ kind: "percent", value, subtotalMinor: 100000, exponent: 2 });
      expect(result).toEqual({ ok: false, error: "invalid_value" });
    }
  });

  it("never discounts an empty subtotal", () => {
    const result = manualDiscountMinor({ kind: "percent", value: 10, subtotalMinor: 0, exponent: 2 });
    expect(result).toEqual({ ok: false, error: "exceeds_subtotal" });
  });
});

describe("discounts — amount manual discount", () => {
  it("converts major units to minor", () => {
    const result = manualDiscountMinor({ kind: "amount", value: 250, subtotalMinor: 100000, exponent: 2 });
    expect(result).toEqual({ ok: true, discountMinor: 25000, valueMinor: 25000, label: "Amount off" });
  });

  it("rejects more than the subtotal", () => {
    const result = manualDiscountMinor({ kind: "amount", value: 2000, subtotalMinor: 100000, exponent: 2 });
    expect(result).toEqual({ ok: false, error: "exceeds_subtotal" });
  });

  it("handles zero-decimal currencies", () => {
    const result = manualDiscountMinor({ kind: "amount", value: 500, subtotalMinor: 100000, exponent: 0 });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.discountMinor).toBe(500);
  });
});

describe("discounts — helpers", () => {
  it("converts percent to basis points", () => {
    expect(percentToBps(10)).toBe(1000);
    expect(percentToBps(12.5)).toBe(1250);
    expect(percentToBps(0.25)).toBe(25);
  });

  it("parses user input with % and commas", () => {
    expect(parseDiscountValue("10%")).toBe(10);
    expect(parseDiscountValue("1,250.50")).toBe(1250.5);
    expect(parseDiscountValue("abc")).toBeNull();
    expect(parseDiscountValue("")).toBeNull();
    expect(parseDiscountValue("10.555")).toBeNull();
  });

  it("labels a coupon, a manual discount and a blank one", () => {
    expect(describeDiscountLabel({ kind: "coupon", code: "EID10" })).toBe("Discount (EID10)");
    expect(describeDiscountLabel({ kind: "manual", reason: "Regular customer" })).toBe(
      "Discount (Regular customer)",
    );
    expect(describeDiscountLabel({ kind: "manual" })).toBe("Discount");
  });

  it("has a message for every error", () => {
    for (const message of Object.values(MANUAL_DISCOUNT_ERRORS)) {
      expect(message.length).toBeGreaterThan(5);
    }
  });
});
