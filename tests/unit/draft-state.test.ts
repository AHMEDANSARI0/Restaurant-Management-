import { describe, expect, it } from "vitest";
import {
  DraftHistory,
  DraftRuleError,
  activeLines,
  applyQuantity,
  conflictMessage,
  draftAgeHours,
  draftSubtotalMinor,
  isLockedByOther,
  isStaleDraft,
  mergeDraftLines,
  removalMode,
  summaryLabel,
  validateVoid,
  type DraftLine,
  type DraftSummary,
} from "@/lib/pos/draft-state";

function line(overrides: Partial<DraftLine> = {}): DraftLine {
  return {
    id: "l1",
    itemId: "karahi",
    name: "Chicken Karahi",
    unitPriceMinor: 185_000,
    quantityMilli: 1000,
    modifiers: [],
    lineDiscountMinor: 0,
    status: "active",
    ...overrides,
  };
}

describe("draft totals", () => {
  it("active lines ka total", () => {
    expect(draftSubtotalMinor([line(), line({ id: "l2", unitPriceMinor: 40_000 })])).toBe(225_000);
  });

  it("voided lines total mein nahi aatin", () => {
    expect(draftSubtotalMinor([line(), line({ id: "l2", status: "voided" })])).toBe(185_000);
    expect(activeLines([line(), line({ id: "l2", status: "voided" })])).toHaveLength(1);
  });

  it("modifiers price delta add karte hain", () => {
    const withCheese = line({ modifiers: [{ optionId: "cheese", name: "Cheese", priceDeltaMinor: 5_000, quantity: 1 }] });
    expect(draftSubtotalMinor([withCheese])).toBe(190_000);
  });

  it("quantity milli-units mein sahi hisaab", () => {
    expect(draftSubtotalMinor([line({ quantityMilli: 2500 })])).toBe(462_500);
  });

  it("line discount minus hota hai, line zero se neeche nahi jati", () => {
    expect(draftSubtotalMinor([line({ lineDiscountMinor: 10_000 })])).toBe(175_000);
    expect(draftSubtotalMinor([line({ lineDiscountMinor: 999_999 })])).toBe(0);
  });
});

describe("removal rules (kitchen ke baad sirf void)", () => {
  it("bhejne se pehle: simple remove, koi reason nahi", () => {
    expect(removalMode({ sentToKitchen: false, managerPinRequired: true })).toEqual({
      mode: "remove",
      needsReason: false,
      needsManagerPin: false,
    });
  });

  it("bhejne ke baad: void, reason lazmi, manager PIN setting se", () => {
    expect(removalMode({ sentToKitchen: true, managerPinRequired: true })).toEqual({
      mode: "void",
      needsReason: true,
      needsManagerPin: true,
    });
    expect(removalMode({ sentToKitchen: true, managerPinRequired: false }).needsManagerPin).toBe(false);
  });

  it("void validation: chhota reason aur missing PIN reject", () => {
    expect(() => validateVoid({ reason: "", managerPinRequired: false, managerPinProvided: false })).toThrow(/void_reason_required/);
    expect(() => validateVoid({ reason: "ok", managerPinRequired: false, managerPinProvided: false })).toThrow(/void_reason_required/);
    expect(() => validateVoid({ reason: "Ghalat banaya", managerPinRequired: true, managerPinProvided: false })).toThrow(
      /manager_pin_required/,
    );
    expect(() =>
      validateVoid({ reason: "Ghalat banaya", managerPinRequired: true, managerPinProvided: true }),
    ).not.toThrow();
  });
});

describe("quantity changes", () => {
  it("zero par line hat jati hai", () => {
    expect(applyQuantity(line(), 0)).toBeNull();
  });

  it("quantity barhne/ghatne par naya line object", () => {
    expect(applyQuantity(line(), 3000)?.quantityMilli).toBe(3000);
  });

  it("negative quantity reject", () => {
    expect(() => applyQuantity(line(), -1000)).toThrow(/quantity_negative/);
  });
});

