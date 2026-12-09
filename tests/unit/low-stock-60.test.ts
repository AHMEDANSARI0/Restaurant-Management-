import { describe, expect, it } from "vitest";
import {
  buildLowStockList,
  dailyUsageFrom,
  evaluateLowStock,
  lowStockLine,
  summarizeLowStock,
  type LowStockInput,
} from "@/lib/inventory/low-stock";

/**
 * Phase 60 — low stock ka darja aur "kitne din chalega".
 *
 * Kyun ahem: pehle sirf `is_low` boolean tha — 1 kg bacha ho ya ek dana, dono ek
 * jaisa "low" dikhte the. Ab out/critical/low + days of cover hai.
 */

function row(overrides: Partial<LowStockInput> = {}): LowStockInput {
  return {
    ingredientId: "ing-1",
    name: "Chicken",
    unit: "g",
    stockMilli: 1_000_000,
    reorderLevelMilli: 2_000_000,
    costPer1000Minor: 70000,
    ...overrides,
  };
}

describe("evaluateLowStock", () => {
  it("stock theek ho to null (alert nahi)", () => {
    expect(evaluateLowStock(row({ stockMilli: 5_000_000 }))).toBeNull();
  });

  it("reorder level se kam = low", () => {
    const result = evaluateLowStock(row({ stockMilli: 1_800_000, reorderLevelMilli: 2_000_000 }));
    expect(result?.severity).toBe("low");
  });

  it("reorder ke aadhe se kam = critical", () => {
    const result = evaluateLowStock(row({ stockMilli: 500_000, reorderLevelMilli: 2_000_000 }));
    expect(result?.severity).toBe("critical");
  });

  it("stock 0 = out (sab se pehla alert)", () => {
    const result = evaluateLowStock(row({ stockMilli: 0 }));
    expect(result?.severity).toBe("out");
    expect(result?.rank).toBe(0);
  });

  it("reorder level 0 (track nahi hota) par alert nahi", () => {
    expect(evaluateLowStock(row({ stockMilli: 0, reorderLevelMilli: 0 }))).toBeNull();
  });

  it("usage se din nikalta hai", () => {
    const result = evaluateLowStock(
      row({ stockMilli: 1_500_000, reorderLevelMilli: 4_000_000, dailyUsageMilli: 500_000 }),
    );
    expect(result?.daysOfCover).toBe(3);
  });

  it("usage na ho to din null (jhoota '0 din' nahi)", () => {
    const result = evaluateLowStock(row({ stockMilli: 1_000_000 }));
    expect(result?.daysOfCover).toBeNull();
  });

  it("kharidne ki miqdaar: reorder tak + 3 din ka buffer, value bhi", () => {
    const result = evaluateLowStock(
      row({ stockMilli: 1_000_000, reorderLevelMilli: 2_000_000, dailyUsageMilli: 1_000_000, costPer1000Minor: 100000 }),
    );
    // target = max(2 kg, 3 din = 3 kg) = 3 kg; bacha 1 kg → 2 kg kharidna hai
    expect(result?.suggestedQtyMilli).toBe(2_000_000);
    // 2 kg × Rs 1,000/kg = Rs 2,000 = 200000 minor
    expect(result?.suggestedValueMinor).toBe(200_000);
  });

  it("stock negative (adjustment ke baad) par bhi alert saaf hai", () => {
    const result = evaluateLowStock(row({ stockMilli: -500_000 }));
    expect(result?.severity).toBe("out");
    expect(result?.suggestedQtyMilli).toBeGreaterThan(0);
  });
});

