/**
 * Phase 55 — ledger P&L ka pure hissa (parse + types). Koi I/O nahi, is liye
 * DB ke baghair test hota hai. `read.ts` isay DB se jodta hai.
 */

export type PlLineKey =
  | "revenue"
  | "discounts"
  | "refunds"
  | "cogs"
  | "expenses"
  | "rounding"
  | "net";

export type PlLine = { line: PlLineKey; amountMinor: number };

export type PlSummary = {
  revenueMinor: number;
  discountsMinor: number;
  refundsMinor: number;
  cogsMinor: number;
  expensesMinor: number;
  roundingMinor: number;
  netMinor: number;
  lines: PlLine[];
};

const LINE_KEYS: readonly PlLineKey[] = [
  "revenue",
  "discounts",
  "refunds",
  "cogs",
  "expenses",
  "rounding",
  "net",
];

function num(value: unknown): number {
  const numeric = typeof value === "number" ? value : Number(value ?? 0);
  return Number.isFinite(numeric) ? Math.round(numeric) : 0;
}

function asLineKey(value: unknown): PlLineKey | null {
  const text = typeof value === "string" ? value : "";
  return (LINE_KEYS as readonly string[]).includes(text) ? (text as PlLineKey) : null;
}

export function parsePl(raw: unknown): PlSummary {
  const payload = (raw ?? {}) as Record<string, unknown>;
  const rawLines = Array.isArray(payload.lines) ? (payload.lines as Record<string, unknown>[]) : [];

  const lines: PlLine[] = [];
  for (const row of rawLines) {
    const key = asLineKey(row.line);
    if (!key) continue;
    lines.push({ line: key, amountMinor: num(row.amount_minor) });
  }

  return {
    revenueMinor: num(payload.revenue_minor),
    discountsMinor: num(payload.discounts_minor),
    refundsMinor: num(payload.refunds_minor),
    cogsMinor: num(payload.cogs_minor),
    expensesMinor: num(payload.expenses_minor),
    roundingMinor: num(payload.rounding_minor),
    netMinor: num(payload.net_minor),
    lines,
  };
}
