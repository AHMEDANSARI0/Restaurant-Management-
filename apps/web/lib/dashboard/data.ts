/**
 * Phase 16 — owner dashboard ka data layer.
 *
 * Sab kuch ek hi jagah se: aaj ka P&L, kal ka (comparison), gallay ka cash,
 * top items, kam stock, aur "dhyan dein" wali cheezein. Har call best-effort
 * hai — koi bhi query fail ho to dashboard khali card dikhata hai, crash nahi.
 */

import { createAdminClient } from "@/lib/supabase/admin";
import { loadPnl } from "@/lib/expenses/data";
import { loadStock } from "@/lib/inventory/data";
import type { PnlView } from "@/lib/expenses/format";
import { topItems, type AttentionItem } from "@/lib/dashboard/format";

export type DashboardTopItem = { name: string; quantity: number; totalMinor: number };

export type DashboardData = {
  date: string;
  yesterday: string;
  today: PnlView;
  previous: PnlView;
  cashTodayMinor: number;
  cashVarianceMinor: number | null;
  yesterdayClosed: boolean;
  refundsTodayCount: number;
  refundsTodayMinor: number;
  lowStock: Array<{ name: string; stockLabel: string }>;
  top: DashboardTopItem[];
  draftCampaigns: number;
  /** Slow-moving / expiry jaisa kuch nahi — sirf jo upar se bana. */
  attention: AttentionItem[];
  currencyExponent: number;
};

export function shiftDate(date: string, days: number): string {
  const [year, month, day] = date.split("-").map(Number);
  const base = new Date(Date.UTC(year, (month ?? 1) - 1, day ?? 1));
  base.setUTCDate(base.getUTCDate() + days);
  return base.toISOString().slice(0, 10);
}

type OrderIdRow = { id: string };

async function loadCashToday(tenantId: string, branchId: string, date: string): Promise<number> {
  const admin = createAdminClient();

  const { data: orders } = await admin
    .from("orders")
    .select("id")
    .eq("tenant_id", tenantId)
    .eq("branch_id", branchId)
    .eq("business_date", date)
    .neq("status", "voided")
    .limit(2000);

  const ids = ((orders ?? []) as OrderIdRow[]).map((row) => row.id);
  if (ids.length === 0) return 0;

  const { data: payments } = await admin
    .from("order_payments")
    .select("amount_minor, method_code, status")
    .eq("tenant_id", tenantId)
    .eq("method_code", "cash")
    .eq("status", "captured")
    .in("order_id", ids);

  return ((payments ?? []) as Array<{ amount_minor: number | string }>).reduce(
    (sum, row) => sum + Number(row.amount_minor ?? 0),
    0,
  );
}

async function loadTopItemsToday(
  tenantId: string,
  branchId: string,
  date: string,
): Promise<DashboardTopItem[]> {
  const admin = createAdminClient();

  const { data, error } = await admin
    .from("order_items")
    .select("name, quantity_milli, total_minor, orders!inner(branch_id, business_date, status)")
    .eq("tenant_id", tenantId)
    .eq("orders.branch_id", branchId)
    .eq("orders.business_date", date)
    .neq("orders.status", "voided")
    .limit(2000);

  if (error || !data) return [];

  return topItems(
    (data as Array<{ name: string; quantity_milli: number | string; total_minor: number | string }>).map(
      (row) => ({
        name: row.name,
        quantityMilli: Number(row.quantity_milli ?? 0),
        totalMinor: Number(row.total_minor ?? 0),
      }),
    ),
    3,
  );
}

async function loadRefundsToday(
  tenantId: string,
  branchId: string,
  date: string,
): Promise<{ count: number; minor: number }> {
  const admin = createAdminClient();

  const { data } = await admin
    .from("refunds")
    .select("amount_minor, created_at")
    .eq("tenant_id", tenantId)
    .eq("branch_id", branchId)
    .eq("status", "completed")
    .gte("created_at", `${date}T00:00:00`)
    .lte("created_at", `${date}T23:59:59`);

  const rows = (data ?? []) as Array<{ amount_minor: number | string }>;
  return {
    count: rows.length,
    minor: rows.reduce((sum, row) => sum + Number(row.amount_minor ?? 0), 0),
  };
}

async function loadDayClose(
  tenantId: string,
  branchId: string,
  date: string,
): Promise<{ closed: boolean; varianceMinor: number | null }> {
  const admin = createAdminClient();

  const { data } = await admin
    .from("day_closes")
    .select("variance_minor")
    .eq("tenant_id", tenantId)
    .eq("branch_id", branchId)
    .eq("business_date", date)
    .maybeSingle();

  if (!data) return { closed: false, varianceMinor: null };
  return { closed: true, varianceMinor: Number((data as { variance_minor: number | string }).variance_minor ?? 0) };
}

async function loadDraftCampaigns(tenantId: string): Promise<number> {
  const admin = createAdminClient();
  const { count } = await admin
    .from("campaigns")
    .select("id", { count: "exact", head: true })
    .eq("tenant_id", tenantId)
    .eq("status", "draft");
  return count ?? 0;
}

export async function loadOwnerDashboard(input: {
  tenantId: string;
  branchId: string;
  date: string;
  currencyExponent?: number;
}): Promise<DashboardData> {
  const { tenantId, branchId, date } = input;
  const yesterday = shiftDate(date, -1);
  const exponent = input.currencyExponent ?? 2;

  const [today, previous, cashTodayMinor, top, stock, refunds, dayClose, draftCampaigns] =
    await Promise.all([
      loadPnl(branchId, { from: date, to: date }),
      loadPnl(branchId, { from: yesterday, to: yesterday }),
      loadCashToday(tenantId, branchId, date).catch(() => 0),
      loadTopItemsToday(tenantId, branchId, date).catch(() => []),
      loadStock(branchId).catch(() => []),
      loadRefundsToday(tenantId, branchId, date).catch(() => ({ count: 0, minor: 0 })),
      loadDayClose(tenantId, branchId, yesterday).catch(() => ({ closed: true, varianceMinor: null })),
      loadDraftCampaigns(tenantId).catch(() => 0),
    ]);

  const lowStock = stock
    .filter((row) => row.isLow)
    .slice(0, 5)
    .map((row) => ({
      name: row.name,
      stockLabel: `${Math.round(row.stockMilli) / 1000} ${row.unit}`,
    }));

  return {
    date,
    yesterday,
    today,
    previous,
    cashTodayMinor,
    cashVarianceMinor: dayClose.varianceMinor,
    yesterdayClosed: dayClose.closed,
    refundsTodayCount: refunds.count,
    refundsTodayMinor: refunds.minor,
    lowStock,
    top,
    draftCampaigns,
    attention: [],
    currencyExponent: exponent,
  };
}
