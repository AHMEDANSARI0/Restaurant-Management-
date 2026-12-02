/**
 * Phase 15 — campaign sending.
 *
 * Campaign khud message nahi bhejti: har recipient ke liye Phase 12 ke outbox
 * (notifications) mein ek row banti hai. Uske baad wahi dispatch chalta hai —
 * cron, retry, provider switch, dev-log: sab kuch pehle se mojood.
 */

import { createAdminClient } from "@/lib/supabase/admin";
import { enqueueNotification } from "@/lib/notifications/queue";
import { dispatchPending, type DispatchResult } from "@/lib/notifications/send";
import { parseRecipients } from "@/lib/notifications/phone";
import { campaignDedupeKey, renderCampaignMessage } from "@/lib/campaigns/message";
import type { CampaignAudience } from "@/lib/campaigns/segments";
import { error as logError } from "@/lib/logger";

export type CreateCampaignInput = {
  tenantId: string;
  branchId?: string | null;
  name: string;
  channel: "whatsapp" | "sms";
  locale: "en" | "ur";
  audience: CampaignAudience;
  onlyOptedIn: boolean;
  message: string;
  scheduledFor?: string | null;
  createdBy?: string | null;
};

export type CreateCampaignResult =
  | { ok: true; campaignId: string; totalRecipients: number; skippedNoConsent: number }
  | { ok: false; error: string };

export async function createCampaign(input: CreateCampaignInput): Promise<CreateCampaignResult> {
  const admin = createAdminClient();
  const { data, error } = await admin.rpc("campaign_create", {
    p: {
      tenant_id: input.tenantId,
      branch_id: input.branchId ?? null,
      name: input.name,
      channel: input.channel,
      locale: input.locale,
      audience: input.audience,
      only_opted_in: input.onlyOptedIn,
      message: input.message,
      scheduled_for: input.scheduledFor ?? null,
      created_by: input.createdBy ?? null,
    },
  });

  if (error) return { ok: false, error: error.message };

  const row = (data ?? {}) as {
    out_campaign_id?: string;
    out_total_recipients?: number;
    out_skipped_no_consent?: number;
  };

  if (!row.out_campaign_id) return { ok: false, error: "create-failed" };

  return {
    ok: true,
    campaignId: row.out_campaign_id,
    totalRecipients: Number(row.out_total_recipients ?? 0),
    skippedNoConsent: Number(row.out_skipped_no_consent ?? 0),
  };
}

export type QueueCampaignResult = {
  ok: boolean;
  queued: number;
  failed: number;
  error?: string;
};

type CampaignSendRow = {
  id: string;
  name: string;
  channel: string;
  locale: string;
  message: string;
  status: string;
  branch_id: string | null;
};

/**
 * Pending recipients ko outbox mein daalta hai. Idempotent: dedupe key ki wajah
 * se dobara chalane par duplicate message nahi jata.
 */
export async function queueCampaign(
  tenantId: string,
  campaignId: string,
  options: { limit?: number; restaurant?: string } = {},
): Promise<QueueCampaignResult> {
  const admin = createAdminClient();

  const { data: campaignData, error: campaignError } = await admin
    .from("campaigns")
    .select("id, name, channel, locale, message, status, branch_id")
    .eq("tenant_id", tenantId)
    .eq("id", campaignId)
    .maybeSingle();

  if (campaignError || !campaignData) return { ok: false, queued: 0, failed: 0, error: "not-found" };

  const campaign = campaignData as CampaignSendRow;
  if (!["draft", "queued", "sending"].includes(campaign.status)) {
    return { ok: false, queued: 0, failed: 0, error: "not-queueable" };
  }

  await admin.rpc("campaign_set_status", { p_campaign: campaignId, p_status: "sending" });

  const channel: "whatsapp" | "sms" = campaign.channel === "sms" ? "sms" : "whatsapp";
  const locale = campaign.locale === "ur" ? "ur" : "en";
  const limit = Math.max(1, Math.min(options.limit ?? 200, 500));

  const { data: recipientData, error: recipientError } = await admin
    .from("campaign_recipients")
    .select("id, phone, name")
    .eq("tenant_id", tenantId)
    .eq("campaign_id", campaignId)
    .eq("status", "pending")
    .order("created_at", { ascending: true })
    .limit(limit);

  if (recipientError || !recipientData) {
    logError("campaign.recipients_failed", { error: recipientError?.message ?? "unknown" });
    return { ok: false, queued: 0, failed: 0, error: "recipients-failed" };
  }

  let queued = 0;
  let failed = 0;

  for (const recipient of recipientData as Array<{ id: string; phone: string; name: string | null }>) {
    const [phone] = parseRecipients(recipient.phone);
    if (!phone) {
      await admin.rpc("campaign_mark_recipient", {
        p_recipient: recipient.id,
        p_status: "failed",
        p_error: "phone invalid",
      });
      failed += 1;
      continue;
    }

    const body = renderCampaignMessage(
      campaign.message,
      { name: recipient.name, phone, restaurant: options.restaurant ?? null },
      locale,
    );

    const result = await enqueueNotification({
      tenantId,
      branchId: campaign.branch_id,
      event: "campaign",
      channel,
      recipients: [phone],
      body,
      locale,
      dedupeKey: campaignDedupeKey(campaignId, phone),
    });

    if (!result.ok) {
      await admin.rpc("campaign_mark_recipient", {
        p_recipient: recipient.id,
        p_status: "failed",
        p_error: result.error,
      });
      failed += 1;
      continue;
    }

    // notification_id outbox row ka pointer — dispatch ke baad status update hota hai
    await admin.rpc("campaign_mark_recipient", {
      p_recipient: recipient.id,
      p_status: "pending",
      p_notification: result.id,
    });
    queued += 1;
  }

  await admin.rpc("campaign_set_status", { p_campaign: campaignId, p_status: "sending" });

  return { ok: true, queued, failed };
}

