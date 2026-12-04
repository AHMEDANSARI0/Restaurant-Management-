/**
 * Phase 29 — item-wise split ("ye samosa us ka, chai meri").
 *
 * Phase 24 mein bill barabar hisson mein banta tha; har guest ko poore bill ka
 * hissa dena parta tha. Yahan har line par alag hisaab hota hai: kaunsi line ka
 * kitna hissa mil gaya (quantity aur raqam dono).
 *
 * Ahem: hisab sirf "kya baqi hai" par chalta hai — jo mil gaya wo dobara nahi
 * bikta. Server bhi yahi check karta hai (`record_payment_items`).
 */

/** Ek line jitni mil chuki hai (DB view `order_item_paid` se aata hai). */
export type PayableItem = {
  id: string;
  name: string;
  quantityMilli: number;
  totalMinor: number;
  paidQuantityMilli: number;
  paidMinor: number;
  guestLabel?: string | null;
};

export type Allocation = {
  orderItemId: string;
  quantityMilli: number;
  amountMinor: number;
};

/** Line ka baqi hissa (quantity). */
export function remainingQuantity(item: PayableItem): number {
  return Math.max(0, item.quantityMilli - item.paidQuantityMilli);
}

/** Line ka baqi paisa. */
export function remainingAmount(item: PayableItem): number {
  return Math.max(0, item.totalMinor - item.paidMinor);
}

/** Poori line ka paisa khatam ho gaya (kuch naya chahiye). */
export function isItemSettled(item: PayableItem): boolean {
  return remainingQuantity(item) === 0 || remainingAmount(item) === 0;
}

/** Sirf wo lines jo abhi baqi hain — baqi list mein nahi dikhti. */
export function payableItems(items: readonly PayableItem[]): PayableItem[] {
  return items.filter((item) => !isItemSettled(item));
}

/** Poora bill line-wise khatam? (sab lines settled) */
export function isItemSplitSettled(items: readonly PayableItem[]): boolean {
  return items.length > 0 && items.every(isItemSettled);
}

/**
 * Ek line ke selected hisse ki raqam.
 *
 * Unit rate line ke total se nikalta hai (tax/discount us line par pehle se shamil
 * hai). Poori bachi hui quantity chunne par bilkul bacha hua paisa milta hai —
 * taake rounding se ek paisa bhi idhar udhar na ho.
 */
export function selectionAmount(item: PayableItem, quantityMilli: number): number {
  const remainingQty = remainingQuantity(item);
  const remainingAmt = remainingAmount(item);
  if (remainingQty <= 0 || remainingAmt <= 0 || quantityMilli <= 0) return 0;

  const qty = Math.min(quantityMilli, remainingQty);
  if (qty >= remainingQty) return remainingAmt;

  const unit = remainingAmt / remainingQty;
  return Math.min(remainingAmt, Math.round(unit * qty));
}

/** Selected quantities ka jorh ({} = kuch nahi chuna). */
export function selectionTotal(
  items: readonly PayableItem[],
  selection: Readonly<Record<string, number>>,
): number {
  let total = 0;
  for (const item of items) {
    const quantity = selection[item.id] ?? 0;
    if (quantity > 0) total += selectionAmount(item, quantity);
  }
  return total;
}

/** Kitni lines chuni gayi hain aur kul kitni quantity. */
export function selectionSummary(
  items: readonly PayableItem[],
  selection: Readonly<Record<string, number>>,
): { lines: number; quantityMilli: number } {
  let lines = 0;
  let quantityMilli = 0;

  for (const item of items) {
    const quantity = selection[item.id] ?? 0;
    if (quantity > 0) {
      lines += 1;
      quantityMilli += Math.min(quantity, remainingQuantity(item));
    }
  }

  return { lines, quantityMilli };
}

/**
 * Selection ko API ke allocations mein badlein.
 * Sirf wohi lines jati hain jinme kuch bacha hua chuna gaya ho.
 */
export function buildAllocations(
  items: readonly PayableItem[],
  selection: Readonly<Record<string, number>>,
): Allocation[] {
  const allocations: Allocation[] = [];

  for (const item of items) {
    const quantity = Math.min(selection[item.id] ?? 0, remainingQuantity(item));
    if (quantity <= 0) continue;

    allocations.push({
      orderItemId: item.id,
      quantityMilli: quantity,
      amountMinor: selectionAmount(item, quantity),
    });
  }

  return allocations;
}

