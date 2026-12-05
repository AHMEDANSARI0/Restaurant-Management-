"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { resolveAdminScope } from "@/lib/reports/access";
import { writeAudit } from "@/lib/audit";
import { openTicket } from "@/lib/platform/support";

const BASE = "/admin/data";

/**
 * 47.5 — owner account band karne ki darkhwast bhejta hai.
 * Owner khud delete nahi kar sakta (galat click se poora record na jaye) —
 * platform admin verify karke offboard karta hai.
 */
export async function requestOffboardAction(formData: FormData): Promise<void> {
  const scope = await resolveAdminScope();
  if (!scope) redirect(`/login?next=${BASE}`);

  const reason = String(formData.get("reason") ?? "").trim();
  if (reason.length < 3) redirect(`${BASE}?error=input`);

  const result = await openTicket({
    tenantId: scope.tenantId,
    subject: "Account band karne ki darkhwast",
    body: reason.slice(0, 2000),
    source: "app",
  });

  if (!result.ok) redirect(`${BASE}?error=open`);

  await writeAudit({
    tenantId: scope.tenantId,
    action: "tenant.offboard_requested",
    entityType: "tenant",
    entityId: scope.tenantId,
  });

  revalidatePath(BASE);
  redirect(`${BASE}?saved=request`);
}
