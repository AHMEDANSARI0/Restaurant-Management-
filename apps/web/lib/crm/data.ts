import { createAdminClient } from "@/lib/supabase/admin";

export type CustomerRow = {
  customerId: string;
  name: string;
  phone: string;
  points: number;
  ordersCount: number;
  lifetimeSpendMinor: number;
  lastOrderAt: string | null;
  daysSinceLast: number | null;
  tier: string;
  segment: string;
  isOptedIn: boolean;
  tags: string[];
};

export type LoyaltyConfig = {
  isEnabled: boolean;
  earnPointsPer100: number;
  pointValueMinor: number;
  minRedeemPoints: number;
  tierSilverSpendMinor: number;
  tierGoldSpendMinor: number;
};

export type CustomerProfile = {
  customer: {
    id: string;
    phone: string;
    name: string | null;
    email: string | null;
    notes: string | null;
    tags: string[];
    points: number;
    ordersCount: number;
    lifetimeSpendMinor: number;
    isOptedIn: boolean;
    birthday: string | null;
    createdAt: string;
  };
  orders: Array<{
    orderId: string;
    orderNumber: number;
    businessDate: string;
    status: string;
    source: string;
    totalMinor: number;
    createdAt: string;
  }>;
  pointsLedger: Array<{ id: string; kind: string; points: number; note: string | null; createdAt: string }>;
  vouchers: Array<{
    id: string;
    code: string;
    amountMinor: number;
    status: string;
    expiresAt: string | null;
    createdAt: string;
  }>;
};

export type LedgerRow = {
  id: string;
  customerName: string;
  kind: string;
  points: number;
  note: string | null;
  createdAt: string;
};

export async function loadCustomers(tenantId: string, search?: string): Promise<CustomerRow[]> {
  const admin = createAdminClient();
  const { data } = await admin.rpc("crm_customers", { p_tenant: tenantId, p_search: search ?? null });
  if (!Array.isArray(data)) return [];

  return (data as Array<Record<string, unknown>>).map((row) => ({
    customerId: String(row.customer_id),
    name: String(row.name ?? "Guest"),
    phone: String(row.phone),
    points: Number(row.points ?? 0),
    ordersCount: Number(row.orders_count ?? 0),
    lifetimeSpendMinor: Number(row.lifetime_spend_minor ?? 0),
    lastOrderAt: row.last_order_at ? String(row.last_order_at) : null,
    daysSinceLast: row.days_since_last === null || row.days_since_last === undefined ? null : Number(row.days_since_last),
    tier: String(row.tier ?? "bronze"),
    segment: String(row.segment ?? "new"),
    isOptedIn: Boolean(row.is_opted_in),
    tags: Array.isArray(row.tags) ? (row.tags as string[]) : [],
  }));
}

export async function loadLoyaltyConfig(tenantId: string): Promise<LoyaltyConfig> {
  const admin = createAdminClient();
  const { data } = await admin
    .from("loyalty_configs")
    .select("is_enabled, earn_points_per_100, point_value_minor, min_redeem_points, tier_silver_spend_minor, tier_gold_spend_minor")
    .eq("tenant_id", tenantId)
    .maybeSingle();

  return {
    isEnabled: data?.is_enabled ?? true,
    earnPointsPer100: Number(data?.earn_points_per_100 ?? 1),
    pointValueMinor: Number(data?.point_value_minor ?? 100),
    minRedeemPoints: Number(data?.min_redeem_points ?? 100),
    tierSilverSpendMinor: Number(data?.tier_silver_spend_minor ?? 500000),
    tierGoldSpendMinor: Number(data?.tier_gold_spend_minor ?? 2000000),
  };
}

