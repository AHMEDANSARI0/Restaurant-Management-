import { describe, expect, it } from "vitest";
import {
  bandFor,
  costItem,
  costItems,
  costWithPriceChange,
  plateCostMinor,
  summarizeCosting,
  type CostingInput,
} from "@/lib/inventory/costing";
import {
  WASTAGE_REASONS,
  isWastageReason,
  summarizeWastage,
  validateWastage,
  wastageReasonLabel,
  wastageTrendBps,
  type WastageEntry,
} from "@/lib/inventory/wastage";
import {
  costingTable,
  isStockReportKind,
  moneyNumber,
  qtyNumber,
  stockCsvFileName,
  stockTable,
  tableToCsv,
  wastageTable,
} from "@/lib/inventory/stock-reports";

/**
 * Phase 60 — recipe costing, wastage aur stock CSV.
 *
 * Teen wade jo yahan tore jaate hain:
 *   1. Recipe na ho to cost/margin ka **jhoota** number nahi — "unknown".
 *   2. Wastage ki wajah lazmi; "other" par note lazmi.
 *   3. CSV mein paisa major units mein (Rs), milli/micro numbers nahi.
 */

function item(overrides: Partial<CostingInput> = {}): CostingInput {
  return {
    menuItemId: "m1",
    itemName: "Chicken Karahi",
    categoryName: "Karahi",
    priceMinor: 120000,
    costMinor: 36000,
    hasRecipe: true,
    ...overrides,
  };
}

describe("costItem", () => {
  it("30% food cost = good band, margin sahi", () => {
    const row = costItem(item());
    expect(row.foodCostBps).toBe(3000);
    expect(row.marginMinor).toBe(84000);
    expect(row.marginBps).toBe(7000);
    expect(row.band).toBe("good");
  });

  it("target (30%) par qeemat nikalta hai", () => {
    // cost 36000, target 30% → Rs 1200 = 120000 (yahi mojooda qeemat hai)
    expect(costItem(item()).priceForTargetMinor).toBe(120000);
    expect(costItem(item()).suggestedIncreaseBps).toBe(0);
  });

  it("food cost zyada ho to barhane ka mashwara deta hai", () => {
    // price 100000, cost 50000 → 50% (bad); target 30% → price 166666
    const row = costItem(item({ priceMinor: 100000, costMinor: 50000 }));
    expect(row.band).toBe("bad");
    expect(row.priceForTargetMinor).toBe(166667);
    expect(row.suggestedIncreaseBps).toBeGreaterThan(6000);
  });

  it("recipe na ho to band unknown aur food cost 0 (jhoota 100% nahi)", () => {
    const row = costItem(item({ hasRecipe: false, costMinor: 0 }));
    expect(row.band).toBe("unknown");
    expect(row.foodCostBps).toBe(0);
    expect(row.priceForTargetMinor).toBe(0);
  });

  it("qeemat se zyada cost (loss) par negative margin", () => {
    const row = costItem(item({ priceMinor: 50000, costMinor: 80000 }));
    expect(row.marginMinor).toBe(-30000);
    expect(row.marginBps).toBeLessThan(0);
    expect(row.band).toBe("bad");
  });

  it("qeemat 0 par divide-by-zero nahi", () => {
    const row = costItem(item({ priceMinor: 0, costMinor: 1000 }));
    expect(row.foodCostBps).toBe(0);
    expect(row.marginBps).toBe(0);
    expect(Number.isFinite(row.marginBps)).toBe(true);
  });
});

describe("bandFor", () => {
  it("30/45 ke kinare theek hain", () => {
    expect(bandFor(3000)).toBe("good");
    expect(bandFor(3001)).toBe("watch");
    expect(bandFor(4500)).toBe("watch");
    expect(bandFor(4501)).toBe("bad");
  });
});

