import { createAdminClient } from "@/lib/supabase/admin";
import type { MenuPricingRow } from "@/lib/pos/pricing";
import type { BranchPriceRow } from "@/lib/menu/branch-price";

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
  /** Phase 30 — menu ka default course (1 = pehla). */
  defaultCourse: number;
  /** Phase 58 — tenant ka base price (override se pehle). */
  basePriceMinor?: number;
  /** Phase 58 — "override" yani is branch ki apni qeemat. */
  priceSource?: "override" | "base";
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
  /** Phase 58 — kitne items par is branch ka apna price laga. */
  branchPrices?: number;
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
  default_course: number | null;
};

/**
 * Phase 58 — branch price overrides.
 *
 * `branch_id` diya jaye to us branch ki `branch_item_prices` load hoti hain aur
 * **screen ki qeemat aur bill ki qeemat dono** wahi hoti hain (pricing rows bhi
 * override ke sath banti hain — warna POS Rs 520 dikhata aur receipt Rs 500 ki
 * chhapti).
 */
async function loadBranchOverrides(
  supabase: ReturnType<typeof createAdminClient>,
  tenantId: string,
  branchId: string,
): Promise<BranchPriceRow[]> {
  const { data } = await supabase
    .from("branch_item_prices")
    .select("item_id, price_minor")
    .eq("tenant_id", tenantId)
    .eq("branch_id", branchId);

  return (data ?? []).map((row) => ({
    itemId: row.item_id as string,
    priceMinor: Number(row.price_minor),
  }));
}

export async function loadPosMenu(tenantId: string, branchId?: string | null): Promise<PosMenu> {
  const supabase = createAdminClient();

  const [{ data: rows }, { data: groups }, { data: options }, { data: links }, overrides] = await Promise.all([
    supabase
      .from("pos_menu")
      .select(
        "category_id, category_name, category_name_ur, category_sort, item_id, item_name, item_name_ur, sku, base_price_minor, is_weighed, is_available, item_sort, tax_rate_id, tax_name, tax_rate_bps, tax_inclusive, default_course",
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
    branchId ? loadBranchOverrides(supabase, tenantId, branchId) : Promise.resolve([] as BranchPriceRow[]),
  ]);

  const overrideByItem = new Map(overrides.map((row) => [row.itemId, row]));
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
      priceMinor: effectivePriceFor(row.item_id, Number(row.base_price_minor), overrideByItem).priceMinor,
      basePriceMinor: Number(row.base_price_minor),
      priceSource: effectivePriceFor(row.item_id, Number(row.base_price_minor), overrideByItem).source,
      isWeighed: row.is_weighed,
      isAvailable: row.is_available,
      taxRateId: row.tax_rate_id,
      taxName: row.tax_name,
      taxRateBps: row.tax_rate_bps === null ? null : Number(row.tax_rate_bps),
      taxInclusive: row.tax_inclusive ?? true,
      defaultCourse: Number(row.default_course ?? 1),
    });
    categories.set(row.category_id, category);

    pricing.push({
      itemId: row.item_id,
      name: row.item_name,
      // Server ki pricing bhi wahi qeemat use kare jo screen par hai.
      basePriceMinor: effectivePriceFor(row.item_id, Number(row.base_price_minor), overrideByItem).priceMinor,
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

  return {
    categories: [...categories.values()],
    modifierGroups,
    pricing,
    branchPrices: branchId ? overrides.length : 0,
  };
}

function effectivePriceFor(
  itemId: string,
  basePriceMinor: number,
  overrides: Map<string, BranchPriceRow>,
): { priceMinor: number; source: "override" | "base" } {
  const override = overrides.get(itemId);
  if (override) return { priceMinor: override.priceMinor, source: "override" };
  return { priceMinor: basePriceMinor, source: "base" };
}
