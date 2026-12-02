"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/admin";
import { resolveAdminScope } from "@/lib/reports/access";

const customerSchema = z.object({
  customerId: z.string().uuid(),
  name: z.string().max(80).optional(),
  email: z.string().max(120).optional(),
  notes: z.string().max(500).optional(),
  tags: z.string().max(200).optional(),
  birthday: z.string().max(10).optional(),
  optedIn: z.enum(["on", "off"]).default("off"),
});

export async function saveCustomerAction(formData: FormData) {
  const scope = await resolveAdminScope();
  if (!scope) redirect("/login?next=/admin/customers");

  const parsed = customerSchema.safeParse({
    customerId: formData.get("customerId"),
    name: formData.get("name") ?? undefined,
    email: formData.get("email") ?? undefined,
    notes: formData.get("notes") ?? undefined,
    tags: formData.get("tags") ?? undefined,
    birthday: formData.get("birthday") ?? undefined,
    optedIn: formData.get("optedIn") ?? "off",
  });

  if (!parsed.success) redirect("/admin/customers?error=invalid");

  const tags = (parsed.data.tags ?? "")
    .split(",")
    .map((tag) => tag.trim().toLowerCase())
    .filter(Boolean)
    .slice(0, 8);

  const optedIn = parsed.data.optedIn === "on";

  const admin = createAdminClient();
  const { error } = await admin
    .from("customers")
    .update({
      name: parsed.data.name?.trim() || null,
      email: parsed.data.email?.trim() || null,
      notes: parsed.data.notes?.trim() || null,
      birthday: parsed.data.birthday && /^\d{4}-\d{2}-\d{2}$/.test(parsed.data.birthday) ? parsed.data.birthday : null,
      tags,
      is_opted_in: optedIn,
      consent_at: optedIn ? new Date().toISOString() : null,
      consent_source: optedIn ? "admin" : null,
    })
    .eq("id", parsed.data.customerId)
    .eq("tenant_id", scope.tenantId);

  if (error) {
    console.error("customer save failed", error.message);
    redirect(`/admin/customers/${parsed.data.customerId}?error=save-failed`);
  }

  revalidatePath("/admin/customers");
  revalidatePath(`/admin/customers/${parsed.data.customerId}`);
  redirect(`/admin/customers/${parsed.data.customerId}?ok=saved`);
}

const pointsSchema = z.object({
  customerId: z.string().uuid(),
  points: z.coerce.number().int().min(-100000).max(100000),
  note: z.string().max(120).optional(),
  intent: z.enum(["adjust", "redeem"]),
});

export async function pointsAction(formData: FormData) {
  const scope = await resolveAdminScope();
  if (!scope) redirect("/login?next=/admin/customers");

  const parsed = pointsSchema.safeParse({
    customerId: formData.get("customerId"),
    points: formData.get("points"),
    note: formData.get("note") ?? undefined,
    intent: formData.get("intent") ?? "adjust",
  });

  if (!parsed.success) redirect("/admin/customers?error=invalid-points");
  if (parsed.data.points === 0) redirect(`/admin/customers/${parsed.data.customerId}?error=invalid-points`);

  const admin = createAdminClient();

  if (parsed.data.intent === "redeem") {
    const { data, error } = await admin.rpc("loyalty_redeem_points", {
      p_payload: {
        customer_id: parsed.data.customerId,
        points: Math.abs(parsed.data.points),
      },
    });

    if (error) {
      console.error("redeem failed", error.message);
      const reason = error.message.includes("minimum") ? "below-minimum" : "redeem-failed";
      redirect(`/admin/customers/${parsed.data.customerId}?error=${reason}`);
    }

    const row = Array.isArray(data) ? (data[0] as { voucher_code?: string } | undefined) : undefined;
    revalidatePath("/admin/customers");
    revalidatePath("/admin/loyalty");
    redirect(
      `/admin/customers/${parsed.data.customerId}?ok=redeemed&code=${encodeURIComponent(row?.voucher_code ?? "")}`,
    );
  }

  const { error } = await admin.rpc("loyalty_adjust_points", {
    p_payload: {
      customer_id: parsed.data.customerId,
      points: parsed.data.points,
      note: parsed.data.note ?? null,
    },
  });

  if (error) {
    console.error("points adjust failed", error.message);
    redirect(`/admin/customers/${parsed.data.customerId}?error=adjust-failed`);
  }

  revalidatePath("/admin/customers");
  revalidatePath("/admin/loyalty");
  redirect(`/admin/customers/${parsed.data.customerId}?ok=adjusted`);
}
