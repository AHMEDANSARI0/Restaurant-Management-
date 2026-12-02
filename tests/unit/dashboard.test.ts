import { describe, expect, it } from "vitest";
import {
  averageBill,
  buildAttentionItems,
  compactMoney,
  compactNumber,
  computeDelta,
  dayLabel,
  foodCostShareBps,
  topItems,
} from "../../apps/web/lib/dashboard/format";

const tr = (source: string, vars?: Record<string, string | number>) =>
  vars ? source.replace(/\{(\w+)\}/g, (_, key: string) => String(vars[key] ?? "")) : source;

const money = (minor: number) => `${Math.round(minor / 100)}`;

describe("computeDelta", () => {
  it("counts up as good for sales", () => {
    const delta = computeDelta(12000, 10000);
    expect(delta.pct).toBe(20);
    expect(delta.direction).toBe(1);
    expect(delta.tone).toBe("good");
  });

  it("counts down as bad for sales", () => {
    const delta = computeDelta(8000, 10000);
    expect(delta.pct).toBe(20);
    expect(delta.direction).toBe(-1);
    expect(delta.tone).toBe("bad");
  });

  it("flips the meaning when lower is better (e.g. wastage)", () => {
    const delta = computeDelta(80, 100, { lowerIsBetter: true });
    expect(delta.direction).toBe(-1);
    expect(delta.tone).toBe("good");
  });

  it("handles yesterday being zero", () => {
    const delta = computeDelta(5000, 0);
    expect(delta.pct).toBe(100);
    expect(delta.tone).toBe("good");

    const empty = computeDelta(0, 0);
    expect(empty.tone).toBe("none");
    expect(empty.pct).toBe(0);
  });

  it("is flat when the numbers match", () => {
    expect(computeDelta(1000, 1000).tone).toBe("flat");
  });

  it("never throws on garbage", () => {
    expect(computeDelta(Number.NaN, Number.NaN).tone).toBe("none");
  });
});

describe("averageBill / foodCostShareBps", () => {
  it("divides sales by orders", () => {
    expect(averageBill(45000, 3)).toBe(15000);
  });

  it("returns 0 without orders", () => {
    expect(averageBill(45000, 0)).toBe(0);
    expect(averageBill(0, 0)).toBe(0);
  });

  it("computes food cost percentage in bps", () => {
    expect(foodCostShareBps(30000, 100000)).toBe(3000);
    expect(foodCostShareBps(0, 0)).toBe(0);
  });
});

describe("compact formatting", () => {
  it("rounds money to whole rupees without decimals", () => {
    expect(compactMoney(1234567)).toBe("12,346");
    expect(compactMoney(100)).toBe("1");
    expect(compactNumber(1234)).toBe("1,234");
  });

  it("respects the currency exponent", () => {
    expect(compactMoney(5000, 0)).toBe("5,000");
  });
});

describe("topItems", () => {
  it("groups the same item and sorts by money", () => {
    const items = topItems([
      { name: "Biryani", quantityMilli: 1000, totalMinor: 50000 },
      { name: "Biryani", quantityMilli: 2000, totalMinor: 100000 },
      { name: "Cola", quantityMilli: 1000, totalMinor: 20000 },
      { name: "Kheer", quantityMilli: 500, totalMinor: 15000 },
    ]);

    expect(items).toHaveLength(3);
    expect(items[0]).toEqual({ name: "Biryani", quantity: 3, totalMinor: 150000 });
    expect(items[1].name).toBe("Cola");
    expect(items[2].name).toBe("Kheer");
  });

  it("limits and never returns more than asked", () => {
    const items = topItems(
      [
        { name: "A", quantityMilli: 1000, totalMinor: 100 },
        { name: "B", quantityMilli: 1000, totalMinor: 200 },
      ],
      1,
    );
    expect(items).toHaveLength(1);
    expect(items[0].name).toBe("B");
  });

  it("handles empty input", () => {
    expect(topItems([])).toEqual([]);
  });
});

describe("buildAttentionItems", () => {
  const base = {
    lowStockCount: 0,
    yesterdayClosed: true,
    refundsTodayCount: 0,
    refundsTodayMinor: 0,
    formatMoney: money,
    tr,
  };

  it("is empty when everything is fine", () => {
    expect(buildAttentionItems(base)).toEqual([]);
  });

  it("flags low stock with item names", () => {
    const items = buildAttentionItems({ ...base, lowStockCount: 3, lowStockNames: ["Chicken", "Rice", "Oil"] });
    expect(items).toHaveLength(1);
    expect(items[0].key).toBe("low-stock");
    expect(items[0].tone).toBe("warn");
    expect(items[0].text).toContain("3");
    // sirf do naam (screen par jagah kam hai)
    expect(items[0].text).toContain("Chicken, Rice");
    expect(items[0].text).not.toContain("Oil");
  });

  it("reminds about yesterday's day close", () => {
    const items = buildAttentionItems({ ...base, yesterdayClosed: false });
    expect(items[0].key).toBe("day-close");
  });

  it("mentions today's refunds with the amount", () => {
    const items = buildAttentionItems({ ...base, refundsTodayCount: 2, refundsTodayMinor: 90000 });
    expect(items[0].text).toContain("2");
    expect(items[0].text).toContain("900");
    expect(items[0].href).toBe("/admin/refunds");
  });

  it("flags a cash difference", () => {
    const items = buildAttentionItems({ ...base, cashVarianceMinor: -50000 });
    expect(items[0].key).toBe("cash-variance");
  });

  it("keeps several alerts in a sensible order", () => {
    const items = buildAttentionItems({
      ...base,
      lowStockCount: 1,
      lowStockNames: ["Chicken"],
      yesterdayClosed: false,
      refundsTodayCount: 1,
      refundsTodayMinor: 10000,
      draftCampaigns: 2,
    });

    expect(items.map((item) => item.key)).toEqual([
      "low-stock",
      "day-close",
      "refunds",
      "campaigns",
    ]);
  });

  it("works without tr/money overrides", () => {
    const items = buildAttentionItems({
      lowStockCount: 1,
      yesterdayClosed: true,
      refundsTodayCount: 0,
      refundsTodayMinor: 0,
    });
    expect(items[0].text).toContain("1");
  });
});

describe("dayLabel", () => {
  it("labels today and yesterday", () => {
    expect(dayLabel(0, tr)).toBe("Aaj");
    expect(dayLabel(-1, tr)).toBe("Kal");
  });
});
