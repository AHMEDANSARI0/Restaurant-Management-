import { createAdminClient } from "@/lib/supabase/admin";

export type MenuAdminItem = {
  id: string;
  categoryId: string;
  categoryName: string;
  name: string;
  nameUr: string | null;
  sku: string | null;
  priceMinor: number;
  isWeighed: boolean;
  isAvailable: boolean;
  unavailableReason: string | null;
  taxRateId: string | null;
  /** 46.6 — recipe card link (0039) */
  recipeNote: string | null;
};

export type MenuAdminCategory = {
  id: string;
  name: string;
  nameUr: string | null;
  sortOrder: number;
  itemCount: number;
};

export type MenuAdminData = {
  categories: MenuAdminCategory[];
  items: MenuAdminItem[];
  taxRates: { id: string; name: string; rateBps: number; isInclusive: boolean }[];
};

export async function loadMenuAdmin(tenantId: string): Promise<MenuAdminData> {
  const supabase = createAdminClient();

  const [{ data: categories }, { data: items }, { data: taxRates }] = await Promise.all([
    supabase
      .from("menu_categories")
      .select("id, name, name_ur, sort_order")
      .eq("tenant_id", tenantId)
      .eq("is_active", true)
      .order("sort_order"),
    supabase
      .from("menu_items")
      .select(
        "id, category_id, name, name_ur, sku, base_price_minor, is_weighed, is_available, unavailable_reason, tax_rate_id, recipe_note",
      )
      .eq("tenant_id", tenantId)
      .eq("is_active", true)
      .order("sort_order"),
    supabase
      .from("tax_rates")
      .select("id, name, rate_bps, is_inclusive")
      .eq("tenant_id", tenantId)
      .eq("is_active", true)
      .order("name"),
  ]);

  const categoryName = new Map<string, string>();
  for (const category of categories ?? []) {
    categoryName.set(category.id as string, category.name as string);
  }

  const mappedItems: MenuAdminItem[] = (items ?? []).map((item) => ({
    id: item.id as string,
    categoryId: item.category_id as string,
    categoryName: categoryName.get(item.category_id as string) ?? "—",
    name: item.name as string,
    nameUr: item.name_ur as string | null,
    sku: item.sku as string | null,
    priceMinor: Number(item.base_price_minor),
    isWeighed: Boolean(item.is_weighed),
    isAvailable: Boolean(item.is_available),
    unavailableReason: item.unavailable_reason as string | null,
    taxRateId: item.tax_rate_id as string | null,
    recipeNote: (item.recipe_note as string | null) ?? null,
  }));

  return {
    categories: (categories ?? []).map((category) => ({
      id: category.id as string,
      name: category.name as string,
      nameUr: category.name_ur as string | null,
      sortOrder: Number(category.sort_order),
      itemCount: mappedItems.filter((item) => item.categoryId === category.id).length,
    })),
    items: mappedItems,
    taxRates: (taxRates ?? []).map((rate) => ({
      id: rate.id as string,
      name: rate.name as string,
      rateBps: Number(rate.rate_bps),
      isInclusive: Boolean(rate.is_inclusive),
    })),
  };
}
