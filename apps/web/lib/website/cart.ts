/** 48.3 — website cart (guest ke browser mein, localStorage). */

export type CartLine = {
  itemId: string;
  variantId: string | null;
  name: string;
  variantName: string | null;
  unitPriceMinor: number;
  quantity: number;
};

export const CART_EVENT = "site-cart-changed";
export const MAX_QTY = 20;

export function cartKey(slug: string): string {
  return `site-cart:${slug}`;
}

export function lineKey(line: Pick<CartLine, "itemId" | "variantId">): string {
  return `${line.itemId}::${line.variantId ?? ""}`;
}

export function decodeCart(raw: string | null): CartLine[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((row): row is Record<string, unknown> => typeof row === "object" && row !== null)
      .map((row) => ({
        itemId: String(row.itemId ?? ""),
        variantId: row.variantId ? String(row.variantId) : null,
        name: String(row.name ?? ""),
        variantName: row.variantName ? String(row.variantName) : null,
        unitPriceMinor: Number(row.unitPriceMinor ?? 0),
        quantity: Math.min(MAX_QTY, Math.max(1, Number(row.quantity ?? 1))),
      }))
      .filter((line) => line.itemId && line.quantity >= 1);
  } catch {
    return [];
  }
}

export function encodeCart(lines: CartLine[]): string {
  return JSON.stringify(lines);
}

export function addLine(lines: CartLine[], line: CartLine): CartLine[] {
  const key = lineKey(line);
  const found = lines.find((row) => lineKey(row) === key);
  if (!found) return [...lines, { ...line, quantity: Math.min(MAX_QTY, line.quantity) }];
  return lines.map((row) =>
    lineKey(row) === key ? { ...row, quantity: Math.min(MAX_QTY, row.quantity + line.quantity) } : row,
  );
}

export function setQuantity(lines: CartLine[], key: string, quantity: number): CartLine[] {
  if (quantity < 1) return lines.filter((row) => lineKey(row) !== key);
  return lines.map((row) => (lineKey(row) === key ? { ...row, quantity: Math.min(MAX_QTY, quantity) } : row));
}

export function cartCount(lines: CartLine[]): number {
  return lines.reduce((sum, line) => sum + line.quantity, 0);
}

export function cartSubtotal(lines: CartLine[]): number {
  return lines.reduce((sum, line) => sum + line.unitPriceMinor * line.quantity, 0);
}

/** Server ko bhejne ke liye sirf woh cheezein jo order banane ke liye chahiye. */
export function toOrderPayload(lines: CartLine[]): { itemId: string; variantId: string | null; quantity: number }[] {
  return lines.map((line) => ({ itemId: line.itemId, variantId: line.variantId, quantity: line.quantity }));
}

export type AreaQuote = { area: string; feeMinor: number; minOrderMinor: number; freeDeliveryMinor: number | null };

/** Free delivery threshold ke hisaab se fee. Server phir se khud hisaab karta hai. */
export function deliveryFeeFor(quote: AreaQuote | null, subtotalMinor: number): number {
  if (!quote) return 0;
  if (quote.freeDeliveryMinor !== null && subtotalMinor >= quote.freeDeliveryMinor) return 0;
  return quote.feeMinor;
}
