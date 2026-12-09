import { createAdminClient } from "@/lib/supabase/admin";
import { parsePl, type PlSummary } from "@/lib/ledger/pl";

export { parsePl } from "@/lib/ledger/pl";
export type { PlLine, PlLineKey, PlSummary } from "@/lib/ledger/pl";

/**
 * Phase 55 — ledger se padhna (reports ka P&L isi se aata hai).
 *
 * Journal hi sach hai: revenue, discount, refund, COGS aur expense sab
 * journal_lines se nikalte hain. Koi number yahan dobara nahi banaya jata —
 * SQL function `ledger_pl` jama karta hai, ye sirf type/parse karta hai.
 */

export async function loadPl(input: {
  tenantId: string;
  branchId: string | null;
  from: string;
  to: string;
}): Promise<PlSummary> {
  const admin = createAdminClient();
  const { data, error } = await admin.rpc("ledger_pl", {
    p_tenant: input.tenantId,
    p_branch: input.branchId,
    p_from: input.from,
    p_to: input.to,
  });
  if (error) throw new Error(error.message);
  return parsePl(data);
}

/** Band din (day close ya closed accounting period) — correction aaj ki date par jayegi. */
export async function isDayLocked(input: {
  tenantId: string;
  branchId: string | null;
  date: string;
}): Promise<boolean> {
  const admin = createAdminClient();
  const { data, error } = await admin.rpc("ledger_day_locked", {
    p_tenant: input.tenantId,
    p_branch: input.branchId,
    p_date: input.date,
  });
  if (error) throw new Error(error.message);
  return data === true;
}
