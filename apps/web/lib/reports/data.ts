import { createAdminClient } from "@/lib/supabase/admin";
import type { ReportKind, ReportRow } from "@/lib/reports/kinds";
import { parseXz, type XzReport } from "@/lib/reports/xz";

/**
 * Phase 55 — reports ka data layer.
 *
 * Sab numbers SQL functions se aate hain (report_rows / report_reconcile /
 * report_xz / tip_pool_rows). Yahan koi jama (sum) dobara nahi lagaya jata,
 * siwaye UI ke chhote totals ke — aur wo bhi same rows se.
 */

export type ReportQuery = {
  tenantId: string;
  branchId: string | null;
  from: string;
  to: string;
};

function num(value: unknown): number {
  const numeric = typeof value === "number" ? value : Number(value ?? 0);
  return Number.isFinite(numeric) ? Math.round(numeric) : 0;
}

function str(value: unknown): string {
  return typeof value === "string" ? value : value === null || value === undefined ? "" : String(value);
}

export async function loadReportRows(query: ReportQuery, kind: ReportKind): Promise<ReportRow[]> {
  const admin = createAdminClient();
  const { data, error } = await admin.rpc("report_rows", {
    p_tenant: query.tenantId,
    p_branch: query.branchId,
    p_from: query.from,
    p_to: query.to,
    p_kind: kind,
  });
  if (error) throw new Error(error.message);
  return Array.isArray(data) ? (data as ReportRow[]) : [];
}

export type ReconcileSnapshot = {
  ordersCount: number;
  ordersNetMinor: number;
  ordersGrossMinor: number;
  ordersDiscountMinor: number;
  ordersTaxMinor: number;
  ordersTipMinor: number;
  ordersServiceMinor: number;
  itemsGrossMinor: number;
  itemsTaxMinor: number;
  paymentsMinor: number;
  refundsMinor: number;
  expensesMinor: number;
  voidsCount: number;
};

export async function loadReconcile(query: ReportQuery): Promise<ReconcileSnapshot> {
  const admin = createAdminClient();
  const { data, error } = await admin.rpc("report_reconcile", {
    p_tenant: query.tenantId,
    p_branch: query.branchId,
    p_from: query.from,
    p_to: query.to,
  });
  if (error) throw new Error(error.message);

  const payload = (data ?? {}) as Record<string, unknown>;
  return {
    ordersCount: num(payload.orders_count),
    ordersNetMinor: num(payload.orders_net_minor),
    ordersGrossMinor: num(payload.orders_gross_minor),
    ordersDiscountMinor: num(payload.orders_discount_minor),
    ordersTaxMinor: num(payload.orders_tax_minor),
    ordersTipMinor: num(payload.orders_tip_minor),
    ordersServiceMinor: num(payload.orders_service_minor),
    itemsGrossMinor: num(payload.items_gross_minor),
    itemsTaxMinor: num(payload.items_tax_minor),
    paymentsMinor: num(payload.payments_minor),
    refundsMinor: num(payload.refunds_minor),
    expensesMinor: num(payload.expenses_minor),
    voidsCount: num(payload.voids_count),
  };
}

export async function loadXz(input: {
  tenantId: string;
  branchId: string;
  date: string;
  kind: "x" | "z";
}): Promise<XzReport> {
  const admin = createAdminClient();
  const { data, error } = await admin.rpc("report_xz", {
    p_tenant: input.tenantId,
    p_branch: input.branchId,
    p_date: input.date,
    p_kind: input.kind,
  });
  if (error) throw new Error(error.message);
  return parseXz(data);
}

export type TipPoolRow = {
  staffId: string;
  staffName: string;
  role: string;
  orders: number;
  tipMinor: number;
};

export async function loadTipPoolRows(query: ReportQuery): Promise<TipPoolRow[]> {
  const admin = createAdminClient();
  const { data, error } = await admin.rpc("tip_pool_rows", {
    p_tenant: query.tenantId,
    p_branch: query.branchId,
    p_from: query.from,
    p_to: query.to,
  });
  if (error) throw new Error(error.message);

  const rows = Array.isArray(data) ? (data as Record<string, unknown>[]) : [];
  return rows.map((row) => ({
    staffId: str(row.staff_id),
    staffName: str(row.staff_name) || "—",
    role: str(row.staff_role) || "—",
    orders: num(row.orders),
    tipMinor: num(row.tip_minor),
  }));
}

export type LiveBoard = {
  from: string;
  to: string;
  orders: number;
  grossMinor: number;
  discountMinor: number;
  serviceMinor: number;
  taxMinor: number;
  tipMinor: number;
  netMinor: number;
  refundMinor: number;
  avgTicketMinor: number;
  voidsCount: number;
  expensesMinor: number;
  openOrders: number;
  occupiedTables: number;
  payments: { methodCode: string; count: number; amountMinor: number }[];
  hourly: { hour: number; orders: number; netMinor: number }[];
  topItems: { name: string; quantityMilli: number; grossMinor: number }[];
};

/**
 * Live board: ek hi jagah wo sab jo counter par poocha jata hai.
 * openOrders / occupiedTables live tables se aate hain (report ka hissa nahi).
 */
export async function loadLiveBoard(query: ReportQuery): Promise<LiveBoard> {
  const admin = createAdminClient();

  const [summaryRows, paymentRows, hourlyRows, itemRows, reconcile, openOrders, openTables] = await Promise.all([
    loadReportRows(query, "sales_summary"),
    loadReportRows(query, "payments"),
    loadReportRows(query, "hourly"),
    loadReportRows(query, "items"),
    loadReconcile(query),
    admin
      .from("orders")
      .select("id", { count: "exact", head: true })
      .eq("tenant_id", query.tenantId)
      .eq("branch_id", query.branchId ?? "")
      .in("status", ["open", "sent_to_kitchen", "ready", "served"])
      .eq("is_training", false),
    admin
      .from("orders")
      .select("table_label")
      .eq("tenant_id", query.tenantId)
      .eq("branch_id", query.branchId ?? "")
      .in("status", ["open", "sent_to_kitchen", "ready", "served"])
      .eq("is_training", false),
  ]);

  const summary = (summaryRows[0] ?? {}) as Record<string, unknown>;
  const labels = new Set(
    (Array.isArray(openTables.data) ? (openTables.data as { table_label?: string | null }[]) : [])
      .map((row) => row.table_label ?? "")
      .filter((label) => label.length > 0),
  );

  return {
    from: query.from,
    to: query.to,
    orders: num(summary.orders),
    grossMinor: num(summary.gross_minor),
    discountMinor: num(summary.discount_minor),
    serviceMinor: num(summary.service_charge_minor),
    taxMinor: num(summary.tax_minor),
    tipMinor: num(summary.tip_minor),
    netMinor: num(summary.net_minor),
    refundMinor: num(summary.refund_minor),
    avgTicketMinor: num(summary.avg_ticket_minor),
    voidsCount: reconcile.voidsCount,
    expensesMinor: reconcile.expensesMinor,
    openOrders: openOrders.count ?? 0,
    occupiedTables: labels.size,
    payments: paymentRows.map((row) => ({
      methodCode: str(row.method_code),
      count: num(row.count),
      amountMinor: num(row.amount_minor),
    })),
    hourly: hourlyRows.map((row) => ({
      hour: num(row.hour),
      orders: num(row.orders),
      netMinor: num(row.net_minor),
    })),
    topItems: itemRows.slice(0, 8).map((row) => ({
      name: str(row.name),
      quantityMilli: num(row.quantity_milli),
      grossMinor: num(row.gross_minor),
    })),
  };
}
