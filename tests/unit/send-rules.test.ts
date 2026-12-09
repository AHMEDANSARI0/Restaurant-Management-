import { describe, expect, it } from "vitest";
import { DraftRuleError, type DraftLine } from "../../apps/web/lib/pos/draft-state";
import {
  assertEditable,
  clearOrderBlocked,
  clearOrderPlan,
  editPolicy,
  groupByRound,
  historyIsNumericSearch,
  isSent,
  nextRound,
  orderNumberFromQuery,
  parseHistoryFilters,
  planSendRound,
  roundLabel,
  sendableLines,
} from "../../apps/web/lib/pos/send-rules";

function line(overrides: Partial<DraftLine> = {}): DraftLine {
  return {
    id: "l1",
    itemId: "i1",
    name: "Karahi",
    unitPriceMinor: 120000,
    quantityMilli: 1000,
    modifiers: [],
    notes: null,
    course: 1,
    seat: null,
    lineDiscountMinor: 0,
    status: "active",
    sentRound: null,
    sentAt: null,
    ...overrides,
  };
}

describe("kitchen se pehle / baad ka farq", () => {
  it("bheji na gayi line editable hai", () => {
    expect(isSent(line())).toBe(false);
    expect(editPolicy(line())).toBe("editable");
  });

  it("bheji hui line sirf void ho sakti hai", () => {
    const sent = line({ sentRound: 1, sentAt: "2026-12-05T10:00:00.000Z" });
    expect(isSent(sent)).toBe(true);
    expect(editPolicy(sent)).toBe("void_only");
  });

  it("void shuda line locked hai", () => {
    expect(editPolicy(line({ status: "voided" }))).toBe("locked");
  });

  it("qty badalna bheji hui line par mana hai", () => {
    expect(() => assertEditable(line())).not.toThrow();
    expect(() => assertEditable(line({ sentRound: 2 }))).toThrow(/line_already_sent/);
    expect(() => assertEditable(line({ status: "voided" }))).toThrow(/line_locked/);
  });

  it("sendable sirf active + bheji na gayi lines", () => {
    const lines = [line({ id: "a" }), line({ id: "b", sentRound: 1 }), line({ id: "c", status: "voided" })];
    expect(sendableLines(lines).map((l) => l.id)).toEqual(["a"]);
  });
});

describe("rounds", () => {
  it("nextRound counter barhata hai", () => {
    expect(nextRound(0)).toBe(1);
    expect(nextRound(3)).toBe(4);
  });

  it("ghalath counter par error", () => {
    expect(() => nextRound(-1)).toThrow(DraftRuleError);
    expect(() => nextRound(1.5)).toThrow(DraftRuleError);
  });

  it("send plan round number aur timestamp deta hai", () => {
    const plan = planSendRound({ lines: [line({ id: "a" })], lineIds: ["a"], sentRounds: 1 });
    expect(plan.round).toBe(2);
    expect(plan.lines[0]?.sentRound).toBe(2);
    expect(plan.lines[0]?.sentAt).toBeTruthy();
  });

  it("duplicate line ids ek hi dafa jati hain", () => {
    const plan = planSendRound({ lines: [line({ id: "a" })], lineIds: ["a", "a"], sentRounds: 0 });
    expect(plan.lines).toHaveLength(1);
  });

  it("khaali list mana hai", () => {
    expect(() => planSendRound({ lines: [], lineIds: [], sentRounds: 0 })).toThrow(/send_round_empty/);
  });

  it("anjaan line, void line aur pehle bheji line sab mana", () => {
    expect(() => planSendRound({ lines: [], lineIds: ["zz"], sentRounds: 0 })).toThrow(/unknown_line/);
    expect(() =>
      planSendRound({ lines: [line({ id: "a", status: "voided" })], lineIds: ["a"], sentRounds: 0 }),
    ).toThrow(/voided_line/);
    expect(() =>
      planSendRound({ lines: [line({ id: "a", sentRound: 1 })], lineIds: ["a"], sentRounds: 1 }),
    ).toThrow(/already_sent/);
  });

  it("groupByRound round 0 (draft) pehle dikhata hai", () => {
    const groups = groupByRound([
      line({ id: "a", sentRound: 2 }),
      line({ id: "b" }),
      line({ id: "c", sentRound: 2 }),
    ]);
    expect(groups.map((g) => g.round)).toEqual([0, 2]);
    expect(groups[1]?.lines.map((l) => l.id)).toEqual(["a", "c"]);
  });

  it("roundLabel saaf hai", () => {
    expect(roundLabel(0)).toBe("draft");
    expect(roundLabel(3)).toBe("round_3");
  });
});

describe("clear order", () => {
  it("plan bina bheji aur bheji hui lines alag karta hai", () => {
    const plan = clearOrderPlan([line({ id: "a" }), line({ id: "b", sentRound: 1 })]);
    expect(plan.removable.map((l) => l.id)).toEqual(["a"]);
    expect(plan.requiresVoid.map((l) => l.id)).toEqual(["b"]);
    expect(clearOrderBlocked(plan)).toBe(true);
  });

  it("sab kuch bheji na gaya ho to clear khamoshi se chalta hai", () => {
    const plan = clearOrderPlan([line({ id: "a" }), line({ id: "b", status: "voided" })]);
    expect(clearOrderBlocked(plan)).toBe(false);
    expect(plan.removable).toHaveLength(1);
  });
});

describe("order history filters", () => {
  const today = "2026-12-05";

  it("default filters aaj tak ka din", () => {
    const filters = parseHistoryFilters(new URLSearchParams(), today);
    expect(filters.to).toBe(today);
    expect(filters.limit).toBe(25);
    expect(filters.orderType).toBe("all");
    expect(filters.includeTraining).toBe(false);
  });

  it("limit 5 se 100 ke darmiyan rehti hai", () => {
    expect(parseHistoryFilters(new URLSearchParams("limit=999"), today).limit).toBe(100);
    expect(parseHistoryFilters(new URLSearchParams("limit=1"), today).limit).toBe(5);
  });

  it("ghalath type, status, date aur ulta range mana", () => {
    expect(() => parseHistoryFilters(new URLSearchParams("type=pizza"), today)).toThrow(/invalid_type/);
    expect(() => parseHistoryFilters(new URLSearchParams("status=flying"), today)).toThrow(/invalid_status/);
    expect(() => parseHistoryFilters(new URLSearchParams("from=05-12-2026"), today)).toThrow(/invalid_date/);
    expect(() =>
      parseHistoryFilters(new URLSearchParams("from=2026-12-10&to=2026-12-01"), today),
    ).toThrow(/invalid_range/);
  });

  it("training orders sirf maangne par", () => {
    expect(parseHistoryFilters(new URLSearchParams("training=1"), today).includeTraining).toBe(true);
  });

  it("query trim hoti hai aur lambai bandhi hui", () => {
    const long = "x".repeat(200);
    expect(parseHistoryFilters(new URLSearchParams(`q=${long}`), today).query).toHaveLength(80);
  });

  it("order number pehchanta hai", () => {
    expect(orderNumberFromQuery("104")).toBe(104);
    expect(orderNumberFromQuery("#104")).toBe(104);
    expect(orderNumberFromQuery("ORD-104")).toBe(104);
    expect(orderNumberFromQuery("ali")).toBeNull();
    expect(orderNumberFromQuery("0")).toBeNull();
    expect(historyIsNumericSearch("#104")).toBe(true);
    expect(historyIsNumericSearch("ali")).toBe(false);
  });
});
