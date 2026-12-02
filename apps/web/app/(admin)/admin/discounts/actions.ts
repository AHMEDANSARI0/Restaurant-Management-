"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { toMinor } from "@restaurant/money";
import { createAdminClient } from "@/lib/supabase/admin";
import { resolveAdminScope } from "@/lib/reports/access";
import { isValidCodeFormat, normalizeCode, percentToBps } from "@/lib/discounts/math";
import { writeAudit } from "@/lib/audit";
import { error as logError } from "@/lib/logger";

const createSchema = z.object({
  code: z.string().min(2).max(32),
  name: z.string().min(1).max(80),
  kind: z.enum(["percent", "amount"]),
  value: z.string().min(1),
  minOrder: z.string().optional(),
  maxDiscount: z.string().optional(),
  maxUses: z.string().optional(),
  startsAt: z.string().optional(),
  endsAt: z.string().optional(),
});

function moneyToMinor(raw: string | undefined, exponent = 2): number | null {
  if (!raw || raw.trim() === "") return null;
  const cleaned = raw.replace(/[,\s]/g, "");
  if (!/^\d+(\.\d{1,4})?$/.test(cleaned)) return null;
  try {
    return toMinor(cleaned, exponent);
  } catch {
    return null;
  }
}

export async function createDiscountAction(formData: FormData): Promise<void> {
  const scope = await resolveAdminScope();
  if (!scope) redirect("/admin/discounts?error=no-tenant");

  const parsed = createSchema.safeParse({
    code: formData.get("code"),
    name: formData.get("name"),
    kind: formData.get("kind"),
    value: formData.get("value"),
    minOrder: formData.get("minOrder")?.toString(),
    maxDiscount: formData.get("maxDiscount")?.toString(),
    maxUses: formData.get("maxUses")?.toString(),
    startsAt: formData.get("startsAt")?.toString(),
    endsAt: formData.get("endsAt")?.toString(),
  });

  if (!parsed.success) redirect("/admin/discounts?error=invalid-input");

  const code = normalizeCode(parsed.data.code);
  if (!isValidCodeFormat(code)) redirect("/admin/discounts?error=invalid-code");

  const valueRaw = parsed.data.value.replace(/[,\s%]/g, "");
  const isPercent = parsed.data.kind === "percent";
  const valueMinor = isPercent ? null : moneyToMinor(valueRaw);
  const valueBps = isPercent ? percentToBps(Number(valueRaw)) : null;

  if (isPercent && (!Number.isFinite(valueBps) || (valueBps ?? 0) < 1 || (valueBps ?? 0) > 10_000)) {
    redirect("/admin/discounts?error=invalid-value");
  }
  if (!isPercent && (valueMinor === null || valueMinor <= 0)) {
    redirect("/admin/discounts?error=invalid-value");
  }

  const maxUsesRaw = parsed.data.maxUses?.trim();
  const maxUses = maxUsesRaw ? Number(maxUsesRaw) : null;
  if (maxUses !== null && (!Number.isInteger(maxUses) || maxUses <= 0)) {
    redirect("/admin/discounts?error=invalid-value");
  }

  const admin = createAdminClient();
  const { error } = await admin.from("discounts").insert({
    tenant_id: scope.tenantId,
    code,
    name: parsed.data.name.trim(),
    kind: parsed.data.kind,
    value_bps: valueBps,
    value_minor: valueMinor,
    max_discount_minor: moneyToMinor(parsed.data.maxDiscount),
    min_order_minor: moneyToMinor(parsed.data.minOrder) ?? 0,
    max_uses: maxUses,
    starts_at: parsed.data.startsAt ? new Date(parsed.data.startsAt).toISOString() : null,
    ends_at: parsed.data.endsAt ? new Date(parsed.data.endsAt).toISOString() : null,
  });

  if (error) {
    logError("admin.discount.create_failed", { error: error.message });
    const duplicate = error.code === "23505" || error.message.includes("duplicate key");
    redirect(`/admin/discounts?error=${duplicate ? "duplicate-code" : "create-failed"}`);
  }

  await writeAudit({
    tenantId: scope.tenantId,
    action: "discount.created",
    entityType: "discount",
    entityId: code,
    after: { code, kind: parsed.data.kind, valueBps, valueMinor },
  });

  revalidatePath("/admin/discounts");
  redirect("/admin/discounts?created=1");
}

export async function toggleDiscountAction(formData: FormData): Promise<void> {
  const scope = await resolveAdminScope();
  if (!scope) redirect("/admin/discounts?error=no-tenant");

  const id = String(formData.get("discountId") ?? "");
  const next = formData.get("next") === "true";
  if (!/^[0-9a-f-]{36}$/i.test(id)) redirect("/admin/discounts?error=invalid-input");

  const admin = createAdminClient();
  const { error } = await admin
    .from("discounts")
    .update({ is_active: next, updated_at: new Date().toISOString() })
    .eq("tenant_id", scope.tenantId)
    .eq("id", id);

  if (error) {
    logError("admin.discount.toggle_failed", { error: error.message });
    redirect("/admin/discounts?error=toggle-failed");
  }

  await writeAudit({
    tenantId: scope.tenantId,
    action: next ? "discount.activated" : "discount.deactivated",
    entityType: "discount",
    entityId: id,
  });

  revalidatePath("/admin/discounts");
  redirect("/admin/discounts?toggled=1");
}
