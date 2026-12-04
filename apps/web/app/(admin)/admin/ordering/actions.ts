"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { resolveAdminScope } from "@/lib/reports/access";
import { writeAudit } from "@/lib/audit";
import { saveOrderingSettings } from "@/lib/website/ordering";

const BASE = "/admin/ordering";

function num(formData: FormData, key: string, fallback: number): number {
  const value = Number.parseInt(String(formData.get(key) ?? ""), 10);
  return Number.isFinite(value) ? value : fallback;
}

export async function saveOrderingAction(formData: FormData): Promise<void> {
  const scope = await resolveAdminScope();
  if (!scope) redirect("/login?next=/admin/ordering");

  const result = await saveOrderingSettings(scope.tenantId, {
    busyPaused: formData.get("busyPaused") === "on",
    busyNote: String(formData.get("busyNote") ?? "").trim().slice(0, 200) || null,
    slotIntervalMinutes: num(formData, "slotIntervalMinutes", 15),
    leadTimeMinutes: num(formData, "leadTimeMinutes", 20),
    slotHorizonDays: num(formData, "slotHorizonDays", 2),
    otpThresholdMinor: num(formData, "otpThreshold", 5000) * 100,
    otpAttemptsLimit: num(formData, "otpAttempts", 3),
    trackingWhatsapp: formData.get("trackingWhatsapp") === "on",
  });

  if (!result.ok) redirect(`${BASE}?error=save`);

  await writeAudit({
    tenantId: scope.tenantId,
    action: "ordering.settings.save",
    entityType: "ordering_settings",
    entityId: scope.tenantId,
    after: { busyPaused: result.settings.busyPaused, slotIntervalMinutes: result.settings.slotIntervalMinutes },
  });

  revalidatePath(BASE);
  redirect(`${BASE}?saved=1`);
}
