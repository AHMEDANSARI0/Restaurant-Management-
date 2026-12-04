import { createHash, createHmac, randomInt } from "node:crypto";
import { createAdminClient } from "@/lib/supabase/admin";
import { enqueueNotification } from "@/lib/notifications/queue";
import { renderTemplate, dedupeKey } from "@/lib/notifications/templates";
import { digitsOnly, toE164 } from "@/lib/notifications/phone";

export type OrderingSettings = {
  busyPaused: boolean;
  busyNote: string | null;
  slotIntervalMinutes: number;
  leadTimeMinutes: number;
  slotHorizonDays: number;
  otpThresholdMinor: number;
  otpAttemptsLimit: number;
  trackingWhatsapp: boolean;
};

export const DEFAULT_ORDERING_SETTINGS: OrderingSettings = {
  busyPaused: false,
  busyNote: null,
  slotIntervalMinutes: 15,
  leadTimeMinutes: 20,
  slotHorizonDays: 2,
  otpThresholdMinor: 500000,
  otpAttemptsLimit: 3,
  trackingWhatsapp: true,
};

export type OrderSlot = { at: string; label: string };

export type OrderingStatus = {
  busy: boolean;
  note: string | null;
  leadTimeMinutes: number;
  slotIntervalMinutes: number;
  otpThresholdMinor: number;
};

export type OtpDecision = {
  required: boolean;
  reason: "amount" | "attempts" | null;
  thresholdMinor: number;
};

export function money(input: string): number {
  const value = Number.parseInt(input.replace(/[^0-9]/g, ""), 10);
  return Number.isFinite(value) && value >= 0 ? value : 0;
}

/** Risky = bara total ya bohat attempts — sirf tab OTP. */
export function otpDecision(totalMinor: number, recentAttempts: number, thresholdMinor: number, attemptLimit: number): OtpDecision {
  const amountHit = thresholdMinor > 0 && totalMinor >= thresholdMinor;
  const attemptsHit = recentAttempts >= attemptLimit;

  return {
    required: amountHit || attemptsHit,
    reason: attemptsHit ? "attempts" : amountHit ? "amount" : null,
    thresholdMinor,
  };
}

export function phoneHash(phone: string, secret: string = process.env.OTP_SECRET ?? "rs-otp-dev"): string {
  return createHmac("sha256", secret).update(digitsOnly(phone)).digest("hex");
}

export function codeHash(code: string): string {
  return createHash("md5").update(code).digest("hex");
}

export function newOtpCode(): string {
  return String(randomInt(1000, 10000));
}

/** WhatsApp/SMS link guest ke phone par — order track karne ke liye. */
export function trackingMessage(input: {
  restaurant: string;
  orderNumber: number;
  url: string;
}): string {
  return `${input.restaurant}: order #${input.orderNumber} — ${input.url}`;
}

export function whatsappShareLink(phone: string, text: string): string {
  const e164 = toE164(phone) ?? digitsOnly(phone);
  return `https://wa.me/${e164.replace(/^\+/, "")}?text=${encodeURIComponent(text)}`;
}

