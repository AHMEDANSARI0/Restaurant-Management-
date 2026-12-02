import { createAdminClient } from "@/lib/supabase/admin";
import type { MenuPricingRow } from "@/lib/pos/pricing";

export type PosMenuItem = {
  id: string;
  name: string;
  nameUr: string | null;
  sku: string | null;
  priceMinor: number;
  isWeighed: boolean;
  isAvailable: boolean;
  taxRateId: string | null;
  taxName: string | null;
  taxRateBps: number | null;
  taxInclusive: boolean;
};

export type PosMenuCategory = {
  id: string;
  name: string;
  nameUr: string | null;
  items: PosMenuItem[];
};

export type PosModifierOption = {
  id: string;
  name: string;
  priceDeltaMinor: number;
};

export type PosModifierGroup = {
  id: string;
  name: string;
  minSelect: number;
  maxSelect: number;
  isRequired: boolean;
  options: PosModifierOption[];
  itemIds: string[];
};

export type PosMenu = {
  categories: PosMenuCategory[];
  modifierGroups: PosModifierGroup[];
  pricing: MenuPricingRow[];
};

type MenuRow = {
  category_id: string;
  category_name: string;
  category_name_ur: string | null;
  category_sort: number;
  item_id: string;
  item_name: string;
  item_name_ur: string | null;
  sku: string | null;
  base_price_minor: number;
  is_weighed: boolean;
  is_available: boolean;
  item_sort: number;
  tax_rate_id: string | null;
  tax_name: string | null;
  tax_rate_bps: number | null;
  tax_inclusive: boolean | null;
};

export async function loadPosMenu(tenantId: string): Promise<PosMenu> {
  const supabase = createAdminClient();

  const [{ data: rows }, { data: groups }, { data: options }, { data: links }] = await Promise.all([
    supabase
      .from("pos_menu")
      .select(
        "category_id, category_name, category_name_ur, category_sort, item_id, item_name, item_name_ur, sku, base_price_minor, is_weighed, is_available, item_sort, tax_rate_id, tax_name, tax_rate_bps, tax_inclusive",
      )
      .eq("tenant_id", tenantId)
      .order("category_sort")
      .order("item_sort"),
    supabase
      .from("modifier_groups")
      .select("id, name, min_select, max_select, is_required")
      .eq("tenant_id", tenantId)
      .eq("is_active", true),
    supabase
      .from("modifier_options")
      .select("id, group_id, name, price_delta_minor, sort_order")
      .eq("tenant_id", tenantId)
      .eq("is_available", true)
      .order("sort_order"),
    supabase.from("item_modifier_groups").select("item_id, group_id").eq("tenant_id", tenantId),
  ]);

  const typedRows = (rows ?? []) as MenuRow[];
  const categories = new Map<string, PosMenuCategory>();
  const pricing: MenuPricingRow[] = [];

  for (const row of typedRows) {
    const category = categories.get(row.category_id) ?? {
      id: row.category_id,
      name: row.category_name,
      nameUr: row.category_name_ur,
      items: [],
    };

    category.items.push({
      id: row.item_id,
      name: row.item_name,
      nameUr: row.item_name_ur,
      sku: row.sku,
      priceMinor: Number(row.base_price_minor),
      isWeighed: row.is_weighed,
      isAvailable: row.is_available,
      taxRateId: row.tax_rate_id,
      taxName: row.tax_name,
      taxRateBps: row.tax_rate_bps === null ? null : Number(row.tax_rate_bps),
      taxInclusive: row.tax_inclusive ?? true,
    });
    categories.set(row.category_id, category);

    pricing.push({
      itemId: row.item_id,
      name: row.item_name,
      basePriceMinor: Number(row.base_price_minor),
      taxRateId: row.tax_rate_id,
      taxName: row.tax_name,
      taxRateBps: row.tax_rate_bps === null ? null : Number(row.tax_rate_bps),
      taxInclusive: row.tax_inclusive ?? true,
    });
  }

  const linksByGroup = new Map<string, string[]>();
  for (const link of links ?? []) {
    const list = linksByGroup.get(link.group_id as string) ?? [];
    list.push(link.item_id as string);
    linksByGroup.set(link.group_id as string, list);
  }

  const modifierGroups: PosModifierGroup[] = (groups ?? []).map((group) => ({
    id: group.id as string,
    name: group.name as string,
    minSelect: Number(group.min_select),
    maxSelect: Number(group.max_select),
    isRequired: Boolean(group.is_required),
    itemIds: linksByGroup.get(group.id as string) ?? [],
    options: (options ?? [])
      .filter((option) => option.group_id === group.id)
      .map((option) => ({
        id: option.id as string,
        name: option.name as string,
        priceDeltaMinor: Number(option.price_delta_minor),
      })),
  }));

  return { categories: [...categories.values()], modifierGroups, pricing };
}