describe("merge drafts", () => {
  it("same item + same modifiers merge hote hain", () => {
    const merged = mergeDraftLines([line()], [line({ id: "l2", quantityMilli: 2000 })]);
    expect(merged).toHaveLength(1);
    expect(merged[0]?.quantityMilli).toBe(3000);
  });

  it("different modifiers alag lines rehti hain", () => {
    const merged = mergeDraftLines(
      [line()],
      [line({ id: "l2", modifiers: [{ optionId: "cheese", name: "Cheese", priceDeltaMinor: 5_000, quantity: 1 }] })],
    );
    expect(merged).toHaveLength(2);
  });

  it("source ki voided lines merge nahi hotin", () => {
    const merged = mergeDraftLines([line()], [line({ id: "l2", itemId: "naan", status: "voided" })]);
    expect(merged).toHaveLength(1);
  });
});

describe("undo / redo", () => {
  it("undo purani state deta hai, redo nayi", () => {
    const history = new DraftHistory<string>();
    history.push({ before: "A", after: "B", label: "add" });
    expect(history.canUndo()).toBe(true);
    expect(history.undo("B")).toBe("A");
    expect(history.canRedo()).toBe(true);
    expect(history.redo("A")).toBe("B");
  });

  it("naya change redo stack saaf kar deta hai", () => {
    const history = new DraftHistory<string>();
    history.push({ before: "A", after: "B", label: "one" });
    history.undo("B");
    history.push({ before: "A", after: "C", label: "two" });
    expect(history.canRedo()).toBe(false);
  });

  it("khali history par undo null deta hai", () => {
    expect(new DraftHistory<string>().undo("A")).toBeNull();
  });

  it("limit ke baad purani entries gir jati hain", () => {
    const history = new DraftHistory<number>(2);
    for (const value of [1, 2, 3]) history.push({ before: value, after: value + 1, label: String(value) });
    expect(history.depth().undo).toBe(2);
  });
});

describe("conflict aur lock messages", () => {
  it("version match hone par koi message nahi", () => {
    expect(conflictMessage({ localVersion: 3, serverVersion: 3 })).toBeNull();
  });

  it("version mismatch par dono versions saaf likhe hote hain", () => {
    const message = conflictMessage({ localVersion: 3, serverVersion: 5 });
    expect(message).toContain("v3");
    expect(message).toContain("v5");
    expect(message).toMatch(/another device/);
  });

  it("doosre device ka active lock detect hota hai", () => {
    expect(
      isLockedByOther({
        lockedBy: "device-A",
        lockExpiresAt: new Date(Date.now() + 60_000).toISOString(),
        deviceId: "device-B",
      }),
    ).toBe(true);
  });

  it("apna lock ya expired lock block nahi karta", () => {
    expect(
      isLockedByOther({
        lockedBy: "device-A",
        lockExpiresAt: new Date(Date.now() + 60_000).toISOString(),
        deviceId: "device-A",
      }),
    ).toBe(false);
    expect(
      isLockedByOther({
        lockedBy: "device-A",
        lockExpiresAt: new Date(Date.now() - 60_000).toISOString(),
        deviceId: "device-B",
      }),
    ).toBe(false);
  });
});

describe("drafts panel labels", () => {
  const summary: DraftSummary = {
    id: "77777777-7777-7777-7777-777777777701",
    status: "draft",
    label: null,
    tableLabel: "T3",
    orderType: "dine_in",
    rowVersion: 4,
    updatedAt: new Date().toISOString(),
    ownerName: "Ali",
    deviceId: "device-A",
    totalMinor: 225_000,
    lockedBy: null,
    lockExpiresAt: null,
  };

  it("label, table ya id se naam banta hai", () => {
    expect(summaryLabel({ ...summary, label: "Ali ka order" })).toBe("Ali ka order");
    expect(summaryLabel(summary)).toBe("T3");
    expect(summaryLabel({ ...summary, tableLabel: null })).toContain("dine_in");
  });

  it("purane drafts flag hote hain", () => {
    const old = new Date(Date.now() - 30 * 3_600_000).toISOString();
    expect(isStaleDraft(old, 24)).toBe(true);
    expect(isStaleDraft(new Date().toISOString(), 24)).toBe(false);
    expect(draftAgeHours(old)).toBeGreaterThan(29);
  });
});