/** Allocations ka jorh (server isi se check karta hai). */
export function allocationsTotal(allocations: readonly Allocation[]): number {
  return allocations.reduce((sum, allocation) => sum + allocation.amountMinor, 0);
}

/**
 * Ek tap se poori bachi hui quantity chuno / hatao (mobile par sab se aam).
 */
export function toggleItem(
  selection: Readonly<Record<string, number>>,
  item: PayableItem,
): Record<string, number> {
  const next = { ...selection };
  if ((next[item.id] ?? 0) > 0) delete next[item.id];
  else next[item.id] = remainingQuantity(item);
  return next;
}

/** Line par +/− (item ka hissa adhoora bhi ho sakta hai — 1 plate 2 mein). */
export function changeSelection(
  selection: Readonly<Record<string, number>>,
  item: PayableItem,
  deltaMilli: number,
): Record<string, number> {
  const next = { ...selection };
  const current = next[item.id] ?? 0;
  const quantity = Math.min(remainingQuantity(item), Math.max(0, current + deltaMilli));

  if (quantity <= 0) delete next[item.id];
  else next[item.id] = quantity;

  return next;
}

/** Poora bill chun lein (baqi sab kuch) — "poora bill is ka". */
export function selectAll(items: readonly PayableItem[]): Record<string, number> {
  const selection: Record<string, number> = {};
  for (const item of items) {
    const quantity = remainingQuantity(item);
    if (quantity > 0) selection[item.id] = quantity;
  }
  return selection;
}

/**
 * Phase 33 — ek hi line do-tin logon mein.
 *
 * "Aadhi biryani meri, aadhi us ki" — cashier line ko 2, 3 ya 4 hisson mein
 * baant kar ek hissa leta hai. Quantity milli mein banti hai, is liye aadha
 * plate (500) bhi chal jata hai; hisson ka jorh hamesha poori quantity hota hai.
 */

/** Kitne logon mein baant sakte hain. */
export const SHARE_PARTS = [2, 3, 4] as const;

/**
 * Quantity ko barabar hisson mein baantna.
 * Bacha hua milli pehle hisson ko milta hai — jorh hamesha poori quantity.
 */
export function shareQuantities(quantityMilli: number, parts: number): number[] {
  const count = Math.max(1, Math.floor(parts));
  const total = Math.max(0, Math.floor(quantityMilli));
  if (count === 1) return [total];

  const base = Math.floor(total / count);
  const remainder = total - base * count;

  return Array.from({ length: count }, (_, index) => base + (index < remainder ? 1 : 0));
}

/**
 * Ek hissa kitna — `index` 0 se shuru (0 = pehla guest).
 * Baqi quantity se zyada nahi ho sakta.
 */
export function shareQuantity(item: PayableItem, parts: number, index = 0): number {
  const shares = shareQuantities(remainingQuantity(item), parts);
  return shares[Math.min(Math.max(index, 0), shares.length - 1)] ?? 0;
}

/** Us line ke kitne hisse abhi baqi hain (quantity ke hisaab se). */
export function sharesLeft(item: PayableItem, parts: number): number {
  const shares = shareQuantities(remainingQuantity(item), parts);
  return shares.filter((quantity) => quantity > 0).length;
}

/**
 * Selection ko ek hissa bana dein (baqi selections waise hi rehte hain).
 */
export function selectShare(
  selection: Readonly<Record<string, number>>,
  item: PayableItem,
  parts: number,
  index = 0,
): Record<string, number> {
  const next = { ...selection };
  const quantity = shareQuantity(item, parts, index);

  if (quantity <= 0) delete next[item.id];
  else next[item.id] = quantity;

  return next;
}

/**
 * Line kin hisson mein bant chuki hai — screen par "1/2" dikhane ke liye.
 * Misal: 3 hisse, 2 bant chuke → { parts: 3, taken: 2, left: 1 }.
 */
export function shareProgress(
  item: PayableItem,
  parts: number,
): { parts: number; taken: number; left: number } {
  const count = Math.max(1, Math.floor(parts));
  const shares = shareQuantities(item.quantityMilli, count);

  // poori tarah mil chuke hisse ginte hain (aadha mila hissa abhi baqi hai)
  let taken = 0;
  let cumulative = 0;
  for (const quantity of shares) {
    cumulative += quantity;
    if (cumulative <= item.paidQuantityMilli) taken += 1;
    else break;
  }

  return { parts: count, taken, left: count - taken };
}
