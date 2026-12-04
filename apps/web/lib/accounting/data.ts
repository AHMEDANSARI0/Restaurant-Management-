import { createAdminClient } from "@/lib/supabase/admin";
import { parseLedgerRow, type LedgerRow } from "@/lib/accounting/ledger";

export type PeriodRow = {
  id: string;
  periodStart: string;
  periodEnd: string;
  status: string;
  note: string | null;
  closedAt: string;
  reopenReason: string | null;
  reopenedAt: string | null;
};

type PeriodDbRow = {
  id: string;
  period_start: string;
  period_end: string;
  status: string;
  note: string | null;
  closed_at: string;
  reopen_reason: string | null;
  reopened_at: string | null;
};

export async function loadPeriods(tenantId: string, limit = 12): Promise<PeriodRow[]> {
  const admin = createAdminClient();
  const { data, error } = await admin
    .from("accounting_periods")
    .select("id, period_start, period_end, status, note, closed_at, reopen_reason, reopened_at")
    .eq("tenant_id", tenantId)
    .order("period_start", { ascending: false })
    .limit(limit);

  if (error) {
    console.error("loadPeriods failed", error.message);
    return [];
  }

  return ((data ?? []) as PeriodDbRow[]).map((row) => ({
    id: row.id,
    periodStart: row.period_start,
    periodEnd: row.period_end,
    status: row.status,
    note: row.note,
    closedAt: row.closed_at,
    reopenReason: row.reopen_reason,
    reopenedAt: row.reopened_at,
  }));
}

export async function loadLedger(
  tenantId: string,
  branchId: string,
  from: string,
  to: string,
): Promise<LedgerRow[]> {
  const admin = createAdminClient();
  const { data, error } = await admin.rpc("ledger_rows", {
    p_tenant: tenantId,
    p_branch: branchId,
    p_from: from,
    p_to: to,
  });

  if (error || !data) {
    if (error) console.error("loadLedger failed", error.message);
    return [];
  }

  return (data as Record<string, unknown>[]).map(parseLedgerRow);
}

export async function lockPeriod(input: {
  tenantId: string;
  start: string;
  end: string;
  note?: string | null;
  closedBy?: string | null;
}): Promise<{ ok: true; periodId: string; idempotent: boolean } | { ok: false; error: string }> {
  const admin = createAdminClient();
  const { data, error } = await admin.rpc("period_lock", {
    p: {
      tenant_id: input.tenantId,
      period_start: input.start,
      period_end: input.end,
      note: input.note ?? null,
      closed_by: input.closedBy ?? null,
    },
  });

  if (error) return { ok: false, error: mapPeriodError(error.message) };

  const raw = data as { period_id: string; idempotent: boolean };
  return { ok: true, periodId: raw.period_id, idempotent: Boolean(raw.idempotent) };
}

export async function unlockPeriod(input: {
  tenantId: string;
  periodId: string;
  reason: string;
  reopenedBy?: string | null;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  const admin = createAdminClient();
  const { error } = await admin.rpc("period_unlock", {
    p: {
      tenant_id: input.tenantId,
      period_id: input.periodId,
      reason: input.reason,
      reopened_by: input.reopenedBy ?? null,
    },
  });

  if (error) return { ok: false, error: mapPeriodError(error.message) };
  return { ok: true };
}

export function mapPeriodError(message: string): string {
  const text = message.toLowerCase();
  if (text.includes("period dates are required")) return "dates";
  if (text.includes("cannot end in the future")) return "future";
  if (text.includes("cannot be before its start")) return "order";
  if (text.includes("longer than 400")) return "too_long";
  if (text.includes("overlap")) return "overlap";
  if (text.includes("already open")) return "already_open";
  if (text.includes("reason is required")) return "reason";
  if (text.includes("period not found")) return "missing";
  if (text.includes("period for") && text.includes("is closed")) return "locked";
  if (text.includes("tenant not found")) return "no_tenant";
  return "failed";
}
