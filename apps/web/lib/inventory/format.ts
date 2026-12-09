import type { Translate } from "@/lib/i18n";

export type IngredientUnit = "g" | "ml" | "piece";

export function unitLabel(unit: string): string {
  if (unit === "ml") return "ml";
  if (unit === "piece") return "pcs";
  return "g";
}

/** 1.5 kg = 1500000 milli. Gram/ml ko bari unit mein dikhata hai. */
export function formatQuantity(quantityMilli: number, unit: string): string {
  const baseUnits = quantityMilli / 1000;
  const signed = baseUnits < 0 ? "-" : "";
  const absolute = Math.abs(baseUnits);
  const trimmed = (value: number) => String(Math.round(value * 1000) / 1000);

  if (unit === "piece") return `${signed}${trimmed(absolute)} pcs`;
  if (absolute >= 1000) {
    const big = absolute / 1000;
    return `${signed}${trimmed(big)} ${unit === "ml" ? "L" : "kg"}`;
  }
  return `${signed}${trimmed(absolute)} ${unit === "ml" ? "ml" : "g"}`;
}

/**
 * **Recipe** input: grams/ml/pcs → milli (250 g = 250000).
 *
 * Recipe hamesha chhoti miqdaar mein likhi jati hai (250 g chicken per plate), is liye
 * yahan input ko base unit (g/ml/pcs) samjha jata hai.
 */
export function parseQuantityToMilli(input: string): number | null {
  const cleaned = input.trim().replace(",", ".");
  if (!/^\d+(\.\d{1,3})?$/.test(cleaned)) return null;
  return Math.round(Number(cleaned) * 1000);
}

/**
 * **Stock** input (purchase / wastage / count): kg / L / pcs → milli.
 *
 * Phase 60 ka bug fix: form par "Quantity (kg / L / pcs)" likha tha magar value
 * grams samajh kar save hoti thi — yani 2.5 kg likhne par 2.5 **g** ledger mein jata
 * tha (1000× kam). Ab unit ke hisaab se:
 *   - g/ml: input kg/L hai → ×1,000,000 milli
 *   - piece: input ginti hai → ×1000 milli
 */
export function parseStockQuantityToMilli(input: string, unit: string): number | null {
  const cleaned = input.trim().replace(",", ".");
  if (!/^\d+(\.\d{1,3})?$/.test(cleaned)) return null;
  const value = Number(cleaned);
  if (!Number.isFinite(value) || value <= 0) return null;
  const scale = unit === "piece" ? 1000 : 1_000_000;
  return Math.round(value * scale);
}

export function formatMoney(minor: number, exponent = 2): string {
  const value = minor / 10 ** exponent;
  return `Rs ${new Intl.NumberFormat("en-PK", {
    minimumFractionDigits: exponent === 0 ? 0 : 2,
    maximumFractionDigits: exponent === 0 ? 0 : 2,
  }).format(value)}`;
}

export function formatSignedMoney(minor: number, exponent = 2): string {
  const prefix = minor > 0 ? "+" : "";
  return `${prefix}${formatMoney(minor, exponent)}`;
}

export function formatPercentFromBps(bps: number): string {
  return `${(bps / 100).toFixed(2)}%`;
}

export type StockTone = "out" | "low" | "ok";

export function stockTone(stockMilli: number, reorderLevelMilli: number): StockTone {
  if (stockMilli <= 0) return "out";
  if (reorderLevelMilli > 0 && stockMilli <= reorderLevelMilli) return "low";
  return "ok";
}

export function stockToneLabel(tone: StockTone, tr: Translate): string {
  if (tone === "out") return tr("Khatam");
  if (tone === "low") return tr("Kam stock");
  return tr("Theek hai");
}

export function foodCostTone(bps: number): "good" | "watch" | "bad" {
  if (bps <= 3000) return "good";
  if (bps <= 4500) return "watch";
  return "bad";
}

export const MOVEMENT_KINDS = [
  { value: "purchase", label: "Purchase (stock aaya)" },
  { value: "wastage", label: "Wastage (kharab hua)" },
  { value: "adjustment", label: "Adjustment (+/-)" },
] as const;

export function movementKindLabel(kind: string): string {
  const found: Record<string, string> = {
    opening: "Opening",
    purchase: "Purchase",
    consumption: "Order khaya",
    reversal: "Void wapas",
    wastage: "Wastage",
    adjustment: "Adjustment",
    count_adjustment: "Count farq",
  };
  return found[kind] ?? kind;
}
