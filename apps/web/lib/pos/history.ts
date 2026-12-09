import { CURRENCIES, type CurrencyCode } from "@restaurant/money";
import { createAdminClient } from "@/lib/supabase/admin";
import type { HistoryFilters } from "@/lib/pos/send-rules";
import { orderNumberFromQuery } from "@/lib/pos/send-rules";

/**
 * Phase 52 — order history ka data layer.
 *
 * Search: order number (#104 / ORD-104), table label, customer name, phone, amount,
 * date range aur order type. Training orders default mein chhup jate hain.
 * Har row ke sath paid/refund numbers aise hain jaise ledger mein hain — koi naya
 * hisaab yahan nahi banta.
 */

export type HistoryRow = {
  id: string;
  orderNumber: number;
  businessDate: string;
  orderType: string;
  status: string;
  tableLabel: string | null;
  customerName: string | null;
  customerPhone: string | null;
  totalMinor: number;
  paidMinor: number;
  refundedMinor: number;
  isTraining: boolean;
  createdAt: string;
};

type OrderRow = {
  id: string;
  order_number: number;
  business_date: string;
  order_type: string;
  status: string;
  table_label: string | null;
  customer_name: string | null;
  customer_phone: string | null;
  total_minor: number;
  is_training: boolean | null;
  created_at: string;
};

export async function searchOrders(input: {
  tenantId: string;
  filters: HistoryFilters;
}): Promise<HistoryRow[]> {
  const admin = createAdminClient();
  const { filters } = input;

  let query = admin
    .from("orders")
    .select(
      "id, order_number, business_date, order_type, status, table_label, customer_name, customer_phone, total_minor, is_training, created_at",
    )
    .eq("tenant_id", input.tenantId)
    .order("created_at", { ascending: false })
    .limit(filters.limit);

  if (!filters.includeTraining) query = query.eq("is_training", false);
  if (filters.from) query = query.gte("business_date", filters.from);
  if (filters.to) query = query.lte("business_date", filters.to);
  if (filters.orderType !== "all") query = query.eq("order_type", filters.orderType);
  if (filters.status !== "all") query = query.eq("status", filters.status);
  if (filters.cursor) query = query.lt("created_at", filters.cursor);

  const number = filters.query ? orderNumberFromQuery(filters.query) : null;
  if (number !== null) {
    query = query.eq("order_number", number);
  } else if (filters.query) {
    const needle = filters.query.replace(/[%,()]/g, " ").trim();
    if (needle) {
      const asAmount = Number(needle);
      const amountMinor = Number.isFinite(asAmount) && asAmount > 0 ? Math.round(asAmount * 100) : null;
      const orParts = [
        `customer_name.ilike.%${needle}%`,
        `customer_phone.ilike.%${needle}%`,
        `table_label.ilike.%${needle}%`,
      ];
      if (amountMinor !== null) orParts.push(`total_minor.eq.${amountMinor}`);
      query = query.or(orParts.join(","));
    }
  }

  const { data, error } = await query;
  if (error) throw new Error(error.message);

  const rows = (data ?? []) as OrderRow[];
  if (rows.length === 0) return [];

  const ids = rows.map((row) => row.id);
  const [payments, refunds] = await Promise.all([
    admin
      .from("order_payments")
      .select("order_id, amount_minor")
      .eq("tenant_id", input.tenantId)
      .eq("status", "captured")
      .in("order_id", ids),
    admin
      .from("refunds")
      .select("order_id, amount_minor")
      .eq("tenant_id", input.tenantId)
      .eq("status", "completed")
      .in("order_id", ids),
  ]);

  const paid = new Map<string, number>();
  for (const row of (payments.data ?? []) as { order_id: string; amount_minor: number }[]) {
    paid.set(row.order_id, (paid.get(row.order_id) ?? 0) + Number(row.amount_minor));
  }
  const refunded = new Map<string, number>();
  for (const row of (refunds.data ?? []) as { order_id: string; amount_minor: number }[]) {
    refunded.set(row.order_id, (refunded.get(row.order_id) ?? 0) + Number(row.amount_minor));
  }

  return rows.map((row) => ({
    id: row.id,
    orderNumber: row.order_number,
    businessDate: row.business_date,
    orderType: row.order_type,
    status: row.status,
    tableLabel: row.table_label,
    customerName: row.customer_name,
    customerPhone: row.customer_phone,
    totalMinor: Number(row.total_minor),
    paidMinor: paid.get(row.id) ?? 0,
    refundedMinor: refunded.get(row.id) ?? 0,
    isTraining: Boolean(row.is_training),
    createdAt: row.created_at,
  }));
}

/** Second display ke liye live order — sirf khula order, sirf jitna dikhana hai. */
export type DisplayLine = { name: string; quantityMilli: number; totalMinor: number };

export type DisplayState = {
  orderNumber: number | null;
  status: string;
  lines: DisplayLine[];
  totalMinor: number;
  updatedAt: string | null;
  currency: { code: string; symbol: string; exponent: number };
  displayDecimals: number;
};

export async function loadDisplayOrder(tenantId: string): Promise<DisplayState> {
  const admin = createAdminClient();
  const { data } = await admin
    .from("orders")
    .select("id, order_number, status, total_minor, created_at")
    .eq("tenant_id", tenantId)
    .eq("is_training", false)
    .in("status", ["open", "sent_to_kitchen", "ready", "served"])
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  const { data: settingsRow } = await admin
    .from("settings")
    .select("key, value")
    .eq("tenant_id", tenantId)
    .eq("scope", "tenant")
    .eq("scope_id", "")
    .in("key", ["currency", "display_decimals"]);

  const settingsMap = new Map(
    ((settingsRow ?? []) as { key: string; value: unknown }[]).map((row) => [row.key, row.value]),
  );
  const currencyCode =
    typeof settingsMap.get("currency") === "string" ? (settingsMap.get("currency") as string) : "PKR";
  const currency = CURRENCIES[currencyCode as CurrencyCode] ?? CURRENCIES.PKR;
  const rawDecimals = settingsMap.get("display_decimals");
  const displayDecimals =
    typeof rawDecimals === "number" && Number.isFinite(rawDecimals) ? Math.min(3, Math.max(0, rawDecimals)) : 0;

  const base = {
    currency: { code: currency.code, symbol: currency.symbol, exponent: currency.exponent },
    displayDecimals,
  };

  if (!data) {
    return { orderNumber: null, status: "idle", lines: [], totalMinor: 0, updatedAt: null, ...base };
  }

  const order = data as { id: string; order_number: number; status: string; total_minor: number; created_at: string };
  const { data: items } = await admin
    .from("order_items")
    .select("name, quantity_milli, total_minor, line_no")
    .eq("tenant_id", tenantId)
    .eq("order_id", order.id)
    .order("line_no", { ascending: true });

  return {
    orderNumber: order.order_number,
    status: order.status,
    lines: ((items ?? []) as { name: string; quantity_milli: number; total_minor: number }[]).map((item) => ({
      name: item.name,
      quantityMilli: Number(item.quantity_milli),
      totalMinor: Number(item.total_minor),
    })),
    totalMinor: Number(order.total_minor),
    updatedAt: order.created_at,
    ...base,
  };
}
