import { createAdminClient } from "@/lib/supabase/admin";
import type { Shift } from "@/components/pos/shift-panel";

type Summary = {
  shift_id: string;
  status: string;
  opened_at: string;
  closed_at: string | null;
  opening_float_minor: number;
  expected_minor: number;
  counted_minor: number | null;
  variance_minor: number | null;
  order_count: number;
  cash_collected_minor: number;
  collected_minor: number;
  refund_minor: number;
  payments: { method_code: string; method_name: string; amount_minor: number; count: number }[];
  refunds: { method_code: string; method_name: string; amount_minor: number; count: number }[];
};

/**
 * Blind count: jab tak shift khula hai, drawer ka expected figure staff ko nahi dikhna chahiye —
 * warna count system ke mutabiq "theek" kar diya jata hai aur farq chhup jata hai.
 * Close hone ke baad hi figure wapas aata hai.
 */
export function blindExpectedMinor(status: string, expectedMinor: number): number | null {
  return status === "open" ? null : expectedMinor;
}

export async function loadShiftSummary(
  tenantId: string,
  branchId: string,
  shiftId?: string,
): Promise<Shift | null> {
  const admin = createAdminClient();

  let target = shiftId;
  if (!target) {
    const { data: open } = await admin
      .from("cash_shifts")
      .select("id")
      .eq("tenant_id", tenantId)
      .eq("branch_id", branchId)
      .eq("status", "open")
      .maybeSingle();

    target = (open?.id as string | undefined) ?? undefined;

    if (!target) {
      const { data: last } = await admin
        .from("cash_shifts")
        .select("id")
        .eq("tenant_id", tenantId)
        .eq("branch_id", branchId)
        .order("opened_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      target = (last?.id as string | undefined) ?? undefined;
    }
  }

  if (!target) return null;

  const { data, error } = await admin.rpc("shift_summary", { p_shift: target });
  if (error || !data) return null;

  const summary = data as Summary;

  return {
    id: summary.shift_id,
    status: summary.status,
    openedAt: summary.opened_at,
    closedAt: summary.closed_at,
    openingFloatMinor: Number(summary.opening_float_minor),
    expectedMinor: blindExpectedMinor(summary.status, Number(summary.expected_minor)),
    countedMinor: summary.counted_minor === null ? null : Number(summary.counted_minor),
    varianceMinor: summary.variance_minor === null ? null : Number(summary.variance_minor),
    collectedMinor: Number(summary.collected_minor),
    cashCollectedMinor: Number(summary.cash_collected_minor),
    refundMinor: Number(summary.refund_minor),
    orderCount: Number(summary.order_count),
    payments: summary.payments ?? [],
    refunds: summary.refunds ?? [],
  };
}