describe("costItems + summarizeCosting", () => {
  it("sab se kharab item pehle aata hai, recipe na wala aakhir mein", () => {
    const rows = costItems([
      item({ menuItemId: "good", costMinor: 30000 }),
      item({ menuItemId: "no-recipe", hasRecipe: false, costMinor: 0 }),
      item({ menuItemId: "bad", costMinor: 70000 }),
    ]);
    expect(rows.map((row) => row.menuItemId)).toEqual(["bad", "good", "no-recipe"]);
  });

  it("average sirf recipe wale items ka", () => {
    const summary = summarizeCosting(
      costItems([
        item({ menuItemId: "a", costMinor: 30000 }), // 25%
        item({ menuItemId: "b", costMinor: 60000 }), // 50%
        item({ menuItemId: "c", hasRecipe: false, costMinor: 0 }),
      ]),
    );
    expect(summary.itemsWithRecipe).toBe(2);
    expect(summary.itemsWithoutRecipe).toBe(1);
    expect(summary.averageFoodCostBps).toBe(3750);
    expect(summary.bad).toBe(1);
  });
});

describe("plateCostMinor / costWithPriceChange", () => {
  const lines = [
    { ingredientId: "chicken", quantityMilli: 250000, costPer1000Minor: 70000 }, // 250 g × Rs 70/100g? => Rs 175
    { ingredientId: "oil", quantityMilli: 50000, costPer1000Minor: 40000 }, // 50 g × Rs 40/kg = Rs 2
  ];

  it("plate ka cost lines ka jama hai", () => {
    // 250000 * 70000 / 1e6 = 17500 ; 50000 * 40000 / 1e6 = 2000 → 19500
    expect(plateCostMinor(lines)).toBe(19500);
  });

  it("kisi ingredient ki qeemat badalne se what-if", () => {
    // chicken Rs 70/kg → Rs 80/kg: 250 g = Rs 200 (20000) → total 22000
    expect(costWithPriceChange(lines, "chicken", 80000)).toBe(22000);
  });
});

describe("wastage validation", () => {
  it("theek entry pass hoti hai (1.5 kg = 1,500,000 milli)", () => {
    const result = validateWastage({ quantity: "1.5", unit: "g", reasonCode: "spoiled" });
    expect(result).toEqual({ ok: true, quantityMilli: 1_500_000, reasonCode: "spoiled" });
  });

  it("piece par ginti (3 pcs = 3000 milli)", () => {
    const result = validateWastage({ quantity: "3", unit: "piece", reasonCode: "dropped" });
    expect(result).toEqual({ ok: true, quantityMilli: 3000, reasonCode: "dropped" });
  });

  it("0 ya negative band", () => {
    expect(validateWastage({ quantity: "0", unit: "g", reasonCode: "spoiled" }).ok).toBe(false);
    expect(validateWastage({ quantity: "-2", unit: "g", reasonCode: "spoiled" }).ok).toBe(false);
  });

  it("ghalat number band", () => {
    expect(validateWastage({ quantity: "abc", unit: "g", reasonCode: "spoiled" }).ok).toBe(false);
    expect(validateWastage({ quantity: "1.2345", unit: "g", reasonCode: "spoiled" }).ok).toBe(false);
  });

  it("wajah lazmi hai (khali/ghalat band)", () => {
    expect(validateWastage({ quantity: "1", unit: "g", reasonCode: "" }).ok).toBe(false);
    expect(validateWastage({ quantity: "1", unit: "g", reasonCode: "chorri" }).ok).toBe(false);
  });

  it("'other' par note lazmi", () => {
    expect(validateWastage({ quantity: "1", unit: "g", reasonCode: "other" }).ok).toBe(false);
    expect(validateWastage({ quantity: "1", unit: "g", reasonCode: "other", note: "kutty ne khaya" }).ok).toBe(true);
  });

  it("bohat bara number band (typo se ledger na bigre)", () => {
    expect(validateWastage({ quantity: "9999999", unit: "g", reasonCode: "spoiled" }).ok).toBe(false);
  });

  it("har wajah ka label mojood hai (i18n ke liye)", () => {
    for (const reason of WASTAGE_REASONS) {
      expect(isWastageReason(reason.code)).toBe(true);
      expect(wastageReasonLabel(reason.code).length).toBeGreaterThan(3);
      expect(reason.labelUr.length).toBeGreaterThan(1);
    }
  });
});

