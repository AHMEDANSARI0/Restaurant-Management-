import { describe, it, expect } from "vitest";
import {
  MAX_LINE_MILLI,
  addItem,
  cartItemCount,
  cartSubtotalMinor,
  formatQuantity,
  isFinished,
  lineTotalMinor,
  removeItem,
  stageIndex,
  stageOf,
  type CartLine,
} from "../../apps/web/lib/public/cart";

const biryani = { id: "item-1", name: "Chicken Biryani", priceMinor: 45000 };
const chai = { id: "item-2", name: "Chai", priceMinor: 12000 };

describe("public cart — adding items", () => {
  it("adds a new line with one unit", () => {
    const cart = addItem([], biryani);
    expect(cart).toEqual([{ itemId: "item-1", name: "Chicken Biryani", priceMinor: 45000, quantityMilli: 1000 }]);
  });

  it("increments an existing line instead of duplicating", () => {
    const cart = addItem(addItem([], biryani), biryani);
    expect(cart).toHaveLength(1);
    expect(cart[0]?.quantityMilli).toBe(2000);
  });

  it("keeps different items apart", () => {
    const cart = addItem(addItem([], biryani), chai);
    expect(cart).toHaveLength(2);
    expect(cartItemCount(cart)).toBe(2);
  });

  it("caps a single line", () => {
    let cart: CartLine[] = [];
    for (let i = 0; i < 40; i += 1) cart = addItem(cart, biryani);
    expect(cart[0]?.quantityMilli).toBe(MAX_LINE_MILLI);
  });

  it("does not mutate the previous cart", () => {
    const before = addItem([], biryani);
    addItem(before, biryani);
    expect(before[0]?.quantityMilli).toBe(1000);
  });
});

describe("public cart — removing items", () => {
  it("decrements a line", () => {
    const cart = removeItem(addItem(addItem([], biryani), biryani), "item-1");
    expect(cart[0]?.quantityMilli).toBe(1000);
  });

  it("drops the line at zero", () => {
    const cart = removeItem(addItem([], biryani), "item-1");
    expect(cart).toEqual([]);
  });

  it("ignores unknown items", () => {
    const cart = addItem([], biryani);
    expect(removeItem(cart, "nope")).toHaveLength(1);
  });
});

describe("public cart — totals", () => {
  it("computes line and cart totals", () => {
    const cart = addItem(addItem(addItem([], biryani), biryani), chai);
    expect(lineTotalMinor(cart[0]!)).toBe(90000);
    expect(cartSubtotalMinor(cart)).toBe(102000);
    expect(cartItemCount(cart)).toBe(3);
  });

  it("handles an empty cart", () => {
    expect(cartSubtotalMinor([])).toBe(0);
    expect(cartItemCount([])).toBe(0);
  });

  it("rounds weighed quantities", () => {
    const cart: CartLine[] = [{ itemId: "x", name: "Seekh", priceMinor: 999, quantityMilli: 1500 }];
    expect(lineTotalMinor(cart[0]!)).toBe(1499);
  });
});

describe("public cart — order stages", () => {
  it("maps statuses onto stages", () => {
    expect(stageOf("sent_to_kitchen")).toBe("sent_to_kitchen");
    expect(stageOf("preparing")).toBe("preparing");
    expect(stageOf("ready")).toBe("ready");
    expect(stageOf("completed")).toBe("completed");
  });

  it("treats open orders as just sent", () => {
    expect(stageOf("open")).toBe("sent_to_kitchen");
    expect(stageIndex("open")).toBe(0);
  });

  it("falls back safely for unknown statuses", () => {
    expect(stageOf("weird")).toBe("sent_to_kitchen");
    expect(stageIndex("weird")).toBe(0);
  });

  it("advances the stage index", () => {
    expect(stageIndex("sent_to_kitchen")).toBe(0);
    expect(stageIndex("preparing")).toBe(1);
    expect(stageIndex("completed")).toBe(3);
  });

  it("detects finished orders", () => {
    expect(isFinished("completed")).toBe(true);
    expect(isFinished("voided")).toBe(true);
    expect(isFinished("preparing")).toBe(false);
  });
});

describe("public cart — quantities", () => {
  it("formats counts and weights", () => {
    expect(formatQuantity(2000)).toBe("2");
    expect(formatQuantity(1500)).toBe("1.5");
    expect(formatQuantity(250)).toBe("0.25");
  });
});
