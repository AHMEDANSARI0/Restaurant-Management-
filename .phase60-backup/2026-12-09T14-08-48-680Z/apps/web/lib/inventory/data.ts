import { createAdminClient } from "@/lib/supabase/admin";

export type StockRow = {
  ingredientId: string;
  name: string;
  nameUr: string | null;
  unit: string;
  stockMilli: number;
  reorderLevelMilli: number;
  costPer1000Minor: number;
  stockValueMinor: number;
  isLow: boolean;
};

export type SupplierRow = { id: string; name: string; phone: string | null };

export type CostingRow = {
  menuItemId: string;
  itemName: string;
  categoryName: string;
  priceMinor: number;
  costMinor: number;
  marginMinor: number;
  foodCostBps: number;
  hasRecipe: boolean;
};

export type RecipeLine = {
  id: string;
  ingredientId: string;
  ingredientName: string;
  unit: string;
  quantityMilli: number;
  costMinor: number;
};

export type SuggestionRow = {
  ingredientId: string;
  ingredientName: string;
  unit: string;
  stockMilli: number;
  reorderLevelMilli: number;
  suggestedQtyMilli: number;
  suggestedValueMinor: number;
};

export type VarianceRow = {
  ingredientId: string;
  ingredientName: string;
  unit: string;
  consumedMilli: number;
  wastageMilli: number;
  countAdjustmentMilli: number;
  varianceMilli: number;
  varianceValueMinor: number;
};

export type SuspiciousRow = {
  actorProfileId: string | null;
  actorName: string;
  voidedOrders: number;
  voidedValueMinor: number;
  stockAdjustments: number;
  stockAdjustmentValueMinor: number;
  flagged: boolean;
};

export type MovementRow = {
  id: string;
  ingredientName: string;
  kind: string;
  quantityDeltaMilli: number;
  valueMinor: number;
  note: string | null;
  createdAt: string;
};

type StockViewRow = {
  ingredient_id: string;
  name: string;
  name_ur: string | null;
  unit: string;
  stock_milli: number | string;
  reorder_level_milli: number | string;
  cost_per_1000_minor: number | string;
  stock_value_minor: number | string;
  is_low: boolean;
};

export async function loadStock(branchId: string): Promise<StockRow[]> {
  const admin = createAdminClient();
  const { data, error } = await admin
    .from("inventory_stock_view")
    .select("ingredient_id, name, name_ur, unit, stock_milli, reorder_level_milli, cost_per_1000_minor, stock_value_minor, is_low")
    .eq("branch_id", branchId)
    .order("name");

  if (error || !data) return [];

  return (data as StockViewRow[]).map((row) => ({
    ingredientId: row.ingredient_id,
    name: row.name,
    nameUr: row.name_ur,
    unit: row.unit,
    stockMilli: Number(row.stock_milli),
    reorderLevelMilli: Number(row.reorder_level_milli),
    costPer1000Minor: Number(row.cost_per_1000_minor),
    stockValueMinor: Number(row.stock_value_minor),
    isLow: Boolean(row.is_low),
  }));
}

export async function loadSuppliers(tenantId: string): Promise<SupplierRow[]> {
  const admin = createAdminClient();
  const { data } = await admin
    .from("suppliers")
    .select("id, name, phone")
    .eq("tenant_id", tenantId)
    .eq("is_active", true)
    .order("name");
  return (data ?? []) as SupplierRow[];
}

export async function loadCosting(tenantId: string): Promise<CostingRow[]> {
  const admin = createAdminClient();
  const { data } = await admin.rpc("item_costing", { p_tenant: tenantId });
  if (!Array.isArray(data)) return [];

  return (data as Array<Record<string, unknown>>).map((row) => ({
    menuItemId: String(row.menu_item_id),
    itemName: String(row.item_name),
    categoryName: String(row.category_name),
    priceMinor: Number(row.price_minor),
    costMinor: Number(row.cost_minor),
    marginMinor: Number(row.margin_minor),
    foodCostBps: Number(row.food_cost_bps),
    hasRecipe: Boolean(row.has_recipe),
  }));
}

