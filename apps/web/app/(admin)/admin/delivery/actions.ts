"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { resolveAdminScope } from "@/lib/reports/access";
import { writeAudit } from "@/lib/audit";
import { assignRider, setRunStatus } from "@/lib/delivery/data";
import { isRunStatus } from "@/lib/delivery/runs";
import { error as logError } from "@/lib/logger";

/** Phase 37 — rider assign (ya dobara assign). */
export async function assignRiderAction(formData: FormData): Promise<void> {
  const scope = await resolveAdminScope();
  if (!scope) redirect("/login?next=/admin/delivery");

  const orderId = String(formData.get("orderId") ?? "");
  const riderId = String(formData.get("riderId") ?? "");
  const etaRaw = String(formData.get("etaMinutes") ?? "");

  if (!orderId || !riderId) redirect("/admin/delivery?error=rider-required");

  const etaMinutes = etaRaw ? Math.min(240, Math.max(1, Number(etaRaw) || 0)) : null;

  const result = await assignRider({
    tenantId: scope.tenantId,
    branchId: scope.branchId,
    orderId,
    riderId,
    etaMinutes,
  });

  if (!result.ok) {
    logError("delivery.assign_failed", { error: result.error });
    redirect(`/admin/delivery?error=${encodeURIComponent(result.error)}`);
  }

  await writeAudit({
    tenantId: scope.tenantId,
    action: "delivery.assign",
    entityType: "order",
    entityId: orderId,
    after: { riderId, etaMinutes },
  });

  revalidatePath("/admin/delivery");
}

/** Phase 37 — admin bhi halat badal sakta hai (rider ka phone kho gaya ho). */
export async function setRunStatusAction(formData: FormData): Promise<void> {
  const scope = await resolveAdminScope();
  if (!scope) redirect("/login?next=/admin/delivery");

  const token = String(formData.get("token") ?? "");
  const status = String(formData.get("status") ?? "");

  if (!isRunStatus(status)) redirect("/admin/delivery?error=invalid-status");

  const result = await setRunStatus(token, status, String(formData.get("note") ?? "") || null);
  if (!result.ok) {
    logError("delivery.status_failed", { error: result.error });
    redirect(`/admin/delivery?error=${encodeURIComponent(result.error)}`);
  }

  await writeAudit({
    tenantId: scope.tenantId,
    action: "delivery.status",
    entityType: "delivery_run",
    entityId: token.slice(0, 8),
    after: { status },
  });

  revalidatePath("/admin/delivery");
}
