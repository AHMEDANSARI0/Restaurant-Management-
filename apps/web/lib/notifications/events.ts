/**
 * Phase 12 — event helpers.
 *
 * Har function: settings dekho → recipients nikalo → template render karo →
 * outbox mein daalo. Sab best-effort hain: order save ho jaye magar alert na
 * jaye to bhi app nahi rukta (sirf log hota hai).
 */

import { formatMoney } from "@/lib/inventory/format";
import { parseRecipients, toE164 } from "@/lib/notifications/phone";
import { loadStock } from "@/lib/inventory/data";
import { formatQuantity } from "@/lib/inventory/format";
import { enqueueNotification } from "@/lib/notifications/queue";
import { getNotificationSettings, type NotificationSettings } from "@/lib/notifications/settings";
import { dedupeKey, renderTemplate, type NotificationEvent } from "@/lib/notifications/templates";

type Channel = "whatsapp" | "sms";

export type EventPayload = {
  tenantId: string;
  branchId?: string | null;
  branchName?: string;
  locale?: "en" | "ur";
  createdBy?: string | null;
  dedupeKey?: string | null;
  scheduledFor?: string | null;
};

function logFail(event: string, message: string): void {
  console.error(`notification.${event}.failed`, message);
}

/** Settings se channel + recipients nikalo (event type ke hisaab se). */
function resolvePlan(
  settings: NotificationSettings,
  kind: "whatsapp" | "sms",
  enabled: boolean,
): { channel: Channel; recipients: string[] }[] {
  if (!enabled) return [];

  const plan: { channel: Channel; recipients: string[] }[] = [];

  if (kind === "whatsapp" && settings.whatsappEnabled) {
    const recipients = parseRecipients(
      [settings.ownerWhatsapp, settings.managerWhatsapp].filter(Boolean).join(","),
    );
    if (recipients.length > 0) plan.push({ channel: "whatsapp", recipients });
  }

  if (settings.smsEnabled) {
    const recipients = parseRecipients([settings.ownerSms, settings.ownerWhatsapp].filter(Boolean).join(","));
    if (recipients.length > 0 && !plan.some((entry) => entry.channel === "sms")) {
      plan.push({ channel: "sms", recipients });
    }
  }

  return plan;
}

async function emit(
  event: NotificationEvent,
  payload: EventPayload,
  body: string,
  settings: NotificationSettings,
  options?: { kind?: "whatsapp" | "sms"; enabled?: boolean; dedupeSuffix?: Array<string | number> },
): Promise<{ queued: number }> {
  const enabled = options?.enabled ?? true;
  if (!body.trim()) return { queued: 0 };

  const plan = resolvePlan(settings, options?.kind ?? "whatsapp", enabled);
  if (plan.length === 0) return { queued: 0 };

  let queued = 0;
  for (const target of plan) {
    const key = payload.dedupeKey
      ? `${payload.dedupeKey}:${target.channel}`
      : options?.dedupeSuffix
        ? dedupeKey(event, [...options.dedupeSuffix, target.channel])
        : null;

    const result = await enqueueNotification({
      tenantId: payload.tenantId,
      branchId: payload.branchId ?? null,
      event,
      channel: target.channel,
      recipients: target.recipients,
      body,
      locale: payload.locale ?? settings.locale,
      dedupeKey: key,
      scheduledFor: payload.scheduledFor ?? null,
      createdBy: payload.createdBy ?? null,
    });

    if (result.ok) queued += 1;
    else if (result.error !== "no-recipients") logFail(event, result.error);
  }

  return { queued };
}

export type OrderAlertInput = EventPayload & {
  orderId: string;
  orderNumber: number;
  orderType: string;
  items: string;
  totalMinor: number;
  currencyExponent?: number;
};

export async function notifyOrderCreated(input: OrderAlertInput): Promise<{ queued: number }> {
  try {
    const settings = await getNotificationSettings(input.tenantId);
    const body = renderTemplate("order_created", input.locale ?? settings.locale, {
      order_number: input.orderNumber,
      branch: input.branchName ?? "",
      order_type: input.orderType,
      items: input.items,
      total: formatMoney(input.totalMinor, input.currencyExponent ?? 2),
    });

    return await emit("order_created", input, body, settings, {
      enabled: settings.alertOnOrder,
      dedupeSuffix: [input.tenantId, input.orderId],
    });
  } catch (error) {
    logFail("order_created", error instanceof Error ? error.message : "unknown");
    return { queued: 0 };
  }
}

export async function notifyOrderReady(
  input: EventPayload & { orderId: string; orderNumber: number },
): Promise<{ queued: number }> {
  try {
    const settings = await getNotificationSettings(input.tenantId);
    const body = renderTemplate("order_ready", input.locale ?? settings.locale, {
      order_number: input.orderNumber,
      branch: input.branchName ?? "",
    });

    return await emit("order_ready", input, body, settings, {
      enabled: settings.alertOnReady,
      dedupeSuffix: [input.tenantId, input.orderId],
    });
  } catch (error) {
    logFail("order_ready", error instanceof Error ? error.message : "unknown");
    return { queued: 0 };
  }
}

export type LowStockInput = EventPayload & {
  items: Array<{ name: string; stockLabel: string; reorderLabel: string }>;
  day?: string;
};

