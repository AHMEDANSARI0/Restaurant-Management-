import type { PosMenu, PosMenuCategory, PosMenuItem } from "@/lib/pos/menu";

/**
 * Phase 27 — waiter ka mobile view.
 *
 * Waiter haath mein phone le kar mez ke paas khara hota hai: ek haath se table
 * chunna, item tap karna, aur "Send to kitchen" dabana. Is liye yahan saara
 * hisaab (table ki tarteeb, cart, menu filter) aam TypeScript mein hai —
 * React se alag, taake test ho sake aur UI patli rahe.
 */

/** POS ko dining table ka chhota view (page se aata hai). */
export type WaiterTable = {
  id: string;
  label: string;
  code: string;
  seats: number;
  busy: boolean;
  dueMinor: number;
  waiterName: string | null;
  mine: boolean;
};

/** Table ka rang: khali, chalu, ya bill baqi. */
export type TableTone = "free" | "running" | "due";

/** Cart ki ek line — app mein sirf itna chahiye (pricing server karta hai). */
export type WaiterLine = {
  lineId: string;
  itemId: string;
  name: string;
  nameUr: string | null;
  priceMinor: number;
  quantityMilli: number;
  isWeighed: boolean;
};

export type CartSummary = {
  lineCount: number;
  itemCount: number;
  subtotalMinor: number;
};

/** Menu item ka naam us zubaan mein jo chal rahi hai (Urdu naam ho to wo). */
export function itemLabel(item: { name: string; nameUr: string | null }, locale: string): string {
  return locale === "ur" && item.nameUr ? item.nameUr : item.name;
}

/** Table ka rang — pehle bill, phir chalu, warna khali. */
export function tableTone(table: Pick<WaiterTable, "busy" | "dueMinor">): TableTone {
  if (table.dueMinor > 0) return "due";
  return table.busy ? "running" : "free";
}

/**
 * Tables ki tarteeb: apni table sab se pehle, phir bill wali, phir chalu,
 * phir khali. Ek hi halat mein code ke hisaab se (T2 T10 — number se, text se nahi).
 */
export function sortTables(tables: readonly WaiterTable[]): WaiterTable[] {
  const rank: Record<TableTone, number> = { due: 0, running: 1, free: 2 };

  return [...tables].sort((a, b) => {
    if (a.mine !== b.mine) return a.mine ? -1 : 1;
    const byTone = rank[tableTone(a)] - rank[tableTone(b)];
    if (byTone !== 0) return byTone;
    return a.code.localeCompare(b.code, undefined, { numeric: true, sensitivity: "base" });
  });
}

/** Apni tables alag, baqi alag (mobile par "Meri tables" section ke liye). */
export function splitTables(tables: readonly WaiterTable[]): { mine: WaiterTable[]; others: WaiterTable[] } {
  const sorted = sortTables(tables);
  return {
    mine: sorted.filter((table) => table.mine),
    others: sorted.filter((table) => !table.mine),
  };
}

/**
 * Item cart mein daalein.
 *
 * Wazan wali cheez (isWeighed) har dafa nayi line banti hai — 250g aur 500g
 * alag rehne chahiye. Baqi items ek hi line mein jama ho jate hain.
 */
export function addItem(lines: readonly WaiterLine[], item: PosMenuItem, lineId: string): WaiterLine[] {
  const existing = item.isWeighed
    ? undefined
    : lines.find((line) => line.itemId === item.id && !line.isWeighed);

  if (existing) {
    return lines.map((line) =>
      line.lineId === existing.lineId
        ? { ...line, quantityMilli: line.quantityMilli + 1000 }
        : line,
    );
  }

  return [
    ...lines,
    {
      lineId,
      itemId: item.id,
      name: item.name,
      nameUr: item.nameUr,
      priceMinor: item.priceMinor,
      quantityMilli: 1000,
      isWeighed: item.isWeighed,
    },
  ];
}

/**
 * Quantity badlein. Zero par pahunch jaye to line nikal jati hai.
 * Wazan wali line 250 gram se kam nahi hoti.
 */
export function changeQuantity(
  lines: readonly WaiterLine[],
  lineId: string,
  deltaMilli: number,
): WaiterLine[] {
  const next: WaiterLine[] = [];

  for (const line of lines) {
    if (line.lineId !== lineId) {
      next.push(line);
      continue;
    }

    const floor = line.isWeighed ? 250 : 0;
    const quantity = Math.max(floor, line.quantityMilli + deltaMilli);
    if (quantity <= 0) continue;

    next.push({ ...line, quantityMilli: quantity });
  }

  return next;
}

/** Cart ka jumla — line kitni, item kitne, aur menu ke hisaab se subtotal. */
export function cartSummary(lines: readonly WaiterLine[]): CartSummary {
  let itemCount = 0;
  let subtotalMinor = 0;

  for (const line of lines) {
    itemCount += line.quantityMilli / 1000;
    subtotalMinor += Math.round((line.priceMinor * line.quantityMilli) / 1000);
  }

  return { lineCount: lines.length, itemCount, subtotalMinor };
}

/**
 * Menu ko search + category se filter karein.
 * Naam (English/Urdu) ya SKU mein talash — khali categories chhup jati hain.
 */
export function filterMenu(
  menu: Pick<PosMenu, "categories">,
  options: { query?: string; categoryId?: string | null } = {},
): PosMenuCategory[] {
  const query = (options.query ?? "").trim().toLowerCase();

  return menu.categories
    .filter((category) => !options.categoryId || category.id === options.categoryId)
    .map((category) => ({
      ...category,
      items: query
        ? category.items.filter((item) =>
            [item.name, item.nameUr ?? "", item.sku ?? ""].some((value) =>
              value.toLowerCase().includes(query),
            ),
          )
        : category.items,
    }))
    .filter((category) => category.items.length > 0);
}

/** Availability — jo item khatam hai wo tap karne par kuch na kare. */
export function availableItems(category: PosMenuCategory): PosMenuItem[] {
  return category.items.filter((item) => item.isAvailable);
}

/**
 * Order ka body — bilkul wahi shape jo `/api/pos/orders` maangta hai.
 * Pricing server karta hai (tax, service charge, discount) — yahan sirf lines.
 */
export function buildOrderBody(input: {
  tenantId: string;
  tableId: string;
  clientOrderId: string;
  lines: readonly WaiterLine[];
}): Record<string, unknown> | null {
  if (input.lines.length === 0) return null;

  return {
    clientOrderId: input.clientOrderId,
    idempotencyKey: `${input.tenantId}:${input.clientOrderId}`,
    orderType: "dine_in" as const,
    tableId: input.tableId,
    lines: input.lines.map((line) => ({
      lineId: line.lineId,
      itemId: line.itemId,
      quantityMilli: line.quantityMilli,
      modifiers: [],
    })),
  };
}
