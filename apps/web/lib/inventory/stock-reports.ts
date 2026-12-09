/**
 * Phase 60 — stock reports + CSV (pure).
 *
 * Har report ka **ek hi** shape: header + rows. Is se CSV, screen aur test teeno
 * ek hi hisaab dekhte hain (warna "screen par kuch aur, CSV mein kuch aur" hota hai).
 *
 * CSV mein paisa hamesha major units (Rs 1234.50) mein jata hai — Excel mein
 * `123450` dekh kar owner ghalat samajhta hai.
 */
import { toCsv } from "@/lib/reports/format";

export type StockReportKind = "stock" | "suggestions" | "variance" | "wastage" | "costing";

export const STOCK_REPORTS: Array<{ kind: StockReportKind; title: string; hint: string }> = [
  { kind: "stock", title: "Stock on hand", hint: "Every ingredient and its value" },
  { kind: "suggestions", title: "Purchase list", hint: "Ingredients below reorder level" },
  { kind: "variance", title: "Stock variance", hint: "Theoretical vs actual (leak or wastage)" },
  { kind: "wastage", title: "Wastage", hint: "What was lost, its value and reason" },
  { kind: "costing", title: "Recipe costing", hint: "Plate cost and margin" },
];

export function isStockReportKind(value: string): value is StockReportKind {
  return STOCK_REPORTS.some((report) => report.kind === value);
}

export type StockReportTable = { title: string; header: string[]; rows: Array<Array<string | number | null>> };

/** milli → "1.5" jaisa number (CSV mein text nahi, number rehna chahiye). */
export function qtyNumber(quantityMilli: number): number {
  return Math.round((quantityMilli / 1000) * 1000) / 1000;
}

export function moneyNumber(minor: number, exponent = 2): number {
  return Math.round((minor / 10 ** exponent) * 100) / 100;
}

export function stockTable(rows: readonly {
  name: string;
  unit: string;
  stockMilli: number;
  reorderLevelMilli: number;
  costPer1000Minor: number;
  stockValueMinor: number;
  isLow: boolean;
}[]): StockReportTable {
  return {
    title: "Stock on hand",
    header: ["Ingredient", "Unit", "Stock", "Reorder level", "Cost per unit", "Value", "Low"],
    rows: rows.map((row) => [
      row.name,
      row.unit,
      qtyNumber(row.stockMilli),
      qtyNumber(row.reorderLevelMilli),
      moneyNumber(row.costPer1000Minor),
      moneyNumber(row.stockValueMinor),
      row.isLow ? "yes" : "no",
    ]),
  };
}

export function suggestionsTable(rows: readonly {
  ingredientName: string;
  unit: string;
  stockMilli: number;
  reorderLevelMilli: number;
  suggestedQtyMilli: number;
  suggestedValueMinor: number;
}[]): StockReportTable {
  return {
    title: "Purchase list",
    header: ["Ingredient", "Unit", "Stock", "Reorder level", "Suggested qty", "Estimated cost"],
    rows: rows.map((row) => [
      row.ingredientName,
      row.unit,
      qtyNumber(row.stockMilli),
      qtyNumber(row.reorderLevelMilli),
      qtyNumber(row.suggestedQtyMilli),
      moneyNumber(row.suggestedValueMinor),
    ]),
  };
}

export function varianceTable(rows: readonly {
  ingredientName: string;
  unit: string;
  consumedMilli: number;
  wastageMilli: number;
  countAdjustmentMilli: number;
  varianceMilli: number;
  varianceValueMinor: number;
}[]): StockReportTable {
  return {
    title: "Stock variance",
    header: ["Ingredient", "Unit", "Consumed", "Wastage", "Count adjustment", "Variance", "Variance value"],
    rows: rows.map((row) => [
      row.ingredientName,
      row.unit,
      qtyNumber(row.consumedMilli),
      qtyNumber(row.wastageMilli),
      qtyNumber(row.countAdjustmentMilli),
      qtyNumber(row.varianceMilli),
      moneyNumber(row.varianceValueMinor),
    ]),
  };
}

export function wastageTable(rows: readonly {
  ingredientName: string;
  unit: string;
  day: string;
  reasonCode: string;
  reasonLabel: string;
  wastageMilli: number;
  wastageValueMinor: number;
  entries: number;
}[]): StockReportTable {
  return {
    title: "Wastage",
    header: ["Day", "Ingredient", "Unit", "Reason", "Quantity", "Value", "Entries"],
    rows: rows.map((row) => [
      row.day,
      row.ingredientName,
      row.unit,
      row.reasonLabel || row.reasonCode,
      qtyNumber(row.wastageMilli),
      moneyNumber(row.wastageValueMinor),
      row.entries,
    ]),
  };
}

export function costingTable(rows: readonly {
  itemName: string;
  categoryName: string;
  priceMinor: number;
  costMinor: number;
  marginMinor: number;
  foodCostBps: number;
  band: string;
  hasRecipe: boolean;
}[]): StockReportTable {
  return {
    title: "Recipe costing",
    header: ["Item", "Category", "Price", "Plate cost", "Margin", "Food cost %", "Band", "Recipe"],
    rows: rows.map((row) => [
      row.itemName,
      row.categoryName,
      moneyNumber(row.priceMinor),
      moneyNumber(row.costMinor),
      moneyNumber(row.marginMinor),
      Math.round(row.foodCostBps) / 100,
      row.band,
      row.hasRecipe ? "yes" : "no",
    ]),
  };
}

export function tableToCsv(table: StockReportTable): string {
  return toCsv(table.header, table.rows);
}

/** File ka naam — date ke saath, taake do CSV aapas mein mix na hon. */
export function stockCsvFileName(kind: StockReportKind, day: string): string {
  return `stock-${kind}-${day}.csv`;
}