export async function loadRecipe(tenantId: string, menuItemId: string): Promise<RecipeLine[]> {
  const admin = createAdminClient();
  const { data } = await admin
    .from("recipe_lines")
    .select("id, ingredient_id, quantity_milli, ingredients!inner (name, unit, cost_per_1000_minor)")
    .eq("tenant_id", tenantId)
    .eq("menu_item_id", menuItemId);

  if (!Array.isArray(data)) return [];

  return (data as Array<Record<string, unknown>>).map((row) => {
    const ingredient = (Array.isArray(row.ingredients) ? row.ingredients[0] : row.ingredients) as
      | { name: string; unit: string; cost_per_1000_minor: number | string }
      | undefined;
    const quantityMilli = Number(row.quantity_milli);
    const costPer1000 = Number(ingredient?.cost_per_1000_minor ?? 0);

    return {
      id: String(row.id),
      ingredientId: String(row.ingredient_id),
      ingredientName: ingredient?.name ?? "—",
      unit: ingredient?.unit ?? "g",
      quantityMilli,
      costMinor: Math.round((quantityMilli * costPer1000) / 1_000_000),
    };
  });
}

export async function loadSuggestions(branchId: string): Promise<SuggestionRow[]> {
  const admin = createAdminClient();
  const { data } = await admin.rpc("inventory_suggestions", { p_branch: branchId });
  if (!Array.isArray(data)) return [];

  return (data as Array<Record<string, unknown>>).map((row) => ({
    ingredientId: String(row.ingredient_id),
    ingredientName: String(row.ingredient_name),
    unit: String(row.unit),
    stockMilli: Number(row.stock_milli),
    reorderLevelMilli: Number(row.reorder_level_milli),
    suggestedQtyMilli: Number(row.suggested_qty_milli),
    suggestedValueMinor: Number(row.suggested_value_minor),
  }));
}

export async function loadVariance(branchId: string, from: string, to: string): Promise<VarianceRow[]> {
  const admin = createAdminClient();
  const { data } = await admin.rpc("stock_variance_report", { p_branch: branchId, p_from: from, p_to: to });
  if (!Array.isArray(data)) return [];

  return (data as Array<Record<string, unknown>>).map((row) => ({
    ingredientId: String(row.ingredient_id),
    ingredientName: String(row.ingredient_name),
    unit: String(row.unit),
    consumedMilli: Number(row.consumed_milli),
    wastageMilli: Number(row.wastage_milli),
    countAdjustmentMilli: Number(row.count_adjustment_milli),
    varianceMilli: Number(row.variance_milli),
    varianceValueMinor: Number(row.variance_value_minor),
  }));
}

export async function loadSuspicious(tenantId: string, from: string, to: string): Promise<SuspiciousRow[]> {
  const admin = createAdminClient();
  const { data } = await admin.rpc("suspicious_activity_report", { p_tenant: tenantId, p_from: from, p_to: to });
  if (!Array.isArray(data)) return [];

  return (data as Array<Record<string, unknown>>).map((row) => ({
    actorProfileId: row.actor_profile_id ? String(row.actor_profile_id) : null,
    actorName: String(row.actor_name ?? "System"),
    voidedOrders: Number(row.voided_orders ?? 0),
    voidedValueMinor: Number(row.voided_value_minor ?? 0),
    stockAdjustments: Number(row.stock_adjustments ?? 0),
    stockAdjustmentValueMinor: Number(row.stock_adjustment_value_minor ?? 0),
    flagged: Boolean(row.flagged),
  }));
}

export async function loadRecentMovements(branchId: string, limit = 20): Promise<MovementRow[]> {
  const admin = createAdminClient();
  const { data } = await admin
    .from("stock_movements")
    .select("id, kind, quantity_delta_milli, value_minor, note, created_at, ingredients (name)")
    .eq("branch_id", branchId)
    .order("created_at", { ascending: false })
    .limit(limit);

  if (!Array.isArray(data)) return [];

  return (data as Array<Record<string, unknown>>).map((row) => {
    const ingredient = (Array.isArray(row.ingredients) ? row.ingredients[0] : row.ingredients) as
      | { name: string }
      | undefined;
    return {
      id: String(row.id),
      ingredientName: ingredient?.name ?? "—",
      kind: String(row.kind),
      quantityDeltaMilli: Number(row.quantity_delta_milli),
      valueMinor: Number(row.value_minor),
      note: (row.note as string | null) ?? null,
      createdAt: String(row.created_at),
    };
  });
}
