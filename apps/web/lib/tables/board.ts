/**
 * Phase 22 — dine-in tables ka dimaagh (pure functions, koi DB nahi).
 *
 * Yahan sirf hisaab hai: kaunsi table khali hai, kis par kitna bill baqi hai,
 * agla table code kya hoga, QR link kaisa banega. Isay test karna aasan hai
 * aur UI + API dono isi par chalte hain.
 */

export type DiningTable = {
  id: string;
  code: string;
  name: string | null;
  seats: number;
  zone: string | null;
  sortOrder: number;
  isActive: boolean;
  qrToken: string;
  /** Phase 23: kis waiter ki table hai (null = koi nahi). */
  waiterId?: string | null;
  waiterName?: string | null;
};

/** Table par para hua order (sirf wo jo abhi band nahi hua). */
export type TableOrder = {
  tableId: string;
  orderId: string;
  orderNumber: number;
  status: "open" | "sent_to_kitchen" | "ready" | "served" | "completed" | "voided";
  totalMinor: number;
  dueMinor: number;
  createdAt: string;
};

export type TableCard = DiningTable & {
  busy: boolean;
  /** Kitne order abhi chal rahe hain (band nahi hue). */
  openOrders: number;
  /** Un orders ka poora bill. */
  openTotalMinor: number;
  /** Un orders mein se kitna paisa baqi hai. */
  dueMinor: number;
  /** Sab se purana khula order kitne minute pehle bana. */
  busyMinutes: number | null;
};

export type TableBoard = {
  tables: TableCard[];
  summary: {
    total: number;
    busy: number;
    free: number;
    openTotalMinor: number;
    dueMinor: number;
  };
};

/** Ye statuses "abhi chal rahe" hain — inhi par table qabza shuda ginti hai. */
export const LIVE_TABLE_STATUSES = ["open", "sent_to_kitchen", "ready", "served"] as const;

export function isLiveOrderStatus(status: string): boolean {
  return (LIVE_TABLE_STATUSES as readonly string[]).includes(status);
}

/**
 * Table qabza shuda hai agar us par koi order chalu ho **aur** uska paisa baqi ho.
 * Paisa poora milte hi table khali (staff ko "clear table" dabana nahi parta).
 */
export function isOrderHoldingTable(order: Pick<TableOrder, "status" | "dueMinor">): boolean {
  return isLiveOrderStatus(order.status) && order.dueMinor > 0;
}

/** Staff table bolta hai: naam ho to naam, warna code. */
export function tableLabel(table: Pick<DiningTable, "code" | "name">): string {
  const name = (table.name ?? "").trim();
  return name.length > 0 ? name : table.code;
}

/** "t 3" → "T3", "terrace 1" → "TERRACE-1", galat harf nikal jate hain. */
export function normalizeTableCode(raw: string): string {
  return raw
    .trim()
    .toUpperCase()
    .replace(/[\s_]+/g, "-")
    .replace(/[^A-Z0-9-]/g, "")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    // "T-3" jaisa code "T3" ban jata hai (staff zubani "T 3" bolta hai)
    .replace(/^([A-Z])-(\d{1,2})$/, "$1$2")
    .slice(0, 12);
}

export function isValidTableCode(code: string): boolean {
  return /^[A-Z0-9][A-Z0-9-]{0,11}$/.test(code);
}

/** Agla khali code: T1, T2 ... (jo pehle se mojood hain unhein chhor kar). */
export function nextTableCode(used: readonly string[], prefix = "T"): string {
  const taken = new Set(used.map((code) => code.toUpperCase()));
  for (let index = 1; index <= 99; index += 1) {
    const candidate = `${prefix}${index}`;
    if (!taken.has(candidate)) return candidate;
  }
  return "T100";
}

/** Customer ke QR ka link — table ka token URI mein, taake order khud table par jaye. */
export function tableQrUrl(origin: string, publicToken: string, qrToken: string): string {
  const base = origin.replace(/\/+$/, "");
  return `${base}/m/${publicToken}?table=${encodeURIComponent(qrToken)}`;
}

/** Board banane ka dimaagh — orders ko tables par baant kar hisaab lagata hai. */
export function buildTableBoard(
  tables: readonly DiningTable[],
  orders: readonly TableOrder[],
  options: { now?: number; includeInactive?: boolean } = {},
): TableBoard {
  const now = options.now ?? Date.now();
  const byTable = new Map<string, TableOrder[]>();

  for (const order of orders) {
    if (!isOrderHoldingTable(order)) continue;
    const list = byTable.get(order.tableId) ?? [];
    list.push(order);
    byTable.set(order.tableId, list);
  }

  const visible = options.includeInactive ? tables : tables.filter((table) => table.isActive);

  const cards: TableCard[] = visible.map((table) => {
    const holding = byTable.get(table.id) ?? [];
    const openTotalMinor = holding.reduce((sum, order) => sum + Math.max(0, order.totalMinor), 0);
    const dueMinor = holding.reduce((sum, order) => sum + Math.max(0, order.dueMinor), 0);
    const oldest = holding.reduce<number | null>((acc, order) => {
      const at = Date.parse(order.createdAt);
      if (Number.isNaN(at)) return acc;
      return acc === null || at < acc ? at : acc;
    }, null);

    return {
      ...table,
      busy: holding.length > 0,
      openOrders: holding.length,
      openTotalMinor,
      dueMinor,
      busyMinutes: oldest === null ? null : Math.max(0, Math.floor((now - oldest) / 60_000)),
    };
  });

  cards.sort(
    (a, b) => Number(b.busy) - Number(a.busy) || a.sortOrder - b.sortOrder || a.code.localeCompare(b.code),
  );

  return {
    tables: cards,
    summary: {
      total: cards.length,
      busy: cards.filter((card) => card.busy).length,
      free: cards.filter((card) => !card.busy).length,
      openTotalMinor: cards.reduce((sum, card) => sum + card.openTotalMinor, 0),
      dueMinor: cards.reduce((sum, card) => sum + card.dueMinor, 0),
    },
  };
}

/* ------------------------------------------------------------------ */
/* Phase 23 — waiter assignment aur table move / merge                 */
/* ------------------------------------------------------------------ */

export type ShiftKind = "move" | "merge";

/** Target table par pehle se order hain? To ye merge hai, warna move. */
export function shiftKind(targetBusy: boolean): ShiftKind {
  return targetBusy ? "merge" : "move";
}

/** Kis table par order shift kiye ja sakte hain (khud ko chhor kar). */
export function shiftTargets<T extends DiningTable>(tables: readonly T[], fromId: string): T[] {
  return tables.filter((table) => table.isActive && table.id !== fromId);
}

export type ServiceStaff = { id: string; fullName: string; role: string; isActive: boolean };

/** Kaun table le sakta hai — active staff jo service par hota hai. */
export function assignableStaff<T extends ServiceStaff>(staff: readonly T[]): T[] {
  const roles = ["waiter", "cashier", "manager", "owner"];
  return staff
    .filter((person) => person.isActive && roles.includes(person.role))
    .sort((a, b) => a.fullName.localeCompare(b.fullName));
}

/** Table ka zimmedar — naam ya "unassigned". */
export function waiterText(table: Pick<DiningTable, "waiterName">): string | null {
  const name = (table.waiterName ?? "").trim();
  return name.length > 0 ? name : null;
}
