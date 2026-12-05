"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { createAdminClient } from "@/lib/supabase/admin";
import { resolveAdminScope } from "@/lib/reports/access";
import { writeAudit } from "@/lib/audit";
import { warn } from "@/lib/logger";
import { MAX_PHOTOS, parseRupeesToMinor, type ChannelKey } from "@/lib/menu/detail";

const BASE = "/admin/menu";

function backTo(itemId: string, query: string): string {
  return `${BASE}/${itemId}?${query}`;
}

async function rpc(name: string, payload: Record<string, unknown>): Promise<{ ok: boolean; error?: string }> {
  const supabase = createAdminClient();
  const { error } = await supabase.rpc(name, { p: payload });
  if (!error) return { ok: true };
  warn("menu.detail.rpc_failed", { rpc: name, error: error.message });
  return { ok: false, error: error.message };
}

/** 48.2 — photo save (upload pehle /api/menu/photo se hota hai, path yahan aata hai). */
export async function savePhotoAction(formData: FormData): Promise<void> {
  const scope = await resolveAdminScope();
  if (!scope) redirect("/login?next=/admin/menu");

  const itemId = String(formData.get("itemId") ?? "");
  const path = String(formData.get("path") ?? "").trim();
  const altEn = String(formData.get("altEn") ?? "").trim();
  const altUr = String(formData.get("altUr") ?? "").trim();
  const isPrimary = formData.get("isPrimary") === "on";
  const position = Number(formData.get("position") ?? 0);

  if (!itemId) redirect(BASE);
  if (!path) redirect(backTo(itemId, "error=photo_upload"));
  if (altEn.length < 1 || altUr.length < 1) redirect(backTo(itemId, "error=alt_required"));
  if (!Number.isInteger(position) || position < 0 || position > 9) redirect(backTo(itemId, "error=position"));

  const result = await rpc("menu_item_media_save", {
    tenant_id: scope.tenantId,
    item_id: itemId,
    path,
    alt_en: altEn,
    alt_ur: altUr,
    position,
    is_primary: isPrimary,
  });
  if (!result.ok) redirect(backTo(itemId, "error=photo"));

  await writeAudit({
    tenantId: scope.tenantId,
    action: "menu.photo_save",
    entityType: "menu_item",
    entityId: itemId,
    after: { path, isPrimary },
  });

  revalidatePath(BASE);
  revalidatePath(`${BASE}/${itemId}`);
  redirect(backTo(itemId, "saved=photo"));
}

/** 48.2 — photo hatao (soft delete). */
export async function removePhotoAction(formData: FormData): Promise<void> {
  const scope = await resolveAdminScope();
  if (!scope) redirect("/login?next=/admin/menu");

  const itemId = String(formData.get("itemId") ?? "");
  const photoId = String(formData.get("photoId") ?? "");
  if (!itemId || !photoId) redirect(BASE);

  const result = await rpc("menu_item_media_remove", { tenant_id: scope.tenantId, id: photoId });
  if (!result.ok) redirect(backTo(itemId, "error=photo_remove"));

  revalidatePath(`${BASE}/${itemId}`);
  redirect(backTo(itemId, "saved=photo_removed"));
}

/** 48.2 — half/full jaisa variant. */
export async function saveVariantAction(formData: FormData): Promise<void> {
  const scope = await resolveAdminScope();
  if (!scope) redirect("/login?next=/admin/menu");

  const itemId = String(formData.get("itemId") ?? "");
  const variantId = String(formData.get("variantId") ?? "").trim();
  const nameEn = String(formData.get("nameEn") ?? "").trim();
  const nameUr = String(formData.get("nameUr") ?? "").trim();
  const priceMinor = parseRupeesToMinor(String(formData.get("price") ?? ""));
  const isDefault = formData.get("isDefault") === "on";

  if (!itemId) redirect(BASE);
  if (nameEn.length < 1 || nameEn.length > 40) redirect(backTo(itemId, "error=variant_name"));
  if (priceMinor === null || priceMinor < 0) redirect(backTo(itemId, "error=variant_price"));

  const result = await rpc("menu_item_variant_save", {
    tenant_id: scope.tenantId,
    item_id: itemId,
    ...(variantId ? { id: variantId } : {}),
    name_en: nameEn,
    name_ur: nameUr || null,
    price_minor: priceMinor,
    is_default: isDefault,
  });
  if (!result.ok) redirect(backTo(itemId, "error=variant"));

  revalidatePath(`${BASE}/${itemId}`);
  redirect(backTo(itemId, "saved=variant"));
}

/** 48.2 — variant hatao. */
export async function removeVariantAction(formData: FormData): Promise<void> {
  const scope = await resolveAdminScope();
  if (!scope) redirect("/login?next=/admin/menu");

  const itemId = String(formData.get("itemId") ?? "");
  const variantId = String(formData.get("variantId") ?? "");
  if (!itemId || !variantId) redirect(BASE);

  const result = await rpc("menu_item_variant_remove", { tenant_id: scope.tenantId, id: variantId });
  if (!result.ok) redirect(backTo(itemId, "error=variant_remove"));

  revalidatePath(`${BASE}/${itemId}`);
  redirect(backTo(itemId, "saved=variant_removed"));
}

/** 48.2 — channel price (dine-in / takeaway / online). Khaali chhor dein to base price chalti hai. */
export async function saveChannelAction(formData: FormData): Promise<void> {
  const scope = await resolveAdminScope();
  if (!scope) redirect("/login?next=/admin/menu");

  const itemId = String(formData.get("itemId") ?? "");
  const channel = String(formData.get("channel") ?? "") as ChannelKey;
  const raw = String(formData.get("price") ?? "").trim();

  if (!itemId) redirect(BASE);
  if (!["dine_in", "takeaway", "online"].includes(channel)) redirect(backTo(itemId, "error=channel"));

  const supabase = createAdminClient();

  // khaali = override hatao (base price wapas)
  if (raw === "") {
    const { error } = await supabase
      .from("menu_item_channels")
      .delete()
      .eq("tenant_id", scope.tenantId)
      .eq("item_id", itemId)
      .eq("channel", channel);
    if (error) redirect(backTo(itemId, "error=channel_reset"));
    revalidatePath(`${BASE}/${itemId}`);
    redirect(backTo(itemId, "saved=channel_reset"));
  }

  const priceMinor = parseRupeesToMinor(raw);
  if (priceMinor === null || priceMinor < 0) redirect(backTo(itemId, "error=channel_price"));

  const result = await rpc("menu_item_channel_save", {
    tenant_id: scope.tenantId,
    item_id: itemId,
    channel,
    price_minor: priceMinor,
  });
  if (!result.ok) redirect(backTo(itemId, "error=channel"));

  revalidatePath(`${BASE}/${itemId}`);
  redirect(backTo(itemId, "saved=channel"));
}

/** 48.2 — tags + allergens (dono aik saath, RPC bhi aik saath leta hai). */
export async function saveTagsAction(formData: FormData): Promise<void> {
  const scope = await resolveAdminScope();
  if (!scope) redirect("/login?next=/admin/menu");

  const itemId = String(formData.get("itemId") ?? "");
  if (!itemId) redirect(BASE);

  const tags = formData.getAll("tags").map(String);
  const allergens = formData.getAll("allergens").map(String);

  const result = await rpc("menu_item_tags_save", {
    tenant_id: scope.tenantId,
    item_id: itemId,
    tags,
    allergens,
  });
  if (!result.ok) redirect(backTo(itemId, "error=tags"));

  revalidatePath(`${BASE}/${itemId}`);
  redirect(backTo(itemId, "saved=tags"));
}
