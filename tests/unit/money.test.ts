import { describe, it, expect } from "vitest";
import {
  CURRENCIES,
  allocate,
  formatMoney,
  fromMinor,
  mulDivRound,
  percentOf,
  roundToNearest,
  sumMinor,
  toMinor,
  MoneyError,
} from "@restaurant/money";

describe("money — conversion", () => {
  it("converts decimals to minor units per currency exponent", () => {
    expect(toMinor("1250.50", 2)).toBe(125050);
    expect(toMinor(1250.5, 2)).toBe(125050);
    expect(toMinor("1250", 0)).toBe(1250);
    expect(toMinor("1.234", 3)).toBe(1234);
  });

  it("round-trips without drift", () => {
    expect(fromMinor(125050, 2)).toBe(1250.5);
    expect(toMinor(fromMinor(999999, 2), 2)).toBe(999999);
  });

  it("rejects malformed amounts", () => {
    expect(() => toMinor("12.5.3", 2)).toThrow(MoneyError);
    expect(() => toMinor("abc", 2)).toThrow(MoneyError);
    expect(() => toMinor(10, 9)).toThrow(MoneyError);
  });
});

describe("money — integer arithmetic", () => {
  it("rounds half up, including negatives", () => {
    expect(mulDivRound(1005, 1, 2)).toBe(503);
    expect(mulDivRound(-1005, 1, 2)).toBe(-503);
    expect(mulDivRound(1004, 1, 2)).toBe(502);
  });

  it("computes percentages without floating point drift", () => {
    expect(percentOf(45000, 1600)).toBe(7200);
    expect(percentOf(33333, 1600)).toBe(5333);
    expect(percentOf(0, 1600)).toBe(0);
  });

  it("rounds to the nearest configured unit", () => {
    expect(roundToNearest(9999, 100)).toBe(10000);
    expect(roundToNearest(9949, 100)).toBe(9900);
    expect(roundToNearest(9950, 100)).toBe(10000);
    expect(roundToNearest(9999, 1)).toBe(9999);
  });

  it("sums safely and rejects unsafe integers", () => {
    expect(sumMinor([1, 2, 3])).toBe(6);
    expect(() => sumMinor([Number.MAX_SAFE_INTEGER, 1])).toThrow(MoneyError);
  });
});

describe("money — allocation", () => {
  it("distributes without losing or creating a paisa", () => {
    const parts = allocate(10000, [10000, 20000, 30000]);
    expect(parts.reduce((a, b) => a + b, 0)).toBe(10000);
    expect(parts).toEqual([1667, 3333, 5000]);
  });

  it("handles zero weights deterministically", () => {
    const parts = allocate(1000, [0, 0, 0]);
    expect(parts.reduce((a, b) => a + b, 0)).toBe(1000);
  });

  it("handles more weights than amount", () => {
    const parts = allocate(2, [1, 1, 1]);
    expect(parts.reduce((a, b) => a + b, 0)).toBe(2);
    expect(parts.every((p) => Number.isInteger(p))).toBe(true);
  });
});

describe("money — formatting", () => {
  it("shows PKR without decimals while keeping full precision in storage", () => {
    expect(formatMoney(125050, { currency: CURRENCIES.PKR })).toBe("Rs 1,251");
    expect(formatMoney(125000, { currency: CURRENCIES.PKR })).toBe("Rs 1,250");
    expect(formatMoney(125050, { currency: CURRENCIES.PKR, displayDecimals: 2 })).toBe("Rs 1,250.50");
  });

  it("formats currencies with other exponents", () => {
    expect(formatMoney(1250, { currency: CURRENCIES.JPY })).toBe("¥ 1,250");
    expect(formatMoney(1234, { currency: CURRENCIES.KWD, locale: "en-KW" })).toBe("KD 1.234");
  });

  it("can hide the symbol", () => {
    expect(formatMoney(50000, { currency: CURRENCIES.PKR, showSymbol: false })).toBe("500");
  });
});
