/** 48.3 — website cart (guest ke browser mein, localStorage). */

/** 48.7 — guest ki chuni hui option (masalan "Extra cheese +Rs 150"). */
export type CartModifier = {
  optionId: string;
  name: string;
  priceDeltaMinor: number;
};

export type CartLine = {
  itemId: string;
  variantId: string | null;
  name: string;
  variantName: string | null;
  /** Base (ya variant) price — modifiers alag gine jate hain. */
  unitPriceMinor: number;
  quantity: number;
  modifiers: CartModifier[];
};

export const CART_EVENT = "site-cart-changed";
export const MAX_QTY = 20;

export function cartKey(slug: string): string {
  return `site-cart:${slug}`;
}

/**
 * Aik hi dish do tarah se cart mein ho sakti hai (aik "teekha", aik "normal"),
 * is liye key mein variant + options dono aate hain.
 */
export function modifierSignature(modifiers: readonly CartModifier[] | undefined): string {
  return (modifiers ?? [])
    .map((modifier) => modifier.optionId)
    .filter(Boolean)
    .sort()
    .join("+");
}

export function lineKey(
  line: Pick<CartLine, "itemId" | "variantId"> & { modifiers?: readonly CartModifier[] },
): string {
  return `${line.itemId}::${line.variantId ?? ""}::${modifierSignature(line.modifiers)}`;
}

/** Aik line ki qeemat: (base + modifiers) × quantity. */
export function lineTotalMinor(line: CartLine): number {
  const delta = (line.modifiers ?? []).reduce((sum, modifier) => sum + modifier.priceDeltaMinor, 0);
  return (line.unitPriceMinor + delta) * line.quantity;
}

function cleanModifiers(raw: unknown): CartModifier[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: CartModifier[] = [];
  for (const row of raw) {
    if (typeof row !== "object" || row === null) continue;
    const value = row as Record<string, unknown>;
    const optionId = String(value.optionId ?? "");
    if (!optionId || seen.has(optionId)) continue;
    seen.add(optionId);
    out.push({
      optionId,
      name: String(value.name ?? ""),
      priceDeltaMinor: Number(value.priceDeltaMinor ?? 0),
    });
  }
  return out;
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
        modifiers: cleanModifiers(row.modifiers),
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
  const incoming: CartLine = { ...line, modifiers: cleanModifiers(line.modifiers) };
  const key = lineKey(incoming);
  const found = lines.find((row) => lineKey(row) === key);
  if (!found) return [...lines, { ...incoming, quantity: Math.min(MAX_QTY, incoming.quantity) }];
  return lines.map((row) =>
    lineKey(row) === key ? { ...row, quantity: Math.min(MAX_QTY, row.quantity + incoming.quantity) } : row,
  );
}

export function setQuantity(lines: CartLine[], key: string, quantity: number): CartLine[] {
  if (quantity < 1) return lines.filter((row) => lineKey(row) !== key);
  return lines.map((row) => (lineKey(row) === key ? { ...row, quantity: Math.min(MAX_QTY, quantity) } : row));
}

/**
 * 48.7 — cart mein maujood line ko badalna (options tabdeel karein).
 * Purani line hatti hai; nayi wohi key mile to quantity jur jati hai.
 */
export function replaceLine(lines: CartLine[], oldKey: string, next: CartLine): CartLine[] {
  const without = lines.filter((row) => lineKey(row) !== oldKey);
  return addLine(without, next);
}

export function cartCount(lines: CartLine[]): number {
  return lines.reduce((sum, line) => sum + line.quantity, 0);
}

export function cartSubtotal(lines: CartLine[]): number {
  return lines.reduce((sum, line) => sum + lineTotalMinor(line), 0);
}

export type OrderLinePayload = {
  itemId: string;
  variantId: string | null;
  quantity: number;
  modifierOptionIds?: string[];
};

/** Server ko bhejne ke liye sirf woh cheezein jo order banane ke liye chahiye. */
export function toOrderPayload(lines: CartLine[]): OrderLinePayload[] {
  return lines.map((line) => {
    const modifierOptionIds = (line.modifiers ?? []).map((modifier) => modifier.optionId);
    return {
      itemId: line.itemId,
      variantId: line.variantId,
      quantity: line.quantity,
      ...(modifierOptionIds.length > 0 ? { modifierOptionIds } : {}),
    };
  });
}

export type AreaQuote = { area: string; feeMinor: number; minOrderMinor: number; freeDeliveryMinor: number | null };

/** Free delivery threshold ke hisaab se fee. Server phir se khud hisaab karta hai. */
export function deliveryFeeFor(quote: AreaQuote | null, subtotalMinor: number): number {
  if (!quote) return 0;
  if (quote.freeDeliveryMinor !== null && subtotalMinor >= quote.freeDeliveryMinor) return 0;
  return quote.feeMinor;
}
