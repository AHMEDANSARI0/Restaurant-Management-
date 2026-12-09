import { describe, expect, it } from "vitest";
import {
  bestDeal,
  clockToMinutes,
  dealSetCount,
  evaluateDeal,
  isInWindow,
  localClock,
  minutesToClock,
  type CartLine,
  type Deal,
} from "@/lib/deals/pricing";

/**
 * Phase 58 — deals ka hisaab.
 *
 * Sab se ahem baat: discount **server** par banta hai aur ek waqt mein ek hi deal
 * lagti hai. Ye tests wohi do niyam tor kar dekhte hain.
 */

const combo: Deal = {
  id: "d-combo",
  name: "Chai + samosa",
  kind: "combo",
  priceMinor: 15_000,
  percentBps: null,
  weekday: null,
  startsMinute: null,
  endsMinute: null,
  isActive: true,
  items: [
    { itemId: "chai", qty: 1 },
    { itemId: "samosa", qty: 2 },
  ],
};

const happyHour: Deal = {
  id: "d-hh",
  name: "Shaam 20%",
  kind: "happy_hour",
  priceMinor: null,
  percentBps: 2000,
  weekday: 5, // Friday
  startsMinute: 17 * 60,
  endsMinute: 19 * 60,
  isActive: true,
  items: [],
};

const lines: CartLine[] = [
  { itemId: "chai", qty: 1, unitPriceMinor: 6_000 },
  { itemId: "samosa", qty: 2, unitPriceMinor: 5_000 },
];

const fridayEvening = new Date("2026-12-04T13:30:00.000Z"); // 18:30 PKT
const karachi = "Asia/Karachi";

describe("deal windows", () => {
  it("local clock tenant ke timezone se aata hai", () => {
    const clock = localClock(fridayEvening, karachi);
    expect(clock.weekday).toBe(5);
    expect(clock.minute).toBe(18 * 60 + 30);
  });

  it("window ke andar/baahar", () => {
    const clock = { weekday: 5, minute: 18 * 60 };
    expect(isInWindow(happyHour, clock)).toBe(true);
    expect(isInWindow(happyHour, { weekday: 5, minute: 19 * 60 })).toBe(false);
    expect(isInWindow(happyHour, { weekday: 6, minute: 18 * 60 })).toBe(false);
  });

  it("raat bhar wali window (22:00–02:00) agle din tak chalti hai", () => {
    const lateDeal = { weekday: 5, startsMinute: 22 * 60, endsMinute: 2 * 60 };
    expect(isInWindow(lateDeal, { weekday: 5, minute: 23 * 60 })).toBe(true);
    expect(isInWindow(lateDeal, { weekday: 6, minute: 60 })).toBe(true);
    expect(isInWindow(lateDeal, { weekday: 6, minute: 3 * 60 })).toBe(false);
  });

  it("khali window (start = end) kabhi nahi chalti", () => {
    expect(isInWindow({ weekday: 1, startsMinute: 600, endsMinute: 600 }, { weekday: 1, minute: 600 })).toBe(false);
  });
});

describe("combo", () => {
  it("sets gin kar bachat nikalta hai", () => {
    expect(dealSetCount(combo, lines)).toBe(1);

    const doubled: CartLine[] = [
      { itemId: "chai", qty: 2, unitPriceMinor: 6_000 },
      { itemId: "samosa", qty: 4, unitPriceMinor: 5_000 },
    ];
    expect(dealSetCount(combo, doubled)).toBe(2);
  });

  it("item kam ho to deal nahi lagti", () => {
    const result = evaluateDeal({
      deal: combo,
      lines: [{ itemId: "chai", qty: 1, unitPriceMinor: 6_000 }],
      now: fridayEvening,
      timeZone: karachi,
    });
    expect(result.discountMinor).toBe(0);
    expect(result.reason).toBe("items_missing");
  });

  it("bundle price se bachat: (6000 + 2×5000) − 15000 = 1000", () => {
    const result = evaluateDeal({ deal: combo, lines, now: fridayEvening, timeZone: karachi });
    expect(result.reason).toBe("applied");
    expect(result.discountMinor).toBe(1_000);
  });

  it("bundle price zyada ho to discount 0 (customer ko mehnga na bechein)", () => {
    const pricey: Deal = { ...combo, priceMinor: 99_000 };
    const result = evaluateDeal({ deal: pricey, lines, now: fridayEvening, timeZone: karachi });
    expect(result.discountMinor).toBe(0);
    expect(result.reason).toBe("nothing_to_discount");
  });
});

describe("happy hour", () => {
  it("waqt par 20% poorre cart par", () => {
    const result = evaluateDeal({ deal: happyHour, lines, now: fridayEvening, timeZone: karachi });
    expect(result.reason).toBe("applied");
    expect(result.discountMinor).toBe(Math.round(16_000 * 0.2));
  });

  it("item-scoped happy hour sirf un items par", () => {
    const scoped: Deal = { ...happyHour, items: [{ itemId: "chai", qty: 1 }] };
    const result = evaluateDeal({ deal: scoped, lines, now: fridayEvening, timeZone: karachi });
    expect(result.discountMinor).toBe(1_200); // 6000 ka 20%
  });

  it("waqt ke bahar deal nahi lagti", () => {
    const morning = new Date("2026-12-04T03:00:00.000Z"); // 08:00 PKT
    const result = evaluateDeal({ deal: happyHour, lines, now: morning, timeZone: karachi });
    expect(result.reason).toBe("not_in_window");
    expect(result.discountMinor).toBe(0);
  });
});

describe("ek waqt mein ek deal", () => {
  it("best deal sab se zyada bachat wali hai", () => {
    const better: Deal = { ...combo, id: "d-big", priceMinor: 10_000 };
    const best = bestDeal({ deals: [combo, better], lines, now: fridayEvening, timeZone: karachi });
    expect(best?.dealId).toBe("d-big");
  });

  it("jo line pehle se discounted hai us par deal nahi", () => {
    const discounted = lines.map((line) => ({ ...line, discounted: true }));
    const result = evaluateDeal({ deal: combo, lines: discounted, now: fridayEvening, timeZone: karachi });
    expect(result.reason).toBe("already_discounted");
    expect(bestDeal({ deals: [combo], lines: discounted, now: fridayEvening, timeZone: karachi })).toBeNull();
  });

  it("band deal kabhi nahi lagti", () => {
    const off: Deal = { ...combo, isActive: false };
    expect(evaluateDeal({ deal: off, lines, now: fridayEvening, timeZone: karachi }).reason).toBe("inactive");
  });
});

describe("clock helpers", () => {
  it("minutes aur HH:MM aage peeche", () => {
    expect(minutesToClock(17 * 60 + 5)).toBe("17:05");
    expect(clockToMinutes("17:05")).toBe(1025);
    expect(clockToMinutes("25:00")).toBeNull();
    expect(clockToMinutes("abc")).toBeNull();
  });
});
