/**
 * Phase 16 — owner dashboard ke pure helpers (koi DB/React nahi — test karna asaan).
 *
 * Yahan sirf hisaab aur "kya kehna hai" wali logic hai; DB calls `data.ts` mein hain.
 */

export type DeltaTone = "good" | "bad" | "flat" | "none";

export type Delta = {
  /** Percentage change (10 = 10% zyada), null jab compare karne ko kuch na ho. */
  pct: number | null;
  /** +1 upar, -1 neeche, 0 barabar. */
  direction: -1 | 0 | 1;
  tone: DeltaTone;
};

/**
 * Aaj vs kal. Kal 0 tha aur aaj kuch bhi hua → 100% maan lete hain (owner ko
 * "0 se 5,000" dikhana confusing hota hai).
 */
export function computeDelta(today: number, previous: number, options: { lowerIsBetter?: boolean } = {}): Delta {
  const current = Number.isFinite(today) ? today : 0;
  const before = Number.isFinite(previous) ? previous : 0;

  if (current === before) {
    return { pct: 0, direction: 0, tone: before === 0 ? "none" : "flat" };
  }

  const pct = before === 0 ? 100 : Math.round(((current - before) / Math.abs(before)) * 100);
  const direction = current > before ? 1 : -1;
  const improved = options.lowerIsBetter ? direction === -1 : direction === 1;

  return { pct: Math.abs(pct), direction, tone: improved ? "good" : "bad" };
}

/** Average bill — orders 0 hon to 0 (division by zero se bachne ke liye). */
export function averageBill(salesMinor: number, ordersCount: number): number {
  if (!ordersCount || ordersCount <= 0) return 0;
  return Math.round(salesMinor / ordersCount);
}

/** Food cost percentage (bps) — sale 0 ho to 0. */
export function foodCostShareBps(foodCostMinor: number, salesMinor: number): number {
  if (!salesMinor || salesMinor <= 0) return 0;
  return Math.round((foodCostMinor / salesMinor) * 10_000);
}

/** 12,345.6 → "12,346" — dashboard ke bade cards ke liye chhota format. */
export function compactNumber(value: number): string {
  if (!Number.isFinite(value)) return "0";
  return Math.round(value).toLocaleString("en-US");
}

/** 9234567 (paisa) → "92,346" (rupees, bina decimals) — card par bara number. */
export function compactMoney(minor: number, exponent = 2): string {
  const factor = 10 ** exponent;
  return compactNumber(minor / factor);
}

export type AttentionItem = {
  key: string;
  /** Owner ki zubaan mein ek line — technical nahi. */
  text: string;
  href: string;
  tone: "warn" | "info";
};

export type AttentionInput = {
  lowStockCount: number;
  lowStockNames?: string[];
  yesterdayClosed: boolean;
  refundsTodayCount: number;
  refundsTodayMinor: number;
  cashVarianceMinor?: number | null;
  draftCampaigns?: number;
  formatMoney?: (minor: number) => string;
  tr?: (source: string, vars?: Record<string, string | number>) => string;
};

/**
 * "Dhyan dein" card — sirf woh cheezein jo aaj kaam ki hain.
 * Kuch na ho to khali array (card chhup jata hai).
 */
export function buildAttentionItems(input: AttentionInput): AttentionItem[] {
  const tr = input.tr ?? ((source: string, vars?: Record<string, string | number>) =>
    vars ? source.replace(/\{(\w+)\}/g, (_, key: string) => String(vars[key] ?? "")) : source);
  const money = input.formatMoney ?? ((minor: number) => String(minor));

  const items: AttentionItem[] = [];

  if (input.lowStockCount > 0) {
    const names = (input.lowStockNames ?? []).slice(0, 2).join(", ");
    items.push({
      key: "low-stock",
      text: tr("{count} cheezein khatam hone wali hain", { count: input.lowStockCount }) +
        (names ? ` (${names})` : ""),
      href: "/admin/inventory",
      tone: "warn",
    });
  }

  if (!input.yesterdayClosed) {
    items.push({
      key: "day-close",
      text: tr("Kal ka din band nahi hua — cash ka hisaab baqi hai"),
      href: "/admin/day-close",
      tone: "warn",
    });
  }

  if (input.refundsTodayCount > 0) {
    items.push({
      key: "refunds",
      text: tr("Aaj {count} refund hue ({amount})", {
        count: input.refundsTodayCount,
        amount: money(input.refundsTodayMinor),
      }),
      href: "/admin/refunds",
      tone: "info",
    });
  }

  if (input.cashVarianceMinor && Math.abs(input.cashVarianceMinor) > 0) {
    items.push({
      key: "cash-variance",
      text: tr("Gallay mein {amount} ka farq tha", { amount: money(input.cashVarianceMinor) }),
      href: "/admin/day-close",
      tone: "warn",
    });
  }

  if (input.draftCampaigns && input.draftCampaigns > 0) {
    items.push({
      key: "campaigns",
      text: tr("{count} campaign draft mein pari hai", { count: input.draftCampaigns }),
      href: "/admin/campaigns",
      tone: "info",
    });
  }

  return items;
}

/** Top items ko sale ke hisaab se sort + limit (DB se aaya raw data). */
export function topItems(
  rows: Array<{ name: string; quantityMilli: number; totalMinor: number }>,
  limit = 3,
): Array<{ name: string; quantity: number; totalMinor: number }> {
  const grouped = new Map<string, { quantity: number; totalMinor: number }>();

  for (const row of rows) {
    const name = (row.name ?? "").trim() || "—";
    const current = grouped.get(name) ?? { quantity: 0, totalMinor: 0 };
    grouped.set(name, {
      quantity: current.quantity + Number(row.quantityMilli ?? 0),
      totalMinor: current.totalMinor + Number(row.totalMinor ?? 0),
    });
  }

  return Array.from(grouped.entries())
    .map(([name, value]) => ({
      name,
      quantity: value.quantity / 1000,
      totalMinor: value.totalMinor,
    }))
    .sort((a, b) => b.totalMinor - a.totalMinor || b.quantity - a.quantity)
    .slice(0, Math.max(1, limit));
}

/** "Aaj" ya "Kal" ka label — dashboard ke headings ke liye. */
export function dayLabel(offset: 0 | -1, tr: (source: string) => string): string {
  return offset === 0 ? tr("Aaj") : tr("Kal");
}
