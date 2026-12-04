import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import {
  addItem,
  cartSummary,
  defaultSelection,
  groupsForItem,
  lineTotalMinor,
  lineUnitMinor,
  modifierKey,
  needsModifierSheet,
  selectionToModifiers,
  validateSelection,
  type WaiterLine,
} from "../../apps/web/lib/pos/waiter";
import type { PosMenuItem, PosModifierGroup } from "../../apps/web/lib/pos/menu";

/**
 * Phase 31 — waiter screen par modifiers (size, extra cheese wagaira).
 *
 * Pehle waiter sirf plain item bhej sakta tha; POS par modifiers thay. Ab wohi
 * groups waiter ke phone par bhi hain — aur line ka rate modifiers ke saath.
 */

const ROOT = path.resolve(__dirname, "../..");
const read = (relative: string) => fs.readFileSync(path.join(ROOT, relative), "utf8");

const item: PosMenuItem = {
  id: "pizza-1",
  name: "Pizza",
  nameUr: "پیزا",
  sku: "PZ-1",
  priceMinor: 80000,
  isWeighed: false,
  isAvailable: true,
  taxRateId: null,
  taxName: null,
  taxRateBps: null,
  taxInclusive: true,
  defaultCourse: 1,
};

const groups: PosModifierGroup[] = [
  {
    id: "size",
    name: "Size",
    minSelect: 1,
    maxSelect: 1,
    isRequired: true,
    itemIds: ["pizza-1"],
    options: [
      { id: "regular", name: "Regular", priceDeltaMinor: 0 },
      { id: "large", name: "Large", priceDeltaMinor: 30000 },
    ],
  },
  {
    id: "extras",
    name: "Extras",
    minSelect: 0,
    maxSelect: 2,
    isRequired: false,
    itemIds: ["pizza-1"],
    options: [
      { id: "cheese", name: "Extra cheese", priceDeltaMinor: 10000 },
      { id: "olives", name: "Olives", priceDeltaMinor: 5000 },
    ],
  },
];

describe("item ke groups", () => {
  it("sirf us item ke groups milte hain", () => {
    expect(groupsForItem(groups, "pizza-1").map((group) => group.id)).toEqual(["size", "extras"]);
    expect(groupsForItem(groups, "chai-1")).toEqual([]);
  });

  it("groups hon to sheet khulti hai", () => {
    expect(needsModifierSheet(groups, "pizza-1")).toBe(true);
    expect(needsModifierSheet(groups, "chai-1")).toBe(false);
  });

  it("shuru mein required group ka pehla option chuna hua", () => {
    expect(defaultSelection(groups)).toEqual({ size: ["regular"], extras: [] });
  });
});

describe("selection ki jaanch", () => {
  it("required khali ho to mana", () => {
    expect(validateSelection(groups, { size: [] })).toBe("required");
  });

  it("max se zyada options mana", () => {
    expect(validateSelection(groups, { size: ["large"], extras: ["cheese", "olives", "x"] })).toBe(
      "max",
    );
  });

  it("theek selection par koi masla nahi", () => {
    expect(validateSelection(groups, { size: ["large"], extras: ["cheese"] })).toBeNull();
  });

  it("selection modifiers mein badal jati hai (naam + rate)", () => {
    const modifiers = selectionToModifiers(groups, { size: ["large"], extras: ["cheese"] });
    expect(modifiers).toEqual([
      { optionId: "large", name: "Large", priceDeltaMinor: 30000, quantity: 1 },
      { optionId: "cheese", name: "Extra cheese", priceDeltaMinor: 10000, quantity: 1 },
    ]);
  });
});

describe("cart line par modifiers", () => {
  it("unit rate aur line total modifiers ke saath", () => {
    const lines = addItem([], item, "l1", 1, [
      { optionId: "large", name: "Large", priceDeltaMinor: 30000, quantity: 1 },
    ]);
    expect(lineUnitMinor(lines[0])).toBe(110000);
    expect(lineTotalMinor(lines[0])).toBe(110000);
  });

  it("quantity ke saath bhi modifiers ginte hain", () => {
    const line: WaiterLine = {
      lineId: "l1",
      itemId: "pizza-1",
      name: "Pizza",
      nameUr: null,
      priceMinor: 80000,
      quantityMilli: 2000,
      isWeighed: false,
      course: 1,
      modifiers: [{ optionId: "cheese", name: "Extra cheese", priceDeltaMinor: 10000, quantity: 1 }],
    };
    expect(lineTotalMinor(line)).toBe(180000);
    expect(cartSummary([line])).toEqual({ lineCount: 1, itemCount: 2, subtotalMinor: 180000 });
  });

  it("bilkul wahi modifiers dobara tap karne se quantity barhti hai", () => {
    const modifiers = [{ optionId: "large", name: "Large", priceDeltaMinor: 30000, quantity: 1 }];
    let lines = addItem([], item, "l1", 1, modifiers);
    lines = addItem(lines, item, "l2", 1, modifiers);
    expect(lines).toHaveLength(1);
    expect(lines[0].quantityMilli).toBe(2000);
  });

  it("juda modifiers alag line banti hai", () => {
    let lines = addItem([], item, "l1", 1, [
      { optionId: "large", name: "Large", priceDeltaMinor: 30000, quantity: 1 },
    ]);
    lines = addItem(lines, item, "l2", 1, [
      { optionId: "regular", name: "Regular", priceDeltaMinor: 0, quantity: 1 },
    ]);
    expect(lines).toHaveLength(2);
    expect(modifierKey(lines[0].modifiers)).not.toBe(modifierKey(lines[1].modifiers));
  });
});

describe("app aur API", () => {
  it("waiter board modifier sheet dikhata hai", () => {
    const board = read("apps/web/components/pos/waiter-board.tsx");
    expect(board).toContain("needsModifierSheet");
    expect(board).toContain("selectionToModifiers");
    expect(board).toContain("validateSelection");
  });

  it("order body modifiers bhi bhejta hai", () => {
    const lib = read("apps/web/lib/pos/waiter.ts");
    expect(lib).toContain("optionId: modifier.optionId");
    expect(lib).toContain("quantity: modifier.quantity");
  });

  it("modifier labels i18n se aate hain", () => {
    const board = read("apps/web/components/pos/waiter-board.tsx");
    expect(board).toContain('tr("Add to order")');
  });
});