describe("summarizeWastage", () => {
  const entries: WastageEntry[] = [
    {
      ingredientId: "chicken",
      ingredientName: "Chicken",
      unit: "g",
      quantityMilli: 300000,
      valueMinor: 21000,
      reasonCode: "spoiled",
      createdAt: "2026-12-01T10:00:00.000Z",
    },
    {
      ingredientId: "chicken",
      ingredientName: "Chicken",
      unit: "g",
      quantityMilli: 100000,
      valueMinor: 7000,
      reasonCode: "spoiled",
      createdAt: "2026-12-02T10:00:00.000Z",
    },
    {
      ingredientId: "milk",
      ingredientName: "Milk",
      unit: "ml",
      quantityMilli: 500000,
      valueMinor: 15000,
      reasonCode: "expired",
      createdAt: "2026-12-02T11:00:00.000Z",
    },
  ];

  it("total aur wajah wise jama", () => {
    const totals = summarizeWastage(entries);
    expect(totals.entries).toBe(3);
    expect(totals.valueMinor).toBe(43000);
    expect(totals.byReason[0]).toMatchObject({ reasonCode: "spoiled", entries: 2, valueMinor: 28000 });
    expect(totals.byReason[1]).toMatchObject({ reasonCode: "expired", valueMinor: 15000 });
  });

  it("ingredient wise jama, sab se mehnga pehle", () => {
    const totals = summarizeWastage(entries);
    expect(totals.byIngredient[0]).toMatchObject({ name: "Chicken", valueMinor: 28000, quantityMilli: 400000 });
    expect(totals.byIngredient[1]).toMatchObject({ name: "Milk" });
  });

  it("khali list par 0 (crash nahi)", () => {
    const totals = summarizeWastage([]);
    expect(totals).toMatchObject({ entries: 0, valueMinor: 0, quantityMilli: 0 });
    expect(totals.byReason).toEqual([]);
  });
});

describe("wastageTrendBps", () => {
  it("barhne par positive, ghatne par negative", () => {
    expect(wastageTrendBps(12000, 10000)).toBe(2000);
    expect(wastageTrendBps(8000, 10000)).toBe(-2000);
  });

  it("pehle 0 tha to null (infinity nahi dikhate)", () => {
    expect(wastageTrendBps(5000, 0)).toBeNull();
    expect(wastageTrendBps(0, 0)).toBe(0);
  });
});

describe("stock reports CSV", () => {
  it("qty/money numbers banate hain (text nahi)", () => {
    expect(qtyNumber(1_500_000)).toBe(1500);
    expect(qtyNumber(1_500)).toBe(1.5);
    expect(moneyNumber(123456)).toBe(1234.56);
  });

  it("stock table ka header aur ek row", () => {
    const table = stockTable([
      {
        name: "Chicken, boneless",
        unit: "g",
        stockMilli: 2_500_000,
        reorderLevelMilli: 1_000_000,
        costPer1000Minor: 70000,
        stockValueMinor: 175000,
        isLow: false,
      },
    ]);
    expect(table.header[0]).toBe("Ingredient");
    expect(table.rows[0]).toEqual(["Chicken, boneless", "g", 2500, 1000, 700, 1750, "no"]);

    const csv = tableToCsv(table);
    // comma wala naam quoted hota hai
    expect(csv.split("\n")[1]).toBe('"Chicken, boneless",g,2500,1000,700,1750,no');
    expect(csv.endsWith("\n")).toBe(true);
  });

  it("wastage table mein wajah ka label aur din", () => {
    const table = wastageTable([
      {
        ingredientName: "Milk",
        unit: "ml",
        day: "2026-12-02",
        reasonCode: "expired",
        reasonLabel: "Expiry guzar gayi",
        wastageMilli: 500000,
        wastageValueMinor: 15000,
        entries: 1,
      },
    ]);
    expect(table.rows[0][0]).toBe("2026-12-02");
    expect(table.rows[0][3]).toBe("Expiry guzar gayi");
    expect(table.rows[0][6]).toBe(1);
  });

  it("costing table food cost ko percent mein deta hai", () => {
    const table = costingTable([
      {
        itemName: "Karahi",
        categoryName: "Karahi",
        priceMinor: 120000,
        costMinor: 36000,
        marginMinor: 84000,
        foodCostBps: 3000,
        band: "good",
        hasRecipe: true,
      },
    ]);
    expect(table.rows[0][5]).toBe(30);
    expect(table.rows[0][7]).toBe("yes");
  });

  it("report kind ka check aur file naam", () => {
    expect(isStockReportKind("wastage")).toBe(true);
    expect(isStockReportKind("balance-sheet")).toBe(false);
    expect(stockCsvFileName("wastage", "2026-12-01")).toBe("stock-wastage-2026-12-01.csv");
  });
});
