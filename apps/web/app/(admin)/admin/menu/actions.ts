"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { z } from "zod";
import { toMinor } from "@restaurant/money";
import { createAdminClient } from "@/lib/supabase/admin";
import { writeAudit } from "@/lib/audit";

const categorySchema = z.object({
  name: z.string().min(1).max(60),
  nameUr: z.string().max(60).optional(),
  sortOrder: z.coerce.number().int().min(0).max(999).default(0),
});

const itemSchema = z.object({
  name: z.string().min(1).max(80),
  nameUr: z.string().max(80).optional(),
  categoryId: z.string().uuid(),
  taxRateId: z.string().uuid().nullable(),
  price: z.string().min(1).max(20),
  sku: z.string().max(40).optional(),
  isWeighed: z.coerce.boolean().default(false),
  // 46.6 — recipe card note (0039 menu_items.recipe_note)
  recipeNote: z.string().max(300).optional(),
});

const availabilitySchema = z.object({
  itemId: z.string().uuid(),
  available: z.enum(["true", "false"]),
  reason: z.string().max(120).optional(),
});

async function resolveTenant(): Promise<{ tenantId: string; exponent: number } | null> {
  const slug = (await headers()).get("x-tenant-slug");
  if (!slug) return null;

  const admin = createAdminClient();
  const { data: tenant } = await admin.from("tenants").select("id").eq("slug", slug).maybeSingle();
  if (!tenant) return null;

  const { data: currencySetting } = await admin
    .from("settings")
    .select("value")
    .eq("tenant_id", tenant.id)
    .eq("scope", "tenant")
    .eq("key", "currency")
    .maybeSingle();

  const code = typeof currencySetting?.value === "string" ? currencySetting.value : "PKR";
  const exponents: Record<string, number> = { PKR: 2, SAR: 2, AED: 2, USD: 2, GBP: 2, JPY: 0, KWD: 3 };

  return { tenantId: tenant.id, exponent: exponents[code] ?? 2 };
}

function priceToMinor(raw: string, exponent: number): number | null {
  const cleaned = raw.replace(/[,\s]/g, "");
  if (!/^\d+(\.\d{1,4})?$/.test(cleaned)) return null;
  try {
    return toMinor(cleaned, exponent);
  } catch {
    return null;
  }
}

export async function createCategoryAction(formData: FormData): Promise<void> {
  const tenant = await resolveTenant();
  if (!tenant) redirect("/admin/menu?error=no-tenant");

  const parsed = categorySchema.safeParse({
    name: formData.get("name"),
    nameUr: formData.get("nameUr") || undefined,
    sortOrder: formData.get("sortOrder") ?? 0,
  });
  if (!parsed.success) redirect("/admin/menu?error=invalid-category");

  const admin = createAdminClient();
  const { data, error } = await admin
    .from("menu_categories")
    .insert({
      tenant_id: tenant.tenantId,
      name: parsed.data.name,
      name_ur: parsed.data.nameUr ?? null,
      sort_order: parsed.data.sortOrder,
    })
    .select("id")
    .single();

  if (error) redirect("/admin/menu?error=category-failed");

  await writeAudit({
    tenantId: tenant.tenantId,
    action: "menu.category_created",
    entityType: "menu_category",
    entityId: data.id,
    after: { name: parsed.data.name },
  });

  revalidatePath("/admin/menu");
}

export async function updateCategoryAction(formData: FormData): Promise<void> {
  const tenant = await resolveTenant();
  if (!tenant) redirect("/admin/menu?error=no-tenant");

  const id = String(formData.get("categoryId") ?? "");
  const parsed = categorySchema.safeParse({
    name: formData.get("name"),
    nameUr: formData.get("nameUr") || undefined,
    sortOrder: formData.get("sortOrder") ?? 0,
  });
  if (!id || !parsed.success) redirect("/admin/menu?error=invalid-category");

  const admin = createAdminClient();
  const { error } = await admin
    .from("menu_categories")
    .update({
      name: parsed.data.name,
      name_ur: parsed.data.nameUr ?? null,
      sort_order: parsed.data.sortOrder,
    })
    .eq("tenant_id", tenant.tenantId)
    .eq("id", id);

  if (error) redirect("/admin/menu?error=category-failed");

  await writeAudit({
    tenantId: tenant.tenantId,
    action: "menu.category_updated",
    entityType: "menu_category",
    entityId: id,
    after: { name: parsed.data.name },
  });

  revalidatePath("/admin/menu");
}

export async function archiveCategoryAction(formData: FormData): Promise<void> {
  const tenant = await resolveTenant();
  if (!tenant) redirect("/admin/menu?error=no-tenant");

  const id = String(formData.get("categoryId") ?? "");
  if (!id) redirect("/admin/menu?error=invalid-category");

  const admin = createAdminClient();
  const { count } = await admin
    .from("menu_items")
    .select("id", { count: "exact", head: true })
    .eq("tenant_id", tenant.tenantId)
    .eq("category_id", id)
    .eq("is_active", true);

  if ((count ?? 0) > 0) redirect("/admin/menu?error=category-not-empty");

  const { error } = await admin
    .from("menu_categories")
    .update({ is_active: false })
    .eq("tenant_id", tenant.tenantId)
    .eq("id", id);

  if (error) redirect("/admin/menu?error=category-failed");

  await writeAudit({
    tenantId: tenant.tenantId,
    action: "menu.category_archived",
    entityType: "menu_category",
    entityId: id,
  });

  revalidatePath("/admin/menu");
}

