import { describe, it, expect } from "vitest";
import {
  TENDER_ERRORS,
  cashQuickAmounts,
  computeChange,
  remainingDue,
  shiftVariance,
  summariseTender,
  validateTender,
  varianceLabel,
} from "../../apps/web/lib/payments/tender";

describe("tender — remaining due", () => {
  it("subtracts payments and never goes negative", () => {
    expect(remainingDue(45000, 0)).toBe(45000);
    expect(remainingDue(45000, 20000)).toBe(25000);
    expect(remainingDue(45000, 45000)).toBe(0);
    expect(remainingDue(45000, 50000)).toBe(0);
  });
});

describe("tender — cash", () => {
  it("computes change from the cash handed over", () => {
    expect(computeChange(50000, 45000)).toBe(5000);
    expect(computeChange(45000, 45000)).toBe(0);
    expect(computeChange(40000, 45000)).toBe(0);
  });

  it("accepts exact and over tender", () => {
    expect(validateTender({ method: "cash", amountMinor: 45000, dueMinor: 45000 })).toEqual({
      ok: true,
      amountMinor: 45000,
      tenderedMinor: 45000,
      changeMinor: 0,
    });

    expect(
      validateTender({ method: "cash", amountMinor: 45000, tenderedMinor: 50000, dueMinor: 45000 }),
    ).toEqual({ ok: true, amountMinor: 45000, tenderedMinor: 50000, changeMinor: 5000 });
  });

  it("rejects short cash", () => {
    const result = validateTender({
      method: "cash",
      amountMinor: 45000,
      tenderedMinor: 40000,
      dueMinor: 45000,
    });

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toBe("tendered_below_amount");
  });
});

describe("tender — non-cash", () => {
  it("rejects change on card, COD and wallet", () => {
    for (const method of ["card", "cod", "wallet_transfer"] as const) {
      const result = validateTender({
        method,
        amountMinor: 45000,
        tenderedMinor: 50000,
        dueMinor: 45000,
      });
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.error).toBe("change_not_allowed");
    }
  });

  it("accepts an exact non-cash amount", () => {
    expect(validateTender({ method: "card", amountMinor: 45000, dueMinor: 45000 })).toEqual({
      ok: true,
      amountMinor: 45000,
      tenderedMinor: null,
      changeMinor: 0,
    });
  });
});

describe("tender — validation edges", () => {
  it("rejects zero, negative and fractional amounts", () => {
    for (const amount of [0, -100, 12.5]) {
      const result = validateTender({ method: "cash", amountMinor: amount, dueMinor: 45000 });
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.error).toBe("amount_not_positive");
    }
  });

  it("rejects overpayment against the due amount", () => {
    const result = validateTender({ method: "cash", amountMinor: 50000, dueMinor: 45000 });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toBe("amount_exceeds_due");
  });

  it("blocks payment on a settled order", () => {
    const result = validateTender({ method: "cash", amountMinor: 1000, dueMinor: 0 });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toBe("already_paid");
  });

  it("has a human message for every error", () => {
    for (const message of Object.values(TENDER_ERRORS)) {
      expect(message.length).toBeGreaterThan(5);
    }
  });
});

describe("tender — cash shortcuts", () => {
  it("suggests notes above the due amount", () => {
    const amounts = cashQuickAmounts(45000);
    expect(amounts[0]).toBe(45000);
    expect(amounts.every((value) => value >= 45000)).toBe(true);
    expect(amounts.every((value) => value % 100 === 0)).toBe(true);
  });

  it("never suggests more than four options", () => {
    expect(cashQuickAmounts(999)).toHaveLength(4);
    expect(cashQuickAmounts(123457)).toHaveLength(4);
  });
});

describe("tender — summaries and variance", () => {
  it("groups split payments by method", () => {
    const summary = summariseTender([
      { method: "cash", amountMinor: 20000 },
      { method: "card", amountMinor: 25000 },
      { method: "cash", amountMinor: 5000 },
    ]);

    expect(summary).toEqual([
      { method: "card", amountMinor: 25000 },
      { method: "cash", amountMinor: 25000 },
    ]);
  });

  it("computes shift variance in both directions", () => {
    expect(shiftVariance(545000, 545000)).toBe(0);
    expect(shiftVariance(545000, 544000)).toBe(-1000);
    expect(shiftVariance(545000, 546000)).toBe(1000);
  });

  it("labels the variance for the cashier", () => {
    expect(varianceLabel(0)).toBe("Balanced");
    expect(varianceLabel(-1000)).toBe("Short by 10");
    expect(varianceLabel(2500)).toBe("Over by 25");
  });
});
