import { createAdminClient } from "@/lib/supabase/admin";
import { detectAnomalies, detectLateNightDrop, rankAnomalies, type Anomaly, type DailyCounters } from "@/lib/analytics/anomaly";

/**
 * Phase 58 — alerts ka data (server side).
 *
 * Sab kuch wo rows hain jo pehle se mojood hain: orders, order_payments, refunds,
 * cash_shifts, day_closes. Koi naya tracking nahi likha gaya — sirf hisaab.
 *
 * `business_date` branch ki setting se aata hai (din 5 baje badalta hai), is liye
 * "aaj" ka matlab raat 12 baje nahi hota.
 */

export type AlertBoard = {
  businessDate: string;
  counters: DailyCounters;
  anomalies: Anomaly[];
  hourly: Array<{ hour: number; salesMinor: number }>;
};

type OrderRow = {
  id: string;
  status: string;
  total_minor: number | string;
  discount_minor: number | string | null;
  discount_kind: string | null;
  created_at: string;
  source: string;
};

export async function loadAlertBoard(
  tenantId: string,
  branchId: string | null,
  businessDate: string,
): Promise<AlertBoard> {
  const admin = createAdminClient();

  let ordersQuery = admin
    .from("orders")
    .select("id, status, total_minor, discount_minor, discount_kind, created_at, source")
    .eq("tenant_id", tenantId)
    .eq("business_date", businessDate)
    .limit(2000);

  if (branchId) ordersQuery = ordersQuery.eq("branch_id", branchId);

  const { data: ordersData } = await ordersQuery;
  const orders = (ordersData ?? []) as OrderRow[];
  const orderIds = orders.map((row) => row.id);

  const [{ data: refunds }, { data: shifts }, { data: closes }] = await Promise.all([
    orderIds.length
      ? admin
          .from("refunds")
          .select("amount_minor, order_id")
          .eq("tenant_id", tenantId)
          .in("order_id", orderIds)
      : Promise.resolve({ data: [] as Array<{ amount_minor: number; order_id: string }> }),
    admin
      .from("cash_shifts")
      .select("variance_minor, closed_at, status")
      .eq("tenant_id", tenantId)
      .order("opened_at", { ascending: false })
      .limit(20),
    admin
      .from("day_closes")
      .select("variance_minor, business_date")
      .eq("tenant_id", tenantId)
      .eq("business_date", businessDate)
      .limit(5),
  ]);

  const voided = orders.filter((row) => row.status === "voided");
  const live = orders.filter((row) => row.status !== "voided");

  const counters: DailyCounters = {
    ordersCount: live.length,
    voidedOrders: voided.length,
    voidedLines: 0,
    refundCount: (refunds ?? []).length,
    refundMinor: (refunds ?? []).reduce((sum, row) => sum + Number(row.amount_minor ?? 0), 0),
    discountMinor: live.reduce((sum, row) => sum + Number(row.discount_minor ?? 0), 0),
    salesMinor: live.reduce((sum, row) => sum + Number(row.total_minor ?? 0), 0),
    manualDiscounts: live.filter((row) => row.discount_kind === "manual").length,
    noSaleDrawerOpens: 0,
    offlineOrders: live.filter((row) => row.source === "api" || row.source === "phone").length,
  };

  const shiftVariance = (shifts ?? [])
    .filter((row) => row.status === "closed" && row.variance_minor !== null)
    .reduce((sum, row) => sum + Math.abs(Number(row.variance_minor ?? 0)), 0);

  const closeVariance = (closes ?? []).reduce(
    (sum, row) => sum + Number(row.variance_minor ?? 0),
    0,
  );

  const drawerVarianceMinor = (closes ?? []).length > 0 ? closeVariance : shiftVariance;

  const anomalies = rankAnomalies([
    ...detectAnomalies(counters, { drawerVarianceMinor }),
  ]);

  // Ghante ke hisaab se sale (late-night drop ke liye).
  const byHour = new Map<number, number>();
  for (const row of live) {
    const hour = new Date(row.created_at).getHours();
    byHour.set(hour, (byHour.get(hour) ?? 0) + Number(row.total_minor ?? 0));
  }

  const hourly = [...byHour.entries()]
    .map(([hour, salesMinor]) => ({ hour, salesMinor }))
    .sort((a, b) => a.hour - b.hour);

  const lateDrop = detectLateNightDrop(hourly);
  if (lateDrop) anomalies.push(lateDrop);

  return { businessDate, counters, anomalies: rankAnomalies(anomalies), hourly };
}
