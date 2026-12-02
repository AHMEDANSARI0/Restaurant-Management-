"use server";

import { redirect } from "next/navigation";
import { createAdminClient } from "@/lib/supabase/admin";
import { writeAudit } from "@/lib/audit";

export async function setTenantStatusAction(formData: FormData): Promise<void> {
  const tenantId = String(formData.get("tenantId") ?? "");
  const status = String(formData.get("status") ?? "");
  if (!tenantId || !["active", "suspended", "trial", "cancelled"].includes(status)) {
    redirect("/platform?error=invalid");
  }

  const admin = createAdminClient();
  const { data: before } = await admin
    .from("tenants")
    .select("status")
    .eq("id", tenantId)
    .single();

  await admin.from("tenants").update({ status }).eq("id", tenantId);

  await writeAudit({
    tenantId,
    action: "platform.tenant_status",
    entityType: "tenant",
    entityId: tenantId,
    before,
    after: { status },
  });

  redirect("/platform?saved=status-updated");
}
