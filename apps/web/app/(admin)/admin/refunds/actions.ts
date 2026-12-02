"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { z } from "zod";
import { toMinor } from "@restaurant/money";
import { createAdminClient } from "@/lib/supabase/admin";
import { createServerClient_ } from "@/lib/supabase/server";
import { resolveAdminScope } from "@/lib/reports/access";
import { writeAudit } from "@/lib/audit";
import { error as logError } from "@/lib/logger";

const refundSchema = z.object({
  orderId: z.string().uuid(),
  amount: z.string().min(1),
  methodCode: z.string().min(1),
  reason: z.string().min(3).max(300),
});

async function actorId(): Promise<string | null> {
  const supabase = await createServerClient_();
  const { data } = await supabase.auth.getUser();
  if (!data.user) return null;

  const admin = createAdminClient();
  const { data: profile } = await admin
    .from("profiles")
    .select("id")
    .eq("auth_user_id", data.user.id)
    .maybeSingle();

  return (profile?.id as string | undefined) ?? null;
}

export async function recordRefundAction(formData: FormData): Promise<void> {
  const slug = (await headers()).get("x-tenant-slug");
  const scope = await resolveAdminScope();
  if (!slug || !scope) redirect("/admin/refunds?error=no-tenant");

  const parsed = refundSchema.safeParse({
    orderId: formData.get("orderId"),
    amount: formData.get("amount"),
    methodCode: formData.get("methodCode"),
    reason: formData.get("reason"),
  });

  if (!parsed.success) redirect("/admin/refunds?error=invalid-input");

  const amountMinor = (() => {
    const cleaned = parsed.data.amount.replace(/[,\s]/g, "");
    if (!/^\d+(\.\d{1,4})?$/.test(cleaned)) return null;
    try {
      return toMinor(cleaned, 2);
    } catch {
      return null;
    }
  })();

  if (amountMinor === null || amountMinor <= 0) {
    redirect("/admin/refunds?error=invalid-amount");
  }

  const admin = createAdminClient();
  const { data, error } = await admin.rpc("record_refund", {
    p_payload: {
      tenant_id: scope.tenantId,
      order_id: parsed.data.orderId,
      client_refund_id: crypto.randomUUID(),
      amount_minor: amountMinor,
      method_code: parsed.data.methodCode,
      reason: parsed.data.reason,
      approved_by: await actorId(),
    },
  });

  if (error) {
    logError("admin.refund.failed", { error: error.message });
    const message = error.message.includes("exceeds refundable")
      ? "amount-too-high"
      : error.message.includes("voided order")
        ? "voided-order"
        : "refund-failed";
    redirect(`/admin/refunds?error=${message}&order=${parsed.data.orderId}`);
  }

  const row = (Array.isArray(data) ? data[0] : data) as { refund_id: string; refundable_minor: number };

  await writeAudit({
    tenantId: scope.tenantId,
    action: "refund.recorded",
    entityType: "order",
    entityId: parsed.data.orderId,
    after: {
      refundId: row?.refund_id,
      amountMinor,
      method: parsed.data.methodCode,
      refundableMinor: Number(row?.refundable_minor ?? 0),
    },
  });

  revalidatePath("/admin/refunds");
  redirect(`/admin/refunds?order=${parsed.data.orderId}&refunded=1`);
}

export async function voidRefundAction(formData: FormData): Promise<void> {
  const scope = await resolveAdminScope();
  if (!scope) redirect("/admin/refunds?error=no-tenant");

  const refundId = String(formData.get("refundId") ?? "");
  if (!/^[0-9a-f-]{36}$/i.test(refundId)) redirect("/admin/refunds?error=invalid-input");

  const admin = createAdminClient();
  const { error } = await admin.rpc("void_refund", {
    p_tenant: scope.tenantId,
    p_refund: refundId,
    p_by: await actorId(),
    p_reason: String(formData.get("reason") ?? "Voided from admin"),
  });

  if (error) {
    logError("admin.refund.void_failed", { error: error.message });
    redirect(`/admin/refunds?error=${error.message.includes("already voided") ? "already-voided" : "void-failed"}`);
  }

  await writeAudit({
    tenantId: scope.tenantId,
    action: "refund.voided",
    entityType: "refund",
    entityId: refundId,
  });

  revalidatePath("/admin/refunds");
  redirect("/admin/refunds?voided=1");
}