/**
 * Outbox se result wapas campaign_recipients mein likhta hai, phir campaign
 * ko 'sent' kar deta hai jab kuch pending na rahe.
 */
export async function syncCampaignStatus(tenantId: string, campaignId: string): Promise<{ settled: boolean }> {
  const admin = createAdminClient();

  const { data: rows } = await admin
    .from("campaign_recipients")
    .select("id, phone, status, notification_id")
    .eq("tenant_id", tenantId)
    .eq("campaign_id", campaignId)
    .not("notification_id", "is", null)
    .in("status", ["pending"]);

  if (rows && rows.length > 0) {
    const ids = (rows as Array<{ notification_id: string }>).map((row) => row.notification_id);

    const { data: notifications } = await admin
      .from("notifications")
      .select("id, status, last_error, sent_at")
      .in("id", ids);

    const byId = new Map(
      ((notifications ?? []) as Array<{
        id: string;
        status: string;
        last_error: string | null;
        sent_at: string | null;
      }>).map((row) => [row.id, row]),
    );

    for (const row of rows as Array<{ id: string; notification_id: string }>) {
      const note = byId.get(row.notification_id);
      if (!note) continue;

      if (note.status === "sent") {
        await admin.rpc("campaign_mark_recipient", {
          p_recipient: row.id,
          p_status: "sent",
          p_notification: row.notification_id,
        });
      } else if (note.status === "failed" || note.status === "skipped") {
        await admin.rpc("campaign_mark_recipient", {
          p_recipient: row.id,
          p_status: note.status === "failed" ? "failed" : "skipped",
          p_notification: row.notification_id,
          p_error: note.last_error,
        });
      }
    }
  }

  const { data: statsData } = await admin.rpc("campaign_stats", { p_campaign: campaignId });
  const pending = Number((statsData as { pending?: number } | null)?.pending ?? 0);

  if (pending === 0) {
    await admin.rpc("campaign_set_status", { p_campaign: campaignId, p_status: "sent" });
    return { settled: true };
  }

  return { settled: false };
}

/** Queue + turant bhejo (page ka "Abhi bhejein" button). */
export async function runCampaign(
  tenantId: string,
  campaignId: string,
  options: { restaurant?: string; limit?: number } = {},
): Promise<{ queued: number; failed: number; dispatch: DispatchResult }> {
  const queuedResult = await queueCampaign(tenantId, campaignId, options);
  const dispatch = await dispatchPending({ limit: options.limit ?? 100 });
  const sync = await syncCampaignStatus(tenantId, campaignId);

  if (sync.settled) {
    // syncCampaignStatus ne khud status set kar diya
  }

  return { queued: queuedResult.queued, failed: queuedResult.failed, dispatch };
}

export async function cancelCampaign(campaignId: string): Promise<{ ok: boolean; skipped: number; cancelled: number }> {
  const admin = createAdminClient();
  const { data, error } = await admin.rpc("campaign_cancel", { p_campaign: campaignId });

  if (error) {
    logError("campaign.cancel_failed", { error: error.message });
    return { ok: false, skipped: 0, cancelled: 0 };
  }

  const row = (data ?? {}) as { out_skipped_recipients?: number; out_cancelled_notifications?: number };
  return {
    ok: true,
    skipped: Number(row.out_skipped_recipients ?? 0),
    cancelled: Number(row.out_cancelled_notifications ?? 0),
  };
}

/** Cron: jo campaigns ka waqt aa gaya hai unhe queue karo. */
export async function queueDueCampaigns(limit = 5): Promise<Array<{ campaignId: string; queued: number }>> {
  const admin = createAdminClient();
  const { data, error } = await admin.rpc("campaign_due", { p_limit: limit });
  if (error || !data) return [];

  const out: Array<{ campaignId: string; queued: number }> = [];
  for (const row of data as Array<{ out_campaign_id: string; out_tenant_id: string }>) {
    const result = await queueCampaign(row.out_tenant_id, row.out_campaign_id, { limit: 200 });
    out.push({ campaignId: row.out_campaign_id, queued: result.queued });
  }
  return out;
}
