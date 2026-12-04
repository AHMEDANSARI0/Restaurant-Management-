/**
 * Phase 45.3 — chhota cash box (petty cash).
 *
 * Box ka hisaab: float + andar aaya - bahar gaya. Kharcha hamesha
 * expense bhi banata hai, is liye P&L aur cash book apne aap sahi rehte hain.
 */

import { RECURRING_CATEGORIES, categoryLabelKey } from "@/lib/expenses/recurring";

export const PETTY_CATEGORIES = RECURRING_CATEGORIES;
export { categoryLabelKey };

export type PettyBox = {
  id: string;
  name: string;
  floatMinor: number;
  isActive: boolean;
  balanceMinor: number;
};

export type PettyEntry = {
  id: string;
  boxId: string;
  kind: "in" | "out";
  amountMinor: number;
  category: string | null;
  reason: string;
  expenseId: string | null;
  occurredOn: string;
  createdAt: string;
};

export function validateSpend(input: {
  amountMinor: number;
  reason: string;
  balanceMinor: number;
  occurredOn: string;
  today: string;
}): "amount" | "reason" | "not_enough" | "future" | null {
  if (!Number.isFinite(input.amountMinor) || input.amountMinor <= 0) return "amount";
  if (input.reason.trim().length < 3) return "reason";
  if (input.occurredOn > input.today) return "future";
  if (input.amountMinor > input.balanceMinor) return "not_enough";
  return null;
}

export function validateTopup(input: { amountMinor: number; reason: string }): "amount" | "reason" | null {
  if (!Number.isFinite(input.amountMinor) || input.amountMinor <= 0) return "amount";
  if (input.reason.trim().length < 3) return "reason";
  return null;
}

export function balanceOf(input: { floatMinor: number; entries: readonly Pick<PettyEntry, "kind" | "amountMinor">[] }): number {
  return input.entries.reduce(
    (sum, entry) => sum + (entry.kind === "in" ? entry.amountMinor : -entry.amountMinor),
    input.floatMinor,
  );
}

export type PettyTotals = { inMinor: number; outMinor: number; entries: number };

export function pettyTotals(entries: readonly PettyEntry[]): PettyTotals {
  let inMinor = 0;
  let outMinor = 0;

  for (const entry of entries) {
    if (entry.kind === "in") inMinor += entry.amountMinor;
    else outMinor += entry.amountMinor;
  }

  return { inMinor, outMinor, entries: entries.length };
}

export function kindLabelKey(kind: string): string {
  return kind === "in" ? "Cash in" : "Cash out";
}

export function parseBox(raw: Record<string, unknown>): PettyBox {
  return {
    id: String(raw.id ?? ""),
    name: String(raw.name ?? ""),
    floatMinor: Number(raw.float_minor ?? 0),
    isActive: raw.is_active !== false,
    balanceMinor: Number(raw.balance_minor ?? 0),
  };
}

export function parseEntry(raw: Record<string, unknown>): PettyEntry {
  return {
    id: String(raw.id ?? ""),
    boxId: String(raw.box_id ?? ""),
    kind: raw.kind === "in" ? "in" : "out",
    amountMinor: Number(raw.amount_minor ?? 0),
    category: raw.category ? String(raw.category) : null,
    reason: String(raw.reason ?? ""),
    expenseId: raw.expense_id ? String(raw.expense_id) : null,
    occurredOn: String(raw.occurred_on ?? "").slice(0, 10),
    createdAt: String(raw.created_at ?? ""),
  };
}

export function parseEntries(raw: unknown): PettyEntry[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((row) => parseEntry(row as Record<string, unknown>));
}

export function mapPettyError(message: string): string {
  const text = message.toLowerCase();
  if (text.includes("not enough cash")) return "not_enough";
  if (text.includes("reason")) return "reason";
  if (text.includes("amount must be positive")) return "amount";
  if (text.includes("future")) return "future";
  if (text.includes("closed")) return "period_locked";
  if (text.includes("not found")) return "not_found";
  return "failed";
}