export async function createItemAction(formData: FormData): Promise<void> {
  const tenant = await resolveTenant();
  if (!tenant) redirect("/admin/menu?error=no-tenant");

  const parsed = itemSchema.safeParse({
    name: formData.get("name"),
    nameUr: formData.get("nameUr") || undefined,
    categoryId: formData.get("categoryId"),
    taxRateId: formData.get("taxRateId") ? String(formData.get("taxRateId")) : null,
    price: formData.get("price"),
    sku: formData.get("sku") || undefined,
    isWeighed: formData.get("isWeighed") === "on",
  });
  if (!parsed.success) redirect("/admin/menu?error=invalid-item");

  const priceMinor = priceToMinor(parsed.data.price, tenant.exponent);
  if (priceMinor === null) redirect("/admin/menu?error=invalid-price");

  const admin = createAdminClient();
  const { data, error } = await admin
    .from("menu_items")
    .insert({
      tenant_id: tenant.tenantId,
      category_id: parsed.data.categoryId,
      tax_rate_id: parsed.data.taxRateId,
      name: parsed.data.name,
      name_ur: parsed.data.nameUr ?? null,
      sku: parsed.data.sku ?? null,
      base_price_minor: priceMinor,
      is_weighed: parsed.data.isWeighed,
    })
    .select("id")
    .single();

  if (error) redirect("/admin/menu?error=item-failed");

  await writeAudit({
    tenantId: tenant.tenantId,
    action: "menu.item_created",
    entityType: "menu_item",
    entityId: data.id,
    after: { name: parsed.data.name, priceMinor },
  });

  revalidatePath("/admin/menu");
}

export async function updateItemAction(formData: FormData): Promise<void> {
  const tenant = await resolveTenant();
  if (!tenant) redirect("/admin/menu?error=no-tenant");

  const id = String(formData.get("itemId") ?? "");
  const parsed = itemSchema.safeParse({
    name: formData.get("name"),
    nameUr: formData.get("nameUr") || undefined,
    categoryId: formData.get("categoryId"),
    taxRateId: formData.get("taxRateId") ? String(formData.get("taxRateId")) : null,
    price: formData.get("price"),
    sku: formData.get("sku") || undefined,
    isWeighed: formData.get("isWeighed") === "on",
    recipeNote: formData.get("recipeNote") || undefined,
  });
  if (!id || !parsed.success) redirect("/admin/menu?error=invalid-item");

  const priceMinor = priceToMinor(parsed.data.price, tenant.exponent);
  if (priceMinor === null) redirect("/admin/menu?error=invalid-price");

  const admin = createAdminClient();
  const { data: before } = await admin
    .from("menu_items")
    .select("name, base_price_minor")
    .eq("tenant_id", tenant.tenantId)
    .eq("id", id)
    .maybeSingle();

  const { error } = await admin
    .from("menu_items")
    .update({
      name: parsed.data.name,
      name_ur: parsed.data.nameUr ?? null,
      category_id: parsed.data.categoryId,
      tax_rate_id: parsed.data.taxRateId,
      base_price_minor: priceMinor,
      sku: parsed.data.sku ?? null,
      is_weighed: parsed.data.isWeighed,
      recipe_note: parsed.data.recipeNote?.trim() ? parsed.data.recipeNote.trim() : null,
    })
    .eq("tenant_id", tenant.tenantId)
    .eq("id", id);

  if (error) redirect("/admin/menu?error=item-failed");

  await writeAudit({
    tenantId: tenant.tenantId,
    action: "menu.item_updated",
    entityType: "menu_item",
    entityId: id,
    before: before ?? null,
    after: { name: parsed.data.name, priceMinor },
  });

  revalidatePath("/admin/menu");
}

export async function setAvailabilityAction(formData: FormData): Promise<void> {
  const tenant = await resolveTenant();
  if (!tenant) redirect("/admin/menu?error=no-tenant");

  const parsed = availabilitySchema.safeParse({
    itemId: formData.get("itemId"),
    available: formData.get("available"),
    reason: formData.get("reason") || undefined,
  });
  if (!parsed.success) redirect("/admin/menu?error=invalid-availability");

  const available = parsed.data.available === "true";

  const admin = createAdminClient();
  const { error } = await admin
    .from("menu_items")
    .update({
      is_available: available,
      unavailable_reason: available ? null : (parsed.data.reason ?? "86"),
    })
    .eq("tenant_id", tenant.tenantId)
    .eq("id", parsed.data.itemId);

  if (error) redirect("/admin/menu?error=availability-failed");

  await writeAudit({
    tenantId: tenant.tenantId,
    action: available ? "menu.item_available" : "menu.item_86",
    entityType: "menu_item",
    entityId: parsed.data.itemId,
    after: { available, reason: parsed.data.reason ?? null },
  });

  revalidatePath("/admin/menu");
  revalidatePath("/pos");
}

export async function archiveItemAction(formData: FormData): Promise<void> {
  const tenant = await resolveTenant();
  if (!tenant) redirect("/admin/menu?error=no-tenant");

  const id = String(formData.get("itemId") ?? "");
  if (!id) redirect("/admin/menu?error=invalid-item");

  const admin = createAdminClient();
  const { error } = await admin
    .from("menu_items")
    .update({ is_active: false, is_available: false })
    .eq("tenant_id", tenant.tenantId)
    .eq("id", id);

  if (error) redirect("/admin/menu?error=item-failed");

  await writeAudit({
    tenantId: tenant.tenantId,
    action: "menu.item_archived",
    entityType: "menu_item",
    entityId: id,
  });

  revalidatePath("/admin/menu");
}
