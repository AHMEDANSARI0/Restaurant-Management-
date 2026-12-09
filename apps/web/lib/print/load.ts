import { CURRENCIES, type Currency, type CurrencyCode } from "@restaurant/money";
import { createAdminClient } from "@/lib/supabase/admin";
import type { DocumentBranding, PrintLine, PrintOrder, PrintPayment } from "@/lib/print/documents";

export type OrderDocument = {
  order: PrintOrder;
  branding: DocumentBranding;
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
  notes: string | null;
  created_at: string;
  currency: string;
  currency_exponent: number;
  tax_mode: "inclusive" | "exclusive";
  subtotal_minor: number;
  discount_minor: number;
  service_charge_minor: number;
  tax_minor: number;
  tip_minor: number;
  rounding_minor: number;
  total_minor: number;
  tax_breakdown: { name: string; rateBps: number; taxMinor: number }[];
  discount_code: string | null;
  discount_kind: string | null;
  discount_reason: string | null;
};

export async function loadOrderDocument(
  tenantId: string,
  orderId: string,
): Promise<OrderDocument | null> {
  const supabase = createAdminClient();

  const { data: order } = await supabase
    .from("orders")
    .select(
      "id, order_number, business_date, order_type, status, table_label, customer_name, customer_phone, notes, created_at, currency, currency_exponent, tax_mode, subtotal_minor, discount_minor, service_charge_minor, tax_minor, tip_minor, rounding_minor, total_minor, tax_breakdown, discount_code, discount_kind, discount_reason",
    )
    .eq("tenant_id", tenantId)
    .eq("id", orderId)
    .maybeSingle<OrderRow>();

  if (!order) return null;

  const [{ data: lines }, { data: tenant }, { data: branch }, { data: settings }] = await Promise.all([
    supabase
      .from("order_items")
      .select("id, name, name_ur, quantity_milli, unit_price_minor, total_minor, tax_minor, notes, line_no")
      .eq("tenant_id", tenantId)
      .eq("order_id", orderId)
      .order("line_no"),
    supabase.from("tenants").select("name").eq("id", tenantId).maybeSingle(),
    supabase
      .from("branches")
      .select("name")
      .eq("tenant_id", tenantId)
      .eq("id", (await orderBranch(tenantId, orderId)) ?? "")
      .maybeSingle(),
    supabase.from("settings").select("key, value").eq("tenant_id", tenantId).eq("scope", "tenant"),
  ]);

  const { data: paymentRows } = await supabase
    .from("order_payments")
    .select("method_code, amount_minor, tendered_minor, change_minor, status, created_at")
    .eq("tenant_id", tenantId)
    .eq("order_id", orderId)
    .eq("status", "captured")
    .order("created_at");

  const methodNames = new Map<string, string>();
  const { data: methodRows } = await supabase
    .from("payment_methods")
    .select("code, name")
    .eq("tenant_id", tenantId);
  for (const row of methodRows ?? []) methodNames.set(row.code as string, row.name as string);

  const payments: PrintPayment[] = (paymentRows ?? []).map((row) => ({
    methodName: methodNames.get(row.method_code as string) ?? String(row.method_code),
    amountMinor: Number(row.amount_minor),
    tenderedMinor: row.tendered_minor === null ? null : Number(row.tendered_minor),
    changeMinor: Number(row.change_minor ?? 0),
  }));
  const paidMinor = payments.reduce((sum, payment) => sum + payment.amountMinor, 0);

  const { data: refundRows } = await supabase
    .from("refunds")
    .select("amount_minor, status")
    .eq("tenant_id", tenantId)
    .eq("order_id", orderId)
    .eq("status", "completed");

  const refundedMinor = (refundRows ?? []).reduce(
    (sum, row) => sum + Number(row.amount_minor),
    0,
  );

  const modifierRows = await supabase
    .from("order_item_modifiers")
    .select("order_item_id, name, price_delta_minor, quantity")
    .eq("tenant_id", tenantId)
    .in(
      "order_item_id",
      (lines ?? []).map((line) => line.id as string),
    );

  const modifiersByLine = new Map<string, { name: string; priceDeltaMinor: number; quantity: number }[]>();
  for (const row of modifierRows.data ?? []) {
    const list = modifiersByLine.get(row.order_item_id as string) ?? [];
    list.push({
      name: row.name as string,
      priceDeltaMinor: Number(row.price_delta_minor),
      quantity: Number(row.quantity),
    });
    modifiersByLine.set(row.order_item_id as string, list);
  }

  const settingsMap = new Map<string, unknown>();
  for (const row of settings ?? []) settingsMap.set(row.key as string, row.value);

  const currency =
    order.currency in CURRENCIES ? CURRENCIES[order.currency as CurrencyCode] : CURRENCIES.PKR;
  const displayDecimals = Math.min(
    Math.max(0, Math.trunc(Number(settingsMap.get("display_decimals") ?? 0))),
    order.currency_exponent,
  );

  const printLines: PrintLine[] = (lines ?? []).map((line) => ({
    name: line.name as string,
    nameUr: (line.name_ur as string | null) ?? null,
    quantityMilli: Number(line.quantity_milli),
    unitPriceMinor: Number(line.unit_price_minor),
    totalMinor: Number(line.total_minor),
    taxMinor: Number(line.tax_minor),
    notes: (line.notes as string | null) ?? null,
    modifiers: modifiersByLine.get(line.id as string) ?? [],
  }));

  const effectiveCurrency: Currency = { ...currency, exponent: order.currency_exponent };

  return {
    order: {
      orderNumber: Number(order.order_number),
      businessDate: order.business_date,
      orderType: order.order_type,
      status: order.status,
      tableLabel: order.table_label,
      customerName: order.customer_name,
      customerPhone: order.customer_phone,
      notes: order.notes,
      createdAt: order.created_at,
      currency: effectiveCurrency,
      currencyExponent: order.currency_exponent,
      taxMode: order.tax_mode,
      subtotalMinor: Number(order.subtotal_minor),
      discountMinor: Number(order.discount_minor),
      serviceChargeMinor: Number(order.service_charge_minor),
      taxMinor: Number(order.tax_minor),
      tipMinor: Number(order.tip_minor),
      roundingMinor: Number(order.rounding_minor),
      totalMinor: Number(order.total_minor),
      taxBreakdown: Array.isArray(order.tax_breakdown) ? order.tax_breakdown : [],
      discountCode: order.discount_code,
      discountKind: (order.discount_kind as "coupon" | "manual" | null) ?? null,
      discountReason: order.discount_reason,
      lines: printLines,
      payments,
      paidMinor,
      refundedMinor,
    },
    branding: {
      tenantName: (tenant?.name as string | undefined) ?? "Restaurant",
      branchName: (branch?.name as string | undefined) ?? (tenant?.name as string | undefined) ?? "Restaurant",
      header: String(settingsMap.get("receipt_header") ?? ""),
      footer: String(settingsMap.get("receipt_footer") ?? ""),
      displayDecimals,
    },
  };
}

async function orderBranch(tenantId: string, orderId: string): Promise<string | null> {
  const supabase = createAdminClient();
  const { data } = await supabase
    .from("orders")
    .select("branch_id")
    .eq("tenant_id", tenantId)
    .eq("id", orderId)
    .maybeSingle();
  return (data?.branch_id as string | undefined) ?? null;
}