describe("buildLowStockList", () => {
  it("out pehle, phir critical, phir low", () => {
    const list = buildLowStockList([
      row({ ingredientId: "low", stockMilli: 1_900_000 }),
      row({ ingredientId: "out", stockMilli: 0 }),
      row({ ingredientId: "critical", stockMilli: 200_000 }),
      row({ ingredientId: "ok", stockMilli: 9_000_000 }),
    ]);
    expect(list.map((entry) => entry.ingredientId)).toEqual(["out", "critical", "low"]);
  });

  it("same darje mein jis ka din kam woh pehle", () => {
    const list = buildLowStockList([
      row({ ingredientId: "10-din", stockMilli: 1_000_000, dailyUsageMilli: 100_000 }),
      row({ ingredientId: "2-din", stockMilli: 1_000_000, dailyUsageMilli: 500_000 }),
    ]);
    expect(list.map((entry) => entry.ingredientId)).toEqual(["2-din", "10-din"]);
  });
});

describe("lowStockLine", () => {
  it("gram/kg saaf likhta hai", () => {
    const result = evaluateLowStock(row({ stockMilli: 1_500_000, dailyUsageMilli: 500_000, name: "Chicken" }));
    expect(lowStockLine(result!)).toBe("Chicken: 1.5 kg bacha (3 din ka)");
  });

  it("usage na ho to sirf quantity", () => {
    const result = evaluateLowStock(row({ stockMilli: 250_000, name: "Chicken" }));
    expect(lowStockLine(result!)).toBe("Chicken: 250 g bacha");
  });

  it("ml/L bhi theek", () => {
    const result = evaluateLowStock(row({ stockMilli: 2_000_000, unit: "ml", name: "Milk" }));
    expect(lowStockLine(result!)).toContain("2 L");
  });

  it("piece par pcs", () => {
    const result = evaluateLowStock(row({ stockMilli: 3_000, unit: "piece", name: "Eggs" }));
    expect(lowStockLine(result!)).toContain("3 pcs");
  });
});

describe("summarizeLowStock", () => {
  it("ginti aur kharidne ka total", () => {
    const list = buildLowStockList([
      row({ ingredientId: "a", stockMilli: 0, costPer1000Minor: 100000 }),
      row({ ingredientId: "b", stockMilli: 200_000, reorderLevelMilli: 2_000_000 }),
      row({ ingredientId: "c", stockMilli: 1_800_000, reorderLevelMilli: 2_000_000 }),
    ]);
    const summary = summarizeLowStock(list);
    expect(summary.out).toBe(1);
    expect(summary.critical).toBe(1);
    expect(summary.low).toBe(1);
    expect(summary.total).toBe(3);
    expect(summary.purchaseValueMinor).toBeGreaterThan(0);
  });
});

describe("dailyUsageFrom", () => {
  const now = "2026-12-01T12:00:00.000Z";

  it("sirf consumption ko usage ginta hai (wastage/purchase nahi)", () => {
    const usage = dailyUsageFrom(
      [
        { ingredientId: "a", kind: "consumption", quantityDeltaMilli: -1_400_000, createdAt: "2026-11-25T10:00:00.000Z" },
        { ingredientId: "a", kind: "wastage", quantityDeltaMilli: -500_000, createdAt: "2026-11-26T10:00:00.000Z" },
        { ingredientId: "a", kind: "purchase", quantityDeltaMilli: 5_000_000, createdAt: "2026-11-27T10:00:00.000Z" },
      ],
      { now, days: 14 },
    );
    // 1.4 kg / 14 din = 100 g/din
    expect(usage.get("a")).toBe(100_000);
  });

  it("reversal usage kam karta hai (void hua to khapat nahi)", () => {
    const usage = dailyUsageFrom(
      [
        { ingredientId: "a", kind: "consumption", quantityDeltaMilli: -1_400_000, createdAt: "2026-11-25T10:00:00.000Z" },
        { ingredientId: "a", kind: "reversal", quantityDeltaMilli: 700_000, createdAt: "2026-11-25T11:00:00.000Z" },
      ],
      { now, days: 14 },
    );
    expect(usage.get("a")).toBe(50_000);
  });

  it("window ke bahar wali movement nahi ginti", () => {
    const usage = dailyUsageFrom(
      [{ ingredientId: "a", kind: "consumption", quantityDeltaMilli: -9_000_000, createdAt: "2026-01-01T10:00:00.000Z" }],
      { now, days: 14 },
    );
    expect(usage.has("a")).toBe(false);
  });
});
