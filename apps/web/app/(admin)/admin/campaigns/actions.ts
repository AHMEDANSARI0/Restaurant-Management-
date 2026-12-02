"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { resolveAdminScope } from "@/lib/reports/access";
import { writeAudit } from "@/lib/audit";
import { campaignSchema } from "@restaurant/validators";
import { createCampaign, runCampaign, cancelCampaign } from "@/lib/campaigns/queue";
import { hasUnknownPlaceholders } from "@/lib/campaigns/message";
import { error as logError } from "@/lib/logger";

const BASE = "/admin/campaigns";

export async function createCampaignAction(formData: FormData): Promise<void> {
  const scope = await resolveAdminScope();
  if (!scope) redirect(`/login?next=${BASE}`);

  const parsed = campaignSchema.safeParse({
    name: formData.get("name"),
    channel: formData.get("channel"),
    locale: formData.get("locale"),
    audience: formData.get("audience"),
    onlyOptedIn: formData.get("onlyOptedIn") === "on",
    message: formData.get("message"),
    scheduledFor: formData.get("scheduledFor") ?? undefined,
  });

  if (!parsed.success) redirect(`${BASE}?error=invalid`);

  // sirf {name}, {phone}, {restaurant} placeholders allowed
  if (hasUnknownPlaceholders(parsed.data.message)) {
    redirect(`${BASE}?error=bad-placeholder`);
  }

  const result = await createCampaign({
    tenantId: scope.tenantId,
    branchId: scope.branchId,
    name: parsed.data.name,
    channel: parsed.data.channel,
    locale: parsed.data.locale,
    audience: parsed.data.audience,
    onlyOptedIn: parsed.data.onlyOptedIn,
    message: parsed.data.message,
    scheduledFor: parsed.data.scheduledFor,
    createdBy: null,
  });

  if (!result.ok) {
    logError("campaign.create_failed", { error: result.error });
    redirect(`${BASE}?error=create-failed`);
  }

  await writeAudit({
    tenantId: scope.tenantId,
    action: "campaign.created",
    entityType: "campaign",
    entityId: result.campaignId,
    after: {
      name: parsed.data.name,
      channel: parsed.data.channel,
      audience: parsed.data.audience,
      onlyOptedIn: parsed.data.onlyOptedIn,
      totalRecipients: result.totalRecipients,
      scheduledFor: parsed.data.scheduledFor,
    },
  });

  revalidatePath(BASE);
  redirect(`${BASE}?campaign=${result.campaignId}&saved=created&recipients=${result.totalRecipients}`);
}

export async function runCampaignAction(formData: FormData): Promise<void> {
  const scope = await resolveAdminScope();
  if (!scope) redirect(`/login?next=${BASE}`);

  const id = String(formData.get("campaignId") ?? "");
  if (!/^[0-9a-fA-F-]{36}$/.test(id)) redirect(`${BASE}?error=invalid`);

  const result = await runCampaign(scope.tenantId, id, {
    restaurant: scope.branchName ?? undefined,
    limit: 100,
  });

  await writeAudit({
    tenantId: scope.tenantId,
    action: "campaign.dispatched",
    entityType: "campaign",
    entityId: id,
    after: { queued: result.queued, failed: result.failed, sent: result.dispatch.sent },
  });

  revalidatePath(BASE);
  redirect(`${BASE}?campaign=${id}&saved=queued&queued=${result.queued}&sent=${result.dispatch.sent}`);
}

export async function cancelCampaignAction(formData: FormData): Promise<void> {
  const scope = await resolveAdminScope();
  if (!scope) redirect(`/login?next=${BASE}`);

  const id = String(formData.get("campaignId") ?? "");
  if (!/^[0-9a-fA-F-]{36}$/.test(id)) redirect(`${BASE}?error=invalid`);

  const result = await cancelCampaign(id);
  if (!result.ok) redirect(`${BASE}?error=cancel-failed`);

  await writeAudit({
    tenantId: scope.tenantId,
    action: "campaign.cancelled",
    entityType: "campaign",
    entityId: id,
    after: { skippedRecipients: result.skipped, cancelledMessages: result.cancelled },
  });

  revalidatePath(BASE);
  redirect(`${BASE}?campaign=${id}&saved=cancelled&skipped=${result.skipped}`);
}
