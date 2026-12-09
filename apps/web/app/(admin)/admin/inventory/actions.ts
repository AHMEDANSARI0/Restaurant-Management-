"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/admin";
import { resolveAdminScope } from "@/lib/reports/access";
import { parseQuantityToMilli, parseStockQuantityToMilli } from "@/lib/inventory/format";
import { validateWastage } from "@/lib/inventory/wastage";
import { notifyLowStockForBranch } from "@/lib/notifications/events";

const movementSchema = z.object({
  ingredientId: z.string().uuid(),
  kind: z.enum(["purchase", "wastage", "adjustment"]),
  quantity: z.string().min(1).max(20),
  unitCost: z.string().max(20).optional(),
  supplierId: z.string().max(40).optional(),
  note: z.string().max(200).optional(),
});

function priceToMinor(input: string | undefined): number | null {
  if (!input) return null;
  const cleaned = input.trim().replace(/,/g, "");
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) return null;
  return Math.round(Number(cleaned) * 100);
}

export async function recordMovementAction(formData: FormData) {
  const scope = await resolveAdminScope();
  if (!scope) redirect("/admin/inventory?error=no-tenant");

  const parsed = movementSchema.safeParse({
    ingredientId: formData.get("ingredientId"),
    kind: formData.get("kind"),
    quantity: formData.get("quantity"),
    unitCost: formData.get("unitCost") ?? undefined,
    supplierId: formData.get("supplierId") ?? undefined,
    note: formData.get("note") ?? undefined,
  });

  if (!parsed.success) redirect("/admin/inventory?error=invalid");

  // Phase 60 fix — ingredient ki unit dekhte hain: g/ml ka input kg/L hai
  // (1.5 = 1.5 kg), piece ka input ginti hai. Pehle sab grams samjha jata tha.
  const adminForUnit = createAdminClient();
  const { data: ingredientRow } = await adminForUnit
    .from("ingredients")
    .select("unit")
    .eq("tenant_id", scope.tenantId)
    .eq("id", parsed.data.ingredientId)
    .maybeSingle();
  const unit = (ingredientRow?.unit as string | undefined) ?? "g";

  const raw = parsed.data.quantity.trim();
  const negative = raw.startsWith("-");
  const magnitude = parseStockQuantityToMilli(negative ? raw.slice(1) : raw, unit);
  if (magnitude === null || magnitude <= 0) redirect("/admin/inventory?error=invalid-quantity");

  const signed = parsed.data.kind === "adjustment" && negative ? -magnitude : magnitude;
  if (parsed.data.kind !== "adjustment" && negative) redirect("/admin/inventory?error=invalid-quantity");

  const unitCost = priceToMinor(parsed.data.unitCost);
  if (parsed.data.unitCost && unitCost === null) redirect("/admin/inventory?error=invalid-cost");

  const admin = createAdminClient();
  const { error } = await admin.rpc("inventory_record_movement", {
    p_payload: {
      ingredient_id: parsed.data.ingredientId,
      branch_id: scope.branchId,
      kind: parsed.data.kind,
      quantity_milli: signed,
      unit_cost_minor: unitCost,
      supplier_id: parsed.data.supplierId ? parsed.data.supplierId : null,
      note: parsed.data.note ?? null,
    },
  });

  if (error) {
    console.error("inventory movement failed", error.message);
    redirect("/admin/inventory?error=movement-failed");
  }

  // Phase 12: kam stock par owner ko alert (best-effort)
  void notifyLowStockForBranch({ tenantId: scope.tenantId, branchId: scope.branchId });

  // Phase 12: count ke baad kam stock alert
  void notifyLowStockForBranch({ tenantId: scope.tenantId, branchId: scope.branchId });

  revalidatePath("/admin/inventory");
  revalidatePath("/admin/inventory/reports");
  redirect(`/admin/inventory?ok=${parsed.data.kind}`);
}

const recipeSchema = z.object({
  menuItemId: z.string().uuid(),
  lines: z.string().max(8000),
});

export async function saveRecipeAction(formData: FormData) {
  const scope = await resolveAdminScope();
  if (!scope) redirect("/admin/inventory/recipes?error=no-tenant");

  const parsed = recipeSchema.safeParse({
    menuItemId: formData.get("menuItemId"),
    lines: formData.get("lines") ?? "[]",
  });

  if (!parsed.success) redirect("/admin/inventory/recipes?error=invalid");

  let lines: Array<{ ingredientId: string; quantityMilli: number }>;
  try {
    const raw = JSON.parse(parsed.data.lines) as Array<{ ingredientId?: string; quantity?: string }>;
    if (!Array.isArray(raw)) throw new Error("not an array");

    lines = raw
      .map((line) => ({
        ingredientId: String(line.ingredientId ?? ""),
        quantityMilli: parseQuantityToMilli(String(line.quantity ?? "")) ?? 0,
      }))
      .filter((line) => line.ingredientId && line.quantityMilli > 0);
  } catch {
    redirect("/admin/inventory/recipes?error=invalid-lines");
  }

  const admin = createAdminClient();
  const { error } = await admin.rpc("inventory_save_recipe", {
    p_payload: {
      menu_item_id: parsed.data.menuItemId,
      lines: lines.map((line) => ({ ingredient_id: line.ingredientId, quantity_milli: line.quantityMilli })),
    },
  });

  if (error) {
    console.error("recipe save failed", error.message);
    redirect(`/admin/inventory/recipes?item=${parsed.data.menuItemId}&error=save-failed`);
  }

  revalidatePath("/admin/inventory/recipes");
  redirect(`/admin/inventory/recipes?item=${parsed.data.menuItemId}&ok=1`);
}

