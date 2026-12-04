import { createAdminClient } from "@/lib/supabase/admin";
import type { NotificationEvent, NotificationLocale } from "@/lib/notifications/templates";

export type QueueInput = {
  tenantId: string;
  branchId?: string | null;
  event: NotificationEvent;
  channel: "whatsapp" | "sms";
  recipients: string[];
  body: string;
  locale?: NotificationLocale;
  dedupeKey?: string | null;
  scheduledFor?: string | null;
  createdBy?: string | null;
};

export type QueueResult = { ok: true; id: string; duplicate: boolean } | { ok: false; error: string };

/** Outbox mein row daalta hai (dedupe key ke saath). Kabhi throw nahi karta. */
export async function enqueueNotification(input: QueueInput): Promise<QueueResult> {
  if (input.recipients.length === 0) return { ok: false, error: "no-recipients" };
  if (!input.body.trim()) return { ok: false, error: "empty-body" };

  const admin = createAdminClient();
  const { data, error } = await admin.rpc("notification_enqueue", {
    p: {
      tenant_id: input.tenantId,
      branch_id: input.branchId ?? null,
      event: input.event,
      channel: input.channel,
      recipients: input.recipients,
      body: input.body,
      locale: input.locale ?? "en",
      dedupe_key: input.dedupeKey ?? null,
      scheduled_for: input.scheduledFor ?? null,
      created_by: input.createdBy ?? null,
    },
  });

  if (error) return { ok: false, error: error.message };

  const row = (data ?? {}) as { out_notification_id?: string; out_duplicate?: boolean };
  if (!row.out_notification_id) return { ok: false, error: "enqueue-failed" };
  return { ok: true, id: row.out_notification_id, duplicate: Boolean(row.out_duplicate) };
}

export type NotificationRow = {
  id: string;
  event: string;
  channel: string;
  recipients: string[];
  body: string;
  status: string;
  attempts: number;
  provider: string | null;
  lastError: string | null;
  sentAt: string | null;
  createdAt: string;
  branchId: string | null;
};

export async function listNotifications(tenantId: string, limit = 40): Promise<NotificationRow[]> {
  const admin = createAdminClient();
  const { data } = await admin
    .from("notifications")
    .select("id, event, channel, recipients, body, status, attempts, provider, last_error, sent_at, created_at, branch_id")
    .eq("tenant_id", tenantId)
    .order("created_at", { ascending: false })
    .limit(limit);

  return (data ?? []).map((row) => ({
    id: row.id as string,
    event: row.event as string,
    channel: row.channel as string,
    recipients: (row.recipients as string[] | null) ?? [],
    body: row.body as string,
    status: row.status as string,
    attempts: Number(row.attempts ?? 0),
    provider: (row.provider as string | null) ?? null,
    lastError: (row.last_error as string | null) ?? null,
    sentAt: (row.sent_at as string | null) ?? null,
    createdAt: row.created_at as string,
    branchId: (row.branch_id as string | null) ?? null,
  }));
}

export type PendingRow = {
  id: string;
  tenantId: string;
  branchId: string | null;
  event: string;
  channel: "whatsapp" | "sms";
  recipients: string[];
  body: string;
  locale: string;
  attempts: number;
};

export async function pendingNotifications(limit = 25): Promise<PendingRow[]> {
  const admin = createAdminClient();
  const { data, error } = await admin.rpc("notification_pending", { p_limit: limit });
  if (error) return [];

  type Row = {
    out_id: string;
    out_tenant_id: string;
    out_branch_id: string | null;
    out_event: string;
    out_channel: "whatsapp" | "sms";
    out_recipients: string[] | null;
    out_body: string;
    out_locale: string;
    out_attempts: number;
  };

  return ((data ?? []) as Row[]).map((row) => ({
    id: row.out_id,
    tenantId: row.out_tenant_id,
    branchId: row.out_branch_id,
    event: row.out_event,
    channel: row.out_channel,
    recipients: row.out_recipients ?? [],
    body: row.out_body,
    locale: row.out_locale,
    attempts: Number(row.out_attempts ?? 0),
  }));
}

export async function markNotification(
  id: string,
  status: "sent" | "failed" | "skipped" | "sending",
  provider?: string | null,
  providerRef?: string | null,
  error?: string | null,
): Promise<boolean> {
  const admin = createAdminClient();
  const { data } = await admin.rpc("notification_mark", {
    p_id: id,
    p_status: status,
    p_provider: provider ?? null,
    p_provider_ref: providerRef ?? null,
    p_error: error ?? null,
  });
  return Boolean(data);
}

export async function retryNotification(id: string): Promise<boolean> {
  const admin = createAdminClient();
  const { data } = await admin.rpc("notification_retry", { p_id: id });
  return Boolean(data);
}

export type NotificationStats = {
  total: number;
  sent: number;
  failed: number;
  pending: number;
  skipped: number;
  whatsapp: number;
  sms: number;
  lastSentAt: string | null;
};

export async function notificationStats(
  tenantId: string,
  range: { from: string; to: string },
): Promise<NotificationStats> {
  const admin = createAdminClient();
  const { data } = await admin.rpc("notification_stats", {
    p_tenant: tenantId,
    p_from: range.from,
    p_to: range.to,
  });

  const row = (data ?? {}) as Record<string, unknown>;
  const num = (value: unknown): number => Number(value ?? 0);

  return {
    total: num(row.total),
    sent: num(row.sent),
    failed: num(row.failed),
    pending: num(row.pending),
    skipped: num(row.skipped),
    whatsapp: num(row.whatsapp),
    sms: num(row.sms),
    lastSentAt: (row.last_sent_at as string | null) ?? null,
  };
}
