"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { resolveAdminScope } from "@/lib/reports/access";
import { writeAudit } from "@/lib/audit";
import { createAdminClient } from "@/lib/supabase/admin";

const BASE = "/admin/billing";

/** 47.1 — "plan upgrade chahiye" ka paigham (support ticket 47.3 mein khulta hai). */
export async function requestUpgradeAction(formData: FormData): Promise<void> {
  const scope = await resolveAdminScope();
  if (!scope) redirect(`/login?next=${BASE}`);

  const wanted = String(formData.get("planCode") ?? "").trim().slice(0, 40);
  const note = String(formData.get("note") ?? "").trim().slice(0, 400);
  if (!wanted) redirect(`${BASE}?error=plan`);

  const admin = createAdminClient();
  const { error } = await admin.from("support_tickets").insert({
    tenant_id: scope.tenantId,
    subject: `Plan change request: ${wanted}`,
    body: note || `Owner ne ${wanted} plan maanga hai.`,
    priority: "normal",
    status: "open",
    source: "billing",
  });

  if (error) {
    redirect(`${BASE}?error=request`);
  }

  await writeAudit({
    tenantId: scope.tenantId,
    action: "billing.upgrade_requested",
    entityType: "subscription",
    entityId: scope.tenantId,
    after: { plan: wanted },
  });

  revalidatePath(BASE);
  redirect(`${BASE}?saved=request`);
}