export async function loadCustomerProfile(customerId: string): Promise<CustomerProfile | null> {
  const admin = createAdminClient();
  const { data } = await admin.rpc("crm_customer_profile", { p_customer: customerId });
  if (!data || typeof data !== "object") return null;

  const raw = data as Record<string, unknown>;
  const customer = (raw.customer ?? {}) as Record<string, unknown>;

  return {
    customer: {
      id: String(customer.id ?? customerId),
      phone: String(customer.phone ?? ""),
      name: (customer.name as string | null) ?? null,
      email: (customer.email as string | null) ?? null,
      notes: (customer.notes as string | null) ?? null,
      tags: Array.isArray(customer.tags) ? (customer.tags as string[]) : [],
      points: Number(customer.points ?? 0),
      ordersCount: Number(customer.orders_count ?? 0),
      lifetimeSpendMinor: Number(customer.lifetime_spend_minor ?? 0),
      isOptedIn: Boolean(customer.is_opted_in),
      birthday: (customer.birthday as string | null) ?? null,
      createdAt: String(customer.created_at ?? ""),
    },
    orders: ((raw.orders ?? []) as Array<Record<string, unknown>>).map((row) => ({
      orderId: String(row.order_id),
      orderNumber: Number(row.order_number ?? 0),
      businessDate: String(row.business_date ?? ""),
      status: String(row.status ?? ""),
      source: String(row.source ?? ""),
      totalMinor: Number(row.total_minor ?? 0),
      createdAt: String(row.created_at ?? ""),
    })),
    pointsLedger: ((raw.points_ledger ?? []) as Array<Record<string, unknown>>).map((row) => ({
      id: String(row.id),
      kind: String(row.kind ?? ""),
      points: Number(row.points ?? 0),
      note: (row.note as string | null) ?? null,
      createdAt: String(row.created_at ?? ""),
    })),
    vouchers: ((raw.vouchers ?? []) as Array<Record<string, unknown>>).map((row) => ({
      id: String(row.id),
      code: String(row.code ?? ""),
      amountMinor: Number(row.amount_minor ?? 0),
      status: String(row.status ?? "active"),
      expiresAt: (row.expires_at as string | null) ?? null,
      createdAt: String(row.created_at ?? ""),
    })),
  };
}

export async function loadRecentLedger(tenantId: string, limit = 15): Promise<LedgerRow[]> {
  const admin = createAdminClient();
  const { data } = await admin
    .from("loyalty_ledger")
    .select("id, kind, points, note, created_at, customers (name, phone)")
    .eq("tenant_id", tenantId)
    .order("created_at", { ascending: false })
    .limit(limit);

  if (!Array.isArray(data)) return [];

  return (data as Array<Record<string, unknown>>).map((row) => {
    const customer = (Array.isArray(row.customers) ? row.customers[0] : row.customers) as
      | { name: string | null; phone: string }
      | undefined;
    return {
      id: String(row.id),
      customerName: customer?.name ?? customer?.phone ?? "Guest",
      kind: String(row.kind),
      points: Number(row.points ?? 0),
      note: (row.note as string | null) ?? null,
      createdAt: String(row.created_at ?? ""),
    };
  });
}

export async function loadOwnerSummary(branchId: string, date: string): Promise<import("./format").DailySummary | null> {
  const admin = createAdminClient();
  const { data } = await admin.rpc("owner_daily_summary", { p_branch: branchId, p_date: date });
  if (!data || typeof data !== "object") return null;

  const raw = data as Record<string, unknown>;
  return {
    date: String(raw.date ?? date),
    orders: Number(raw.orders ?? 0),
    voidedOrders: Number(raw.voided_orders ?? 0),
    voidedValueMinor: Number(raw.voided_value_minor ?? 0),
    salesMinor: Number(raw.sales_minor ?? 0),
    discountMinor: Number(raw.discount_minor ?? 0),
    averageTicketMinor: Number(raw.average_ticket_minor ?? 0),
    paidMinor: Number(raw.paid_minor ?? 0),
    byMethod: (raw.by_method ?? {}) as Record<string, number>,
    qrOrders: Number(raw.qr_orders ?? 0),
    posOrders: Number(raw.pos_orders ?? 0),
    topItems: ((raw.top_items ?? []) as Array<Record<string, unknown>>).map((item) => ({
      name: String(item.name ?? ""),
      qtyMilli: Number(item.qty_milli ?? 0),
      amountMinor: Number(item.amount_minor ?? 0),
    })),
    newCustomers: Number(raw.new_customers ?? 0),
    pointsEarned: Number(raw.points_earned ?? 0),
    pointsRedeemed: Number(raw.points_redeemed ?? 0),
    lowStockItems: Number(raw.low_stock_items ?? 0),
  };
}
