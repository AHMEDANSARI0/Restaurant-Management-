/** Phase 15 — campaign data access (server side, admin client + RLS RPCs). */

import { createAdminClient } from "@/lib/supabase/admin";
import { parseAudienceCounts, type AudienceCounts, type CampaignAudience } from "@/lib/campaigns/segments";

export type CampaignRow = {
  id: string;
  name: string;
  channel: "whatsapp" | "sms";
  locale: "en" | "ur";
  audience: CampaignAudience;
  onlyOptedIn: boolean;
  message: string;
  status: "draft" | "queued" | "sending" | "sent" | "cancelled";
  scheduledFor: string | null;
  totalRecipients: number;
  createdAt: string;
};

type CampaignDbRow = {
  id: string;
  name: string;
  channel: string;
  locale: string;
  audience: string;
  only_opted_in: boolean;
  message: string;
  status: string;
  scheduled_for: string | null;
  total_recipients: number;
  created_at: string;
};

function mapCampaign(row: CampaignDbRow): CampaignRow {
  return {
    id: row.id,
    name: row.name,
    channel: row.channel === "sms" ? "sms" : "whatsapp",
    locale: row.locale === "ur" ? "ur" : "en",
    audience: row.audience as CampaignAudience,
    onlyOptedIn: Boolean(row.only_opted_in),
    message: row.message,
    status: row.status as CampaignRow["status"],
    scheduledFor: row.scheduled_for,
    totalRecipients: Number(row.total_recipients ?? 0),
    createdAt: row.created_at,
  };
}

export async function listCampaigns(tenantId: string, limit = 25): Promise<CampaignRow[]> {
  const admin = createAdminClient();
  const { data, error } = await admin
    .from("campaigns")
    .select("id, name, channel, locale, audience, only_opted_in, message, status, scheduled_for, total_recipients, created_at")
    .eq("tenant_id", tenantId)
    .order("created_at", { ascending: false })
    .limit(limit);

  if (error || !data) return [];
  return (data as CampaignDbRow[]).map(mapCampaign);
}

export async function loadCampaign(tenantId: string, campaignId: string): Promise<CampaignRow | null> {
  const admin = createAdminClient();
  const { data, error } = await admin
    .from("campaigns")
    .select("id, name, channel, locale, audience, only_opted_in, message, status, scheduled_for, total_recipients, created_at")
    .eq("tenant_id", tenantId)
    .eq("id", campaignId)
    .maybeSingle();

  if (error || !data) return null;
  return mapCampaign(data as CampaignDbRow);
}

export type CampaignStats = {
  total: number;
  pending: number;
  sent: number;
  failed: number;
  skipped: number;
  lastSentAt: string | null;
};

const EMPTY_STATS: CampaignStats = {
  total: 0,
  pending: 0,
  sent: 0,
  failed: 0,
  skipped: 0,
  lastSentAt: null,
};

export async function campaignStats(campaignId: string): Promise<CampaignStats> {
  const admin = createAdminClient();
  const { data, error } = await admin.rpc("campaign_stats", { p_campaign: campaignId });
  if (error || !data) return EMPTY_STATS;

  const row = data as Record<string, number | string | null>;
  return {
    total: Number(row.total ?? 0),
    pending: Number(row.pending ?? 0),
    sent: Number(row.sent ?? 0),
    failed: Number(row.failed ?? 0),
    skipped: Number(row.skipped ?? 0),
    lastSentAt: (row.last_sent_at as string | null) ?? null,
  };
}

export async function audienceCounts(tenantId: string): Promise<AudienceCounts> {
  const admin = createAdminClient();
  const { data, error } = await admin.rpc("campaign_audience_counts", { p_tenant: tenantId });
  if (error || !data) return parseAudienceCounts(null);
  return parseAudienceCounts(data);
}

export async function previewAudience(
  tenantId: string,
  audience: CampaignAudience,
  onlyOptedIn: boolean,
): Promise<{ total: number; sample: Array<{ name: string; phone: string; segment: string }> }> {
  const admin = createAdminClient();
  const { data, error } = await admin.rpc("campaign_preview", {
    p: { tenant_id: tenantId, audience, only_opted_in: onlyOptedIn },
  });

  if (error || !data) return { total: 0, sample: [] };

  const row = data as { out_total?: number; out_sample?: unknown };
  const sample = Array.isArray(row.out_sample)
    ? (row.out_sample as Array<{ name: string; phone: string; segment: string }>)
    : [];

  return { total: Number(row.out_total ?? 0), sample };
}

export type CampaignRecipientRow = {
  id: string;
  phone: string;
  name: string | null;
  status: "pending" | "sent" | "failed" | "skipped";
  error: string | null;
  sentAt: string | null;
  notificationId: string | null;
};

export async function listRecipients(
  tenantId: string,
  campaignId: string,
  limit = 50,
): Promise<CampaignRecipientRow[]> {
  const admin = createAdminClient();
  const { data, error } = await admin
    .from("campaign_recipients")
    .select("id, phone, name, status, error, sent_at, notification_id")
    .eq("tenant_id", tenantId)
    .eq("campaign_id", campaignId)
    .order("created_at", { ascending: true })
    .limit(limit);

  if (error || !data) return [];

  return (data as Array<{
    id: string;
    phone: string;
    name: string | null;
    status: string;
    error: string | null;
    sent_at: string | null;
    notification_id: string | null;
  }>).map((row) => ({
    id: row.id,
    phone: row.phone,
    name: row.name,
    status: row.status as CampaignRecipientRow["status"],
    error: row.error,
    sentAt: row.sent_at,
    notificationId: row.notification_id,
  }));
}