export async function finalizeCountAction(formData: FormData) {
  const scope = await resolveAdminScope();
  if (!scope) redirect("/admin/inventory?error=no-tenant");

  const admin = createAdminClient();

  // Phase 60 — count ka input bhi kg/L/pcs hai, is liye ingredient ki unit chahiye.
  const { data: unitRows } = await admin
    .from("ingredients")
    .select("id, unit")
    .eq("tenant_id", scope.tenantId);
  const units = new Map<string, string>(
    (unitRows ?? []).map((row) => [row.id as string, (row.unit as string) ?? "g"]),
  );

  const lines: Array<{ ingredient_id: string; counted_milli: number }> = [];
  for (const [key, value] of formData.entries()) {
    if (!key.startsWith("counted-")) continue;
    if (typeof value !== "string" || value.trim() === "") continue;

    const ingredientId = key.replace("counted-", "");
    const milli = parseStockQuantityToMilli(value, units.get(ingredientId) ?? "g");
    if (milli === null) redirect("/admin/inventory?error=invalid-count");

    lines.push({ ingredient_id: ingredientId, counted_milli: milli });
  }

  if (lines.length === 0) redirect("/admin/inventory?error=empty-count");

  const { error } = await admin.rpc("inventory_finalize_count", {
    p_payload: {
      tenant_id: scope.tenantId,
      branch_id: scope.branchId,
      note: (formData.get("note") as string) || null,
      lines,
    },
  });

  if (error) {
    console.error("stock count failed", error.message);
    redirect("/admin/inventory?error=count-failed");
  }

  revalidatePath("/admin/inventory");
  revalidatePath("/admin/inventory/reports");
  redirect("/admin/inventory?ok=count");
}

const wastageSchema = z.object({
  ingredientId: z.string().uuid(),
  quantity: z.string().min(1).max(20),
  reasonCode: z.string().min(2).max(20),
  note: z.string().max(200).optional(),
});

/**
 * Phase 60 — wastage ka apna action (wajah ke saath).
 *
 * Kyun alag: inventory page ka aam "movement" form wajah nahi poochta. Wastage ke
 * bina wajah ke number owner ke kisi kaam ka nahi.
 */
export async function recordWastageAction(formData: FormData) {
  const scope = await resolveAdminScope();
  if (!scope) redirect("/admin/inventory/wastage?error=no-tenant");

  const parsed = wastageSchema.safeParse({
    ingredientId: formData.get("ingredientId"),
    quantity: formData.get("quantity"),
    reasonCode: formData.get("reasonCode"),
    note: formData.get("note") ?? undefined,
  });
  if (!parsed.success) redirect("/admin/inventory/wastage?error=invalid");

  const admin = createAdminClient();
  const { data: ingredientRow } = await admin
    .from("ingredients")
    .select("unit")
    .eq("tenant_id", scope.tenantId)
    .eq("id", parsed.data.ingredientId)
    .maybeSingle();
  const unit = (ingredientRow?.unit as string | undefined) ?? "g";

  const checked = validateWastage({
    quantity: parsed.data.quantity,
    unit,
    reasonCode: parsed.data.reasonCode,
    note: parsed.data.note ?? null,
  });
  if (!checked.ok) redirect(`/admin/inventory/wastage?error=${checked.error}`);

  // Wastage ledger mein negative jata hai (kind = 'wastage').
  const { error } = await admin.rpc("inventory_record_movement", {
    p_payload: {
      ingredient_id: parsed.data.ingredientId,
      branch_id: scope.branchId,
      kind: "wastage",
      // RPC khud minus karta hai — yahan positive bhejna hai.
      quantity_milli: checked.quantityMilli,
      unit_cost_minor: null,
      note: (parsed.data.note ?? "").trim() || null,
      reason_code: checked.reasonCode,
    },
  });

  if (error) {
    console.error("wastage record failed", error.message);
    redirect("/admin/inventory/wastage?error=save-failed");
  }

  void notifyLowStockForBranch({ tenantId: scope.tenantId, branchId: scope.branchId });

  revalidatePath("/admin/inventory");
  revalidatePath("/admin/inventory/wastage");
  revalidatePath("/admin/inventory/reports");
  redirect(`/admin/inventory/wastage?ok=${checked.reasonCode}`);
}

/**
 * Phase 60 — auto 86 ko abhi dobara chalayein.
 *
 * Aam taur par ye khud chalta hai (sale/void/purchase ke baad trigger se). Ye button
 * us waqt kaam aata hai jab seedha DB ya import se stock badla ho.
 */
export async function refreshAuto86Action() {
  const scope = await resolveAdminScope();
  if (!scope) redirect("/admin/inventory?error=no-tenant");

  const admin = createAdminClient();
  const { data, error } = await admin.rpc("inventory_refresh_86", {
    p_tenant: scope.tenantId,
    p_branch: scope.branchId,
  });

  if (error) {
    console.error("auto 86 refresh failed", error.message);
    redirect("/admin/inventory?error=movement-failed");
  }

  revalidatePath("/admin/inventory");
  revalidatePath("/admin/menu");
  const changed = typeof data === "number" ? data : 0;
  redirect(changed > 0 ? "/admin/inventory?ok=auto86" : "/admin/inventory?ok=auto86-none");
}
