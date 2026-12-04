import { createAdminClient } from "@/lib/supabase/admin";
import type { NotificationLocale } from "@/lib/notifications/templates";

export type NotificationSettings = {
  tenantId: string;
  whatsappEnabled: boolean;
  smsEnabled: boolean;
  ownerWhatsapp: string;
  managerWhatsapp: string;
  ownerSms: string;
  alertOnOrder: boolean;
  alertOnReady: boolean;
  alertOnLowStock: boolean;
  alertOnRefund: boolean;
  dailySummary: boolean;
  dailySummaryTime: string;
  locale: NotificationLocale;
};

export const DEFAULT_SETTINGS: Omit<NotificationSettings, "tenantId"> = {
  whatsappEnabled: false,
  smsEnabled: false,
  ownerWhatsapp: "",
  managerWhatsapp: "",
  ownerSms: "",
  alertOnOrder: false,
  alertOnReady: false,
  alertOnLowStock: true,
  alertOnRefund: true,
  dailySummary: true,
  dailySummaryTime: "23:00",
  locale: "en",
};

export async function getNotificationSettings(tenantId: string): Promise<NotificationSettings> {
  const admin = createAdminClient();
  const { data } = await admin
    .from("notification_settings")
    .select(
      "tenant_id, whatsapp_enabled, sms_enabled, owner_whatsapp, manager_whatsapp, owner_sms, alert_on_order, alert_on_ready, alert_on_low_stock, alert_on_refund, daily_summary, daily_summary_time, locale",
    )
    .eq("tenant_id", tenantId)
    .maybeSingle();

  if (!data) return { tenantId, ...DEFAULT_SETTINGS };

  return {
    tenantId,
    whatsappEnabled: Boolean(data.whatsapp_enabled),
    smsEnabled: Boolean(data.sms_enabled),
    ownerWhatsapp: (data.owner_whatsapp as string | null) ?? "",
    managerWhatsapp: (data.manager_whatsapp as string | null) ?? "",
    ownerSms: (data.owner_sms as string | null) ?? "",
    alertOnOrder: Boolean(data.alert_on_order),
    alertOnReady: Boolean(data.alert_on_ready),
    alertOnLowStock: Boolean(data.alert_on_low_stock),
    alertOnRefund: Boolean(data.alert_on_refund),
    dailySummary: Boolean(data.daily_summary),
    dailySummaryTime: ((data.daily_summary_time as string | null) ?? "23:00").slice(0, 5),
    locale: ((data.locale as string | null) === "ur" ? "ur" : "en") as NotificationLocale,
  };
}

export async function saveNotificationSettings(
  input: Omit<NotificationSettings, "dailySummaryTime"> & { dailySummaryTime: string },
): Promise<{ ok: true } | { ok: false; error: string }> {
  const admin = createAdminClient();
  const { error } = await admin.rpc("notification_settings_save", {
    p: {
      tenant_id: input.tenantId,
      whatsapp_enabled: input.whatsappEnabled,
      sms_enabled: input.smsEnabled,
      owner_whatsapp: input.ownerWhatsapp || null,
      manager_whatsapp: input.managerWhatsapp || null,
      owner_sms: input.ownerSms || null,
      alert_on_order: input.alertOnOrder,
      alert_on_ready: input.alertOnReady,
      alert_on_low_stock: input.alertOnLowStock,
      alert_on_refund: input.alertOnRefund,
      daily_summary: input.dailySummary,
      daily_summary_time: input.dailySummaryTime,
      locale: input.locale,
    },
  });

  if (error) return { ok: false, error: error.message };
  return { ok: true };
}

/**
 * Kis event par kaun se number par message jaye.
 * WhatsApp + SMS dono enable hon to dono channels par bhejte hain.
 */
export function resolveTargets(
  settings: NotificationSettings,
): { whatsapp: string[]; sms: string[] } {
  const whatsapp = settings.whatsappEnabled
    ? [settings.ownerWhatsapp, settings.managerWhatsapp].filter(Boolean).join(",")
    : "";
  const sms = settings.smsEnabled ? [settings.ownerSms, settings.ownerWhatsapp].filter(Boolean).join(",") : "";

  return {
    whatsapp: splitList(whatsapp),
    sms: splitList(sms),
  };
}

function splitList(raw: string): string[] {
  return raw
    .split(/[,;\n]/)
    .map((value) => value.trim())
    .filter(Boolean);
}
