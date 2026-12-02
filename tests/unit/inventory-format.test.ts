import { describe, it, expect } from "vitest";
import {
  foodCostTone,
  formatMoney,
  formatPercentFromBps,
  formatQuantity,
  formatSignedMoney,
  movementKindLabel,
  parseQuantityToMilli,
  stockTone,
  stockToneLabel,
  unitLabel,
} from "../../apps/web/lib/inventory/format";
import { translate, type Translate } from "../../apps/web/lib/i18n";

const en: Translate = (source, vars) => translate("en", source, vars);

describe("inventory — quantity formatting", () => {
  it("shows grams below a kilo", () => {
    expect(formatQuantity(250_000, "g")).toBe("250 g");
    expect(formatQuantity(1_000, "g")).toBe("1 g");
  });

  it("switches to kilos and litres above 1000 base units", () => {
    expect(formatQuantity(1_500_000, "g")).toBe("1.5 kg");
    expect(formatQuantity(30_000_000, "g")).toBe("30 kg");
    expect(formatQuantity(2_000_000, "ml")).toBe("2 L");
    expect(formatQuantity(250_000, "ml")).toBe("250 ml");
  });

  it("handles pieces", () => {
    expect(formatQuantity(12_000, "piece")).toBe("12 pcs");
    expect(formatQuantity(1_500, "piece")).toBe("1.5 pcs");
  });

  it("keeps the sign on negative movements", () => {
    expect(formatQuantity(-2_000_000, "g")).toBe("-2 kg");
  });

  it("labels units", () => {
    expect(unitLabel("g")).toBe("g");
    expect(unitLabel("ml")).toBe("ml");
    expect(unitLabel("piece")).toBe("pcs");
  });
});

describe("inventory — parsing input", () => {
  it("parses decimals into milli units", () => {
    expect(parseQuantityToMilli("2.5")).toBe(2500);
    expect(parseQuantityToMilli("150")).toBe(150_000);
    expect(parseQuantityToMilli(" 0.125 ")).toBe(125);
  });

  it("accepts a comma as decimal separator", () => {
    expect(parseQuantityToMilli("1,5")).toBe(1500);
  });

  it("rejects junk and negatives", () => {
    expect(parseQuantityToMilli("abc")).toBeNull();
    expect(parseQuantityToMilli("-2")).toBeNull();
    expect(parseQuantityToMilli("")).toBeNull();
    expect(parseQuantityToMilli("2.5555")).toBeNull();
  });
});

describe("inventory — money", () => {
  it("formats paisa as rupees", () => {
    expect(formatMoney(2_100_000)).toBe("Rs 21,000.00");
    expect(formatMoney(12_000)).toBe("Rs 120.00");
    expect(formatMoney(0)).toBe("Rs 0.00");
  });

  it("shows the sign on deltas", () => {
    expect(formatSignedMoney(1000)).toBe("+Rs 10.00");
    expect(formatSignedMoney(-1000)).toBe("Rs -10.00");
  });

  it("formats basis points as a percentage", () => {
    expect(formatPercentFromBps(4496)).toBe("44.96%");
    expect(formatPercentFromBps(0)).toBe("0.00%");
  });
});

describe("inventory — stock health", () => {
  it("flags out / low / ok", () => {
    expect(stockTone(0, 1000)).toBe("out");
    expect(stockTone(-500, 1000)).toBe("out");
    expect(stockTone(800, 1000)).toBe("low");
    expect(stockTone(1000, 1000)).toBe("low");
    expect(stockTone(5000, 1000)).toBe("ok");
  });

  it("treats zero reorder level as ok", () => {
    expect(stockTone(500, 0)).toBe("ok");
  });

  it("labels the tone in English", () => {
    expect(stockToneLabel("out", en)).toBe("Out of stock");
    expect(stockToneLabel("low", en)).toBe("Low stock");
    expect(stockToneLabel("ok", en)).toBe("OK");
  });

  it("grades food cost", () => {
    expect(foodCostTone(2500)).toBe("good");
    expect(foodCostTone(3000)).toBe("good");
    expect(foodCostTone(4496)).toBe("watch");
    expect(foodCostTone(6000)).toBe("bad");
  });
});

describe("inventory — movement labels", () => {
  it("translates ledger kinds", () => {
    expect(movementKindLabel("purchase")).toBe("Purchase");
    expect(movementKindLabel("consumption")).toBe("Order khaya");
    expect(movementKindLabel("count_adjustment")).toBe("Count farq");
    expect(movementKindLabel("weird")).toBe("weird");
  });
});
