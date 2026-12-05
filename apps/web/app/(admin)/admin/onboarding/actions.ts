"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { resolveAdminScope } from "@/lib/reports/access";
import { writeAudit } from "@/lib/audit";
import { dismissOnboarding } from "@/lib/platform/health";

const BASE = "/admin/onboarding";

/** 47.4 — owner "ho gaya" kehta hai to checklist band. */
export async function dismissOnboardingAction(): Promise<void> {
  const scope = await resolveAdminScope();
  if (!scope) redirect(`/login?next=${BASE}`);

  const result = await dismissOnboarding(scope.tenantId);
  if (!result.ok) redirect(`${BASE}?error=dismiss`);

  await writeAudit({
    tenantId: scope.tenantId,
    action: "onboarding.dismissed",
    entityType: "tenant",
    entityId: scope.tenantId,
  });

  revalidatePath(BASE);
  redirect(`${BASE}?saved=1`);
}