export function slotLabel(iso: string, locale = "en-PK"): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";

  return new Intl.DateTimeFormat(locale === "ur" ? "ur-PK" : "en-PK", {
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(date);
}

function mapSettings(raw: Record<string, unknown>): OrderingSettings {
  return {
    busyPaused: Boolean(raw.busy_paused),
    busyNote: (raw.busy_note as string | null) ?? null,
    slotIntervalMinutes: Number(raw.slot_interval_minutes ?? 15),
    leadTimeMinutes: Number(raw.lead_time_minutes ?? 20),
    slotHorizonDays: Number(raw.slot_horizon_days ?? 2),
    otpThresholdMinor: Number(raw.otp_threshold_minor ?? 500000),
    otpAttemptsLimit: Number(raw.otp_attempts_limit ?? 3),
    trackingWhatsapp: raw.tracking_whatsapp === undefined ? true : Boolean(raw.tracking_whatsapp),
  };
}

export async function loadOrderingSettings(tenantId: string): Promise<OrderingSettings> {
  const admin = createAdminClient();
  const { data, error } = await admin.rpc("ordering_settings_get", { p: { tenant_id: tenantId } });
  if (error || !data) return DEFAULT_ORDERING_SETTINGS;
  return mapSettings(data as Record<string, unknown>);
}

export async function saveOrderingSettings(
  tenantId: string,
  input: Partial<OrderingSettings>,
): Promise<{ ok: true; settings: OrderingSettings } | { ok: false; error: string }> {
  const admin = createAdminClient();
  const { data, error } = await admin.rpc("ordering_settings_save", {
    p: {
      tenant_id: tenantId,
      busy_paused: input.busyPaused ?? false,
      busy_note: input.busyNote ?? "",
      slot_interval_minutes: input.slotIntervalMinutes ?? 15,
      lead_time_minutes: input.leadTimeMinutes ?? 20,
      slot_horizon_days: input.slotHorizonDays ?? 2,
      otp_threshold_minor: input.otpThresholdMinor ?? 500000,
      otp_attempts_limit: input.otpAttemptsLimit ?? 3,
      tracking_whatsapp: input.trackingWhatsapp ?? true,
    },
  });

  if (error || !data) return { ok: false, error: "save_failed" };
  return { ok: true, settings: mapSettings(data as Record<string, unknown>) };
}

export async function loadOrderingStatus(slug: string): Promise<OrderingStatus | null> {
  const admin = createAdminClient();
  const { data, error } = await admin.rpc("site_ordering_status", { p_tenant_slug: slug });
  if (error || !data) return null;

  const raw = data as Record<string, unknown>;
  return {
    busy: Boolean(raw.busy),
    note: (raw.note as string | null) ?? null,
    leadTimeMinutes: Number(raw.lead_time_minutes ?? 20),
    slotIntervalMinutes: Number(raw.slot_interval_minutes ?? 15),
    otpThresholdMinor: Number(raw.otp_threshold_minor ?? 500000),
  };
}

export async function loadOrderSlots(slug: string, days = 1): Promise<{ slots: OrderSlot[]; busy: boolean; note: string | null }> {
  const admin = createAdminClient();
  const { data, error } = await admin.rpc("site_order_slots", { p: { tenant_slug: slug, days } });
  if (error || !data) return { slots: [], busy: false, note: null };

  const raw = data as { slots?: OrderSlot[]; busy?: boolean; note?: string | null };
  return { slots: raw.slots ?? [], busy: Boolean(raw.busy), note: raw.note ?? null };
}

/**
 * OTP sirf tab jab (a) total threshold se barha ho ya (b) bohat attempts hon.
 * Code notification outbox se jata hai (WhatsApp/SMS). Channel band ho to order
 * rukta nahi — degraded jawab jata hai aur order staff approval par chala jata hai.
 */
export async function requestOrderOtp(input: {
  tenantId: string;
  branchId: string | null;
  restaurant: string;
  phone: string;
  totalMinor: number;
  recentAttempts: number;
}): Promise<
  | { ok: true; required: false }
  | { ok: true; required: true; challengeId: string; degraded: boolean }
  | { ok: false; error: string }
> {
  const settings = await loadOrderingSettings(input.tenantId);
  const decision = otpDecision(
    input.totalMinor,
    input.recentAttempts,
    settings.otpThresholdMinor,
    settings.otpAttemptsLimit,
  );

  if (!decision.required) return { ok: true, required: false };

  const phone = toE164(input.phone);
  if (!phone) return { ok: false, error: "phone" };

  const code = newOtpCode();
  const admin = createAdminClient();
  const { data: tenant } = await admin.from("tenants").select("slug").eq("id", input.tenantId).maybeSingle();
  if (!tenant) return { ok: false, error: "tenant" };

  const issued = await admin.rpc("site_otp_issue", {
    p: { tenant_slug: tenant.slug, phone_hash: phoneHash(phone), code },
  });

  const challengeId = (issued.data as { challenge_id?: string } | null)?.challenge_id ?? null;
  if (issued.error || !challengeId) return { ok: false, error: "otp_failed" };

  const queued = await enqueueNotification({
    tenantId: input.tenantId,
    branchId: input.branchId,
    event: "order_otp",
    channel: "whatsapp",
    recipients: [phone],
    body: renderTemplate("order_otp", "en", { restaurant: input.restaurant, code }),
    dedupeKey: dedupeKey("order_otp", [challengeId]),
  });

  return { ok: true, required: true, challengeId, degraded: !queued.ok };
}

export async function verifyOrderOtp(input: {
  tenantId: string;
  challengeId: string;
  code: string;
}): Promise<{ ok: boolean; reason?: string; attemptsLeft?: number }> {
  const admin = createAdminClient();
  const { data, error } = await admin.rpc("site_otp_verify", {
    p: { tenant_id: input.tenantId, challenge_id: input.challengeId, code: input.code.trim() },
  });

  if (error) return { ok: false, reason: error.message };
  const raw = data as { ok: boolean; reason?: string; attempts_left?: number };
  return { ok: Boolean(raw.ok), reason: raw.reason, attemptsLeft: raw.attempts_left };
}

export type GuestData = {
  orderNumber: number;
  createdAt: string;
  status: string;
  customerName: string | null;
  customerPhone: string | null;
  notes: string | null;
  totalMinor: number;
  currency: string;
  items: { name: string; quantityMilli: number; totalMinor: number }[];
};

export async function exportGuestData(orderToken: string): Promise<GuestData | null> {
  const admin = createAdminClient();
  const { data, error } = await admin.rpc("site_data_export", { p: { order_token: orderToken } });
  if (error || !data) return null;

  const raw = data as Record<string, unknown>;
  return {
    orderNumber: Number(raw.order_number ?? 0),
    createdAt: String(raw.created_at ?? ""),
    status: String(raw.status ?? ""),
    customerName: (raw.customer_name as string | null) ?? null,
    customerPhone: (raw.customer_phone as string | null) ?? null,
    notes: (raw.notes as string | null) ?? null,
    totalMinor: Number(raw.total_minor ?? 0),
    currency: String(raw.currency ?? "PKR"),
    items: ((raw.items as { name: string; quantity_milli: number; total_minor: number }[] | undefined) ?? []).map(
      (row) => ({
        name: row.name,
        quantityMilli: Number(row.quantity_milli ?? 0),
        totalMinor: Number(row.total_minor ?? 0),
      }),
    ),
  };
}

/** Guest ka apna data hata dena — paisa aur order history waisi hi rehti hai. */
export async function anonymizeGuestData(orderToken: string): Promise<{ ok: boolean; error?: string }> {
  const admin = createAdminClient();
  const { error } = await admin.rpc("site_data_anonymize", { p: { order_token: orderToken } });
  if (error) return { ok: false, error: error.message };
  return { ok: true };
}
