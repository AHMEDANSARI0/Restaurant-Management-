import { createAdminClient } from "@/lib/supabase/admin";

export type PublicItem = {
  id: string;
  name: string;
  nameUr: string | null;
  priceMinor: number;
  isWeighed: boolean;
  isAvailable: boolean;
  taxRateId: string | null;
  taxName: string | null;
  taxRateBps: number | null;
  taxInclusive: boolean;
};

export type PublicCategory = { id: string; name: string; items: PublicItem[] };

export type PublicBranch = {
  tenantId: string;
  tenantName: string;
  tenantSlug: string;
  branchId: string;
  branchName: string;
  currency: string;
  currencyExponent: number;
  onlineOrderingEnabled: boolean;
  welcome: string | null;
  categories: PublicCategory[];
};

type BranchInfo = {
  tenant_id: string;
  tenant_name: string;
  tenant_slug: string;
  branch_id: string;
  branch_name: string;
  currency: string;
  online_ordering_enabled: boolean;
  welcome: string | null;
};

type MenuRow = {
  category_id: string;
  category_name: string;
  category_name_ur: string | null;
  category_sort: number;
  item_id: string;
  item_name: string;
  item_name_ur: string | null;
  base_price_minor: number;
  is_weighed: boolean;
  is_available: boolean;
  item_sort: number;
  tax_rate_id: string | null;
  tax_name: string | null;
  tax_rate_bps: number | null;
  tax_inclusive: boolean | null;
};

const EXPONENTS: Record<string, number> = { PKR: 2, SAR: 2, AED: 2, USD: 2, GBP: 2, JPY: 0, KWD: 3 };

export async function loadPublicBranch(token: string): Promise<PublicBranch | null> {
  if (!/^[0-9a-f-]{36}$/i.test(token)) return null;

  const supabase = createAdminClient();
  const { data: info, error } = await supabase.rpc("branch_by_public_token", { p_token: token });
  if (error) return null;

  const row = (Array.isArray(info) ? info[0] : info) as BranchInfo | undefined;
  if (!row) return null;

  const { data: menuRows } = await supabase
    .from("pos_menu")
    .select(
      "category_id, category_name, category_name_ur, category_sort, item_id, item_name, item_name_ur, base_price_minor, is_weighed, is_available, item_sort, tax_rate_id, tax_name, tax_rate_bps, tax_inclusive",
    )
    .eq("tenant_id", row.tenant_id)
    .order("category_sort")
    .order("item_sort");

  const categories = new Map<string, PublicCategory>();

  for (const item of (menuRows ?? []) as MenuRow[]) {
    if (!item.is_available) continue;

    const category = categories.get(item.category_id) ?? {
      id: item.category_id,
      name: item.category_name,
      items: [],
    };

    category.items.push({
      id: item.item_id,
      name: item.item_name,
      nameUr: item.item_name_ur,
      priceMinor: Number(item.base_price_minor),
      isWeighed: item.is_weighed,
      isAvailable: item.is_available,
      taxRateId: item.tax_rate_id,
      taxName: item.tax_name,
      taxRateBps: item.tax_rate_bps,
      taxInclusive: Boolean(item.tax_inclusive),
    });

    categories.set(item.category_id, category);
  }

  return {
    tenantId: row.tenant_id,
    tenantName: row.tenant_name,
    tenantSlug: row.tenant_slug,
    branchId: row.branch_id,
    branchName: row.branch_name,
    currency: row.currency,
    currencyExponent: EXPONENTS[row.currency] ?? 2,
    onlineOrderingEnabled: row.online_ordering_enabled,
    welcome: row.welcome,
    categories: [...categories.values()].filter((category) => category.items.length > 0),
  };
}

export type PublicOrderStatus = {
  orderNumber: number;
  status: string;
  orderType: string;
  tableLabel: string | null;
  currency: string;
  currencyExponent: number;
  totalMinor: number;
  deliveryFeeMinor: number;
  etaMinutes: number | null;
  placedAt: string;
  branchName: string;
  tenantName: string;
  items: { name: string; quantityMilli: number; totalMinor: number }[];
};

export async function loadPublicOrderStatus(token: string): Promise<PublicOrderStatus | null> {
  if (!/^[0-9a-f-]{36}$/i.test(token)) return null;

  const supabase = createAdminClient();
  const { data, error } = await supabase.rpc("public_order_status", { p_token: token });
  if (error || !data) return null;

  const raw = data as {
    order_number: number;
    status: string;
    order_type: string;
    table_label: string | null;
    currency: string;
    currency_exponent: number;
    total_minor: number;
    delivery_fee_minor?: number | null;
    eta_minutes?: number | null;
    placed_at: string;
    branch_name: string;
    tenant_name: string;
    items: { name: string; quantity_milli: number; total_minor: number }[];
  };

  return {
    orderNumber: Number(raw.order_number),
    status: raw.status,
    orderType: raw.order_type,
    tableLabel: raw.table_label,
    currency: raw.currency,
    currencyExponent: raw.currency_exponent,
    totalMinor: Number(raw.total_minor),
    deliveryFeeMinor: Number(raw.delivery_fee_minor ?? 0),
    etaMinutes: raw.eta_minutes === null || raw.eta_minutes === undefined ? null : Number(raw.eta_minutes),
    placedAt: raw.placed_at,
    branchName: raw.branch_name,
    tenantName: raw.tenant_name,
    items: (raw.items ?? []).map((item) => ({
      name: item.name,
      quantityMilli: Number(item.quantity_milli),
      totalMinor: Number(item.total_minor),
    })),
  };
}
