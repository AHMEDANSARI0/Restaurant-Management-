"use server";

import { redirect } from "next/navigation";
import { headers } from "next/headers";
import bcrypt from "bcryptjs";
import { createAdminClient } from "@/lib/supabase/admin";
import { profileSchema } from "@restaurant/validators";
import { writeAudit } from "@/lib/audit";

export async function createStaffAction(formData: FormData): Promise<void> {
  const slug = (await headers()).get("x-tenant-slug");
  if (!slug) redirect("/admin/staff?error=no-tenant");

  const admin = createAdminClient();
  const { data: tenant } = await admin.from("tenants").select("id").eq("slug", slug!).single();
  if (!tenant) redirect("/admin/staff?error=no-tenant");

  const parsed = profileSchema.safeParse({
    fullName: formData.get("fullName"),
    phone: formData.get("phone") || undefined,
    role: formData.get("role"),
    branchId: formData.get("branchId") || null,
    pin: formData.get("pin") || undefined,
  });
  if (!parsed.success) redirect("/admin/staff?error=invalid");

  const pinHash = parsed.data.pin
    ? await bcrypt.hash(parsed.data.pin, 10)
    : null;

  const { data: profile, error } = await admin
    .from("profiles")
    .insert({
      tenant_id: tenant.id,
      branch_id: parsed.data.branchId,
      role: parsed.data.role,
      full_name: parsed.data.fullName,
      phone: parsed.data.phone ?? null,
      pin_hash: pinHash,
    })
    .select("id")
    .single();

  if (error || !profile) redirect("/admin/staff?error=create-failed");

  await writeAudit({
    tenantId: tenant.id,
    action: "staff.create",
    entityType: "profile",
    entityId: profile.id,
    after: { role: parsed.data.role, fullName: parsed.data.fullName },
  });

  redirect("/admin/staff?saved=created");
}