export async function notifyLowStock(input: LowStockInput): Promise<{ queued: number }> {
  try {
    if (input.items.length === 0) return { queued: 0 };

    const settings = await getNotificationSettings(input.tenantId);
    const lines = input.items
      .slice(0, 15)
      .map((item) => `• ${item.name}: ${item.stockLabel} (reorder ${item.reorderLabel})`)
      .join("\n");

    const body = renderTemplate("low_stock", input.locale ?? settings.locale, {
      branch: input.branchName ?? "",
      items: lines,
    });

    return await emit("low_stock", input, body, settings, {
      enabled: settings.alertOnLowStock,
      dedupeSuffix: [input.tenantId, input.branchId ?? "all", input.day ?? new Date().toISOString().slice(0, 10)],
    });
  } catch (error) {
    logFail("low_stock", error instanceof Error ? error.message : "unknown");
    return { queued: 0 };
  }
}

export async function notifyDailySummary(
  input: EventPayload & { summaryText: string; day: string },
): Promise<{ queued: number }> {
  try {
    const settings = await getNotificationSettings(input.tenantId);
    if (!settings.dailySummary) return { queued: 0 };

    const body = renderTemplate("daily_summary", input.locale ?? settings.locale, {
      summary: input.summaryText,
    });

    return await emit("daily_summary", input, body, settings, {
      enabled: true,
      dedupeSuffix: [input.tenantId, input.branchId ?? "all", input.day],
    });
  } catch (error) {
    logFail("daily_summary", error instanceof Error ? error.message : "unknown");
    return { queued: 0 };
  }
}

export async function notifyRefund(
  input: EventPayload & {
    refundId: string;
    orderNumber: number;
    amountMinor: number;
    reason: string;
    currencyExponent?: number;
  },
): Promise<{ queued: number }> {
  try {
    const settings = await getNotificationSettings(input.tenantId);
    const body = renderTemplate("refund_created", input.locale ?? settings.locale, {
      order_number: input.orderNumber,
      amount: formatMoney(input.amountMinor, input.currencyExponent ?? 2),
      reason: input.reason,
    });

    return await emit("refund_created", input, body, settings, {
      enabled: settings.alertOnRefund,
      dedupeSuffix: [input.tenantId, input.refundId],
    });
  } catch (error) {
    logFail("refund_created", error instanceof Error ? error.message : "unknown");
    return { queued: 0 };
  }
}

export async function notifyShiftClosed(
  input: EventPayload & { shiftId: string; shiftLabel: string; varianceMinor: number; currencyExponent?: number },
): Promise<{ queued: number }> {
  try {
    const settings = await getNotificationSettings(input.tenantId);
    const body = renderTemplate("shift_closed", input.locale ?? settings.locale, {
      shift: input.shiftLabel,
      variance: formatMoney(input.varianceMinor, input.currencyExponent ?? 2),
    });

    return await emit("shift_closed", input, body, settings, { enabled: true, dedupeSuffix: [input.tenantId, input.shiftId] });
  } catch (error) {
    logFail("shift_closed", error instanceof Error ? error.message : "unknown");
    return { queued: 0 };
  }
}

/** Settings page ka "Test message" button. */
export async function notifyTest(
  input: EventPayload & { phoneOverride?: string },
): Promise<{ queued: number }> {
  try {
    const settings = await getNotificationSettings(input.tenantId);

    const recipients = input.phoneOverride
      ? parseRecipients(input.phoneOverride)
      : parseRecipients([settings.ownerWhatsapp, settings.managerWhatsapp].filter(Boolean).join(","));

    if (recipients.length === 0) return { queued: 0 };

    const body = renderTemplate("test", input.locale ?? settings.locale, {});

    const result = await enqueueNotification({
      tenantId: input.tenantId,
      branchId: input.branchId ?? null,
      event: "test",
      channel: "whatsapp",
      recipients,
      body,
      locale: input.locale ?? settings.locale,
      dedupeKey: null,
      createdBy: input.createdBy ?? null,
    });

    return { queued: result.ok ? 1 : 0 };
  } catch (error) {
    logFail("test", error instanceof Error ? error.message : "unknown");
    return { queued: 0 };
  }
}


/**
 * Branch ka stock dekh kar low-stock alert — movement/count ke baad call hota hai.
 * Stock view se aata hai, is liye already-low items bhi shamil hote hain.
 */
export async function notifyLowStockForBranch(input: {
  tenantId: string;
  branchId: string;
  branchName?: string;
  createdBy?: string | null;
  day?: string;
}): Promise<{ queued: number }> {
  try {
    const stock = await loadStock(input.branchId);
    const low = stock
      .filter((row) => row.isLow)
      .slice(0, 15)
      .map((row) => ({
        name: row.name,
        stockLabel: formatQuantity(row.stockMilli, row.unit),
        reorderLabel: formatQuantity(row.reorderLevelMilli, row.unit),
      }));

    if (low.length === 0) return { queued: 0 };

    return await notifyLowStock({
      tenantId: input.tenantId,
      branchId: input.branchId,
      branchName: input.branchName,
      createdBy: input.createdBy ?? null,
      day: input.day ?? new Date().toISOString().slice(0, 10),
      items: low,
    });
  } catch (error) {
    logFail("low_stock_for_branch", error instanceof Error ? error.message : "unknown");
    return { queued: 0 };
  }
}

/** Settings mein numbers ka aakhri check — UI validation ke liye. */
export function validPhoneList(raw: string | null | undefined): boolean {
  if (!raw || !raw.trim()) return false;
  const chunks = raw
    .split(/[,;\n]/)
    .map((chunk) => chunk.trim())
    .filter(Boolean);
  if (chunks.length === 0) return false;
  return chunks.every((chunk) => toE164(chunk) !== null);
}
