import { createAdminClient } from "@/lib/supabase/admin";
import { toPnlView, type DateRange, type PnlView } from "./format";

export type ExpenseRow = {
  id: string;
  category: string;
  amountMinor: number;
  spentOn: string;
  paidVia: string;
  vendor: string | null;
  note: string | null;
  status: string;
  voidReason: string | null;
  createdAt: string;
};

type ExpenseDbRow = {
  id: string;
  category: string;
  amount_minor: number;
  spent_on: string;
  paid_via: string;
  vendor: string | null;
  note: string | null;
  status: string;
  void_reason: string | null;
  created_at: string;
};

/** Branch ke expenses (period ke andar), naye pehle. */
export async function loadExpenses(
  tenantId: string,
  branchId: string,
  range: DateRange,
  limit = 200,
): Promise<ExpenseRow[]> {
  const admin = createAdminClient();
  const { data, error } = await admin
    .from("expenses")
    .select("id, category, amount_minor, spent_on, paid_via, vendor, note, status, void_reason, created_at")
    .eq("tenant_id", tenantId)
    .eq("branch_id", branchId)
    .gte("spent_on", range.from)
    .lte("spent_on", range.to)
    .order("spent_on", { ascending: false })
    .order("created_at", { ascending: false })
    .limit(limit);

  if (error) {
    console.error("loadExpenses failed", error.message);
    return [];
  }

  return ((data ?? []) as ExpenseDbRow[]).map((row) => ({
    id: row.id,
    category: row.category,
    amountMinor: Number(row.amount_minor),
    spentOn: row.spent_on,
    paidVia: row.paid_via,
    vendor: row.vendor,
    note: row.note,
    status: row.status,
    voidReason: row.void_reason,
    createdAt: row.created_at,
  }));
}

/** Profit & loss report (RPC) — period ke liye. */
export async function loadPnl(branchId: string, range: DateRange): Promise<PnlView> {
  const admin = createAdminClient();
  const { data, error } = await admin.rpc("profit_and_loss", {
    p_branch: branchId,
    p_from: range.from,
    p_to: range.to,
  });

  if (error) {
    console.error("profit_and_loss failed", error.message);
    return toPnlView({
      branch_id: branchId,
      from: range.from,
      to: range.to,
    });
  }

  return toPnlView(data);
}

/** Posted expenses ka total (list ke header ke liye). */
export function expensesTotal(rows: ExpenseRow[]): number {
  return rows.filter((row) => row.status === "posted").reduce((sum, row) => sum + row.amountMinor, 0);
}
