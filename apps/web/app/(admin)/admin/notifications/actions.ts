"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { resolveAdminScope } from "@/lib/reports/access";
import { writeAudit } from "@/lib/audit";
import { saveNotificationSettings } from "@/lib/notifications/settings";
import { notifyTest } from "@/lib/notifications/events";
import { retryNotification } from "@/lib/notifications/queue";
import { dispatchPending } from "@/lib/notifications/send";
import { validPhoneList } from "@/lib/notifications/events";
import { notificationSettingsSchema } from "@restaurant/validators";
import { error as logError } from "@/lib/logger";

export async function saveSettingsAction(formData: FormData): Promise<void> {
  const scope = await resolveAdminScope();
  if (!scope) redirect("/login?next=/admin/notifications");

  const parsed = notificationSettingsSchema.safeParse({
    whatsappEnabled: formData.get("whatsappEnabled") === "on",
    smsEnabled: formData.get("smsEnabled") === "on",
    ownerWhatsapp: String(formData.get("ownerWhatsapp") ?? ""),
    managerWhatsapp: String(formData.get("managerWhatsapp") ?? ""),
    ownerSms: String(formData.get("ownerSms") ?? ""),
    alertOnOrder: formData.get("alertOnOrder") === "on",
    alertOnReady: formData.get("alertOnReady") === "on",
    alertOnLowStock: formData.get("alertOnLowStock") === "on",
    alertOnRefund: formData.get("alertOnRefund") === "on",
    dailySummary: formData.get("dailySummary") === "on",
    dailySummaryTime: String(formData.get("dailySummaryTime") ?? "23:00"),
    locale: String(formData.get("locale") ?? "en"),
  });

  if (!parsed.success) redirect("/admin/notifications?error=invalid-settings");

  const phones = [parsed.data.ownerWhatsapp, parsed.data.managerWhatsapp, parsed.data.ownerSms].filter(
    (value) => value.trim().length > 0,
  );
  if (phones.some((value) => !validPhoneList(value))) {
    redirect("/admin/notifications?error=invalid-phone");
  }

  const result = await saveNotificationSettings({
    tenantId: scope.tenantId,
    ...parsed.data,
  });

  if (!result.ok) {
    logError("notifications.settings_save_failed", { error: result.error });
    redirect("/admin/notifications?error=save-failed");
  }

  await writeAudit({
    tenantId: scope.tenantId,
    action: "notifications.settings_saved",
    entityType: "notification_settings",
    entityId: scope.tenantId,
    after: {
      whatsappEnabled: parsed.data.whatsappEnabled,
      smsEnabled: parsed.data.smsEnabled,
      alerts: {
        order: parsed.data.alertOnOrder,
        ready: parsed.data.alertOnReady,
        lowStock: parsed.data.alertOnLowStock,
        refund: parsed.data.alertOnRefund,
        dailySummary: parsed.data.dailySummary,
      },
      locale: parsed.data.locale,
    },
  });

  revalidatePath("/admin/notifications");
  redirect("/admin/notifications?saved=settings");
}

export async function sendTestAction(): Promise<void> {
  const scope = await resolveAdminScope();
  if (!scope) redirect("/login?next=/admin/notifications");

  const result = await notifyTest({ tenantId: scope.tenantId, branchId: scope.branchId });
  if (result.queued === 0) redirect("/admin/notifications?error=no-recipients");

  // Turant bhej do (cron ka intezaar nahi)
  await dispatchPending({ limit: 5 });

  revalidatePath("/admin/notifications");
  redirect("/admin/notifications?saved=test");
}

export async function dispatchNowAction(): Promise<void> {
  const scope = await resolveAdminScope();
  if (!scope) redirect("/login?next=/admin/notifications");

  const result = await dispatchPending({ limit: 25 });

  revalidatePath("/admin/notifications");
  redirect(`/admin/notifications?saved=dispatched&sent=${result.sent}&failed=${result.failed}`);
}

export async function retryAction(formData: FormData): Promise<void> {
  const scope = await resolveAdminScope();
  if (!scope) redirect("/login?next=/admin/notifications");

  const id = String(formData.get("id") ?? "");
  if (!/^[0-9a-fA-F-]{36}$/.test(id)) redirect("/admin/notifications?error=invalid");

  const ok = await retryNotification(id);
  if (!ok) redirect("/admin/notifications?error=retry-failed");

  revalidatePath("/admin/notifications");
  redirect("/admin/notifications?saved=retried");
}

/** Helper — cron secret set hai ya nahi (UI hint ke liye). */
export async function cronSecretConfigured(): Promise<boolean> {
  await cookies();
  return Boolean(process.env.CRON_SECRET?.trim());
}
