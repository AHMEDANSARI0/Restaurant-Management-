import { describe, it, expect } from "vitest";
import {
  buildOwnerMessage,
  formatPhone,
  formatPoints,
  pointsForSpend,
  pointsToMoneyMinor,
  relDays,
  segmentLabel,
  segmentTone,
  tierLabel,
  voucherStatusLabel,
  type DailySummary,
} from "../../apps/web/lib/crm/format";
import { translate, type Translate } from "../../apps/web/lib/i18n";

const en: Translate = (source, vars) => translate("en", source, vars);
const ur: Translate = (source, vars) => translate("ur", source, vars);

const summary: DailySummary = {
  date: "2026-12-01",
  orders: 12,
  voidedOrders: 1,
  voidedValueMinor: 45000,
  salesMinor: 1250000,
  discountMinor: 25000,
  averageTicketMinor: 104166,
  paidMinor: 1205000,
  byMethod: { cash: 900000, card: 305000 },
  qrOrders: 7,
  posOrders: 5,
  topItems: [
    { name: "Chicken Biryani", qtyMilli: 8000, amountMinor: 360000 },
    { name: "Raita", qtyMilli: 4000, amountMinor: 20000 },
  ],
  newCustomers: 3,
  pointsEarned: 125,
  pointsRedeemed: 100,
  lowStockItems: 2,
};

describe("crm — phone formatting", () => {
  it("formats local mobile numbers", () => {
    expect(formatPhone("03001234567")).toBe("0300 123 4567");
  });

  it("keeps other lengths readable", () => {
    expect(formatPhone("+923001234567")).toBe("0300 123 4567");
    expect(formatPhone("123")).toBe("123");
  });
});

describe("crm — segments and tiers", () => {
  it("labels segments in English", () => {
    expect(segmentLabel("new", en)).toBe("New");
    expect(segmentLabel("repeat", en)).toBe("Repeat");
    expect(segmentLabel("lapsed", en)).toBe("Lapsed");
    expect(segmentLabel("high_value", en)).toBe("High value");
    expect(segmentLabel("weird", en)).toBe("weird");
  });

  it("labels segments in Urdu", () => {
    expect(segmentLabel("new", ur)).toBe("نیا");
    expect(segmentLabel("lapsed", ur)).toBe("غیر فعال");
  });

  it("gives each segment a badge tone", () => {
    expect(segmentTone("high_value")).toBe("default");
    expect(segmentTone("lapsed")).toBe("destructive");
    expect(segmentTone("new")).toBe("outline");
  });

  it("labels tiers", () => {
    expect(tierLabel("gold", en)).toBe("Gold");
    expect(tierLabel("silver", en)).toBe("Silver");
    expect(tierLabel("bronze", en)).toBe("Bronze");
    expect(tierLabel("other", en)).toBe("Bronze");
  });

  it("labels voucher status", () => {
    expect(voucherStatusLabel("active", en)).toBe("Active");
    expect(voucherStatusLabel("redeemed", en)).toBe("Used");
    expect(voucherStatusLabel("expired", en)).toBe("Expired");
  });
});

describe("crm — points maths", () => {
  it("earns 1 point per full Rs 100", () => {
    expect(pointsForSpend(45000, 1)).toBe(4);
    expect(pointsForSpend(9999, 1)).toBe(0);
    expect(pointsForSpend(250000, 1)).toBe(25);
  });

  it("respects a higher earn rate", () => {
    expect(pointsForSpend(250000, 2)).toBe(50);
    expect(pointsForSpend(250000, 0)).toBe(0);
    expect(pointsForSpend(0, 1)).toBe(0);
  });

  it("converts points to money", () => {
    expect(pointsToMoneyMinor(100, 100)).toBe(10000);
    expect(pointsToMoneyMinor(0, 100)).toBe(0);
    expect(pointsToMoneyMinor(-5, 100)).toBe(0);
  });

  it("formats points with grouping", () => {
    expect(formatPoints(1250)).toBe("1,250 pts");
  });

  it("describes recency", () => {
    expect(relDays(null, en)).toBe("never");
    expect(relDays(0, en)).toBe("today");
    expect(relDays(1, en)).toBe("yesterday");
    expect(relDays(9, en)).toBe("9 days ago");
    expect(relDays(9, ur)).toBe("9 دن پہلے");
  });
});

describe("crm — owner message", () => {
  it("builds a copy-paste WhatsApp summary", () => {
    const message = buildOwnerMessage(summary, "Karachi Branch", en);
    expect(message).toContain("*Karachi Branch — 2026-12-01*");
    expect(message).toContain("Sales: Rs 12,500");
    expect(message).toContain("Voids: 1");
    expect(message).toContain("Top items: Chicken Biryani, Raita");
    expect(message).toContain("QR orders: 7 · Counter: 5");
    expect(message).toContain("Low stock items: 2");
  });

  it("skips lines that are zero", () => {
    const quiet = buildOwnerMessage(
      { ...summary, voidedOrders: 0, voidedValueMinor: 0, discountMinor: 0, newCustomers: 0, pointsEarned: 0, pointsRedeemed: 0, lowStockItems: 0, topItems: [], byMethod: {} },
      "Branch",
      en,
    );
    expect(quiet).not.toContain("Voids");
    expect(quiet).not.toContain("Discounts");
    expect(quiet).not.toContain("Top items");
    expect(quiet).not.toContain("New customers");
    expect(quiet).toContain("Sales:");
  });
});
