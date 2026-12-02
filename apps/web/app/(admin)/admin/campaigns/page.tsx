import { redirect } from "next/navigation";
import { getTr } from "@/lib/i18n/server";
import { PageIntro } from "@/components/page-intro";
import { resolveAdminScope } from "@/lib/reports/access";
import {
  audienceCounts,
  campaignStats,
  listCampaigns,
  listRecipients,
  loadCampaign,
} from "@/lib/campaigns/data";
import {
  AUDIENCES,
  audienceHint,
  audienceLabel,
  isCampaignAudience,
  type CampaignAudience,
} from "@/lib/campaigns/segments";
import { previewCampaignMessage } from "@/lib/campaigns/message";
import { canCancelCampaign } from "@/lib/campaigns/message";
import { formatPhone } from "@/lib/notifications/phone";
import { channelStatus } from "@/lib/notifications/providers";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  cancelCampaignAction,
  createCampaignAction,
  runCampaignAction,
} from "./actions";

export const dynamic = "force-dynamic";

const MESSAGES: Record<string, string> = {
  created: "Campaign ban gayi — audience ka snapshot le liya gaya hai.",
  queued: "Messages outbox mein chale gaye.",
  cancelled: "Campaign cancel ho gayi.",
};

const ERRORS: Record<string, string> = {
  invalid: "Form theek nahi hai — naam 2+ characters aur message khali na ho.",
  "bad-placeholder": "Sirf {name}, {phone} aur {restaurant} placeholders chalte hain.",
  "create-failed": "Campaign save nahi hui — dobara koshish karein.",
  "cancel-failed": "Campaign cancel nahi ho saki.",
};

const STATUS_VARIANT: Record<string, "default" | "secondary" | "outline" | "destructive"> = {
  draft: "outline",
  queued: "secondary",
  sending: "secondary",
  sent: "default",
  cancelled: "destructive",
};

const STATUS_LABELS: Record<string, string> = {
  draft: "Draft",
  queued: "Scheduled",
  sending: "Ja rahi hai",
  sent: "Bhej di gayi",
  cancelled: "Cancelled",
};

export default async function CampaignsPage({
  searchParams,
}: {
  searchParams: Promise<{
    campaign?: string;
    saved?: string;
    error?: string;
    recipients?: string;
    queued?: string;
    sent?: string;
    skipped?: string;
  }>;
}) {
  const params = await searchParams;
  const tr = await getTr();
  const scope = await resolveAdminScope();
  if (!scope) redirect("/login?next=/admin/campaigns");

  const [campaigns, counts] = await Promise.all([
    listCampaigns(scope.tenantId, 20),
    audienceCounts(scope.tenantId),
  ]);

  const selectedId = params.campaign && /^[0-9a-fA-F-]{36}$/.test(params.campaign) ? params.campaign : null;
  const selected = selectedId ? await loadCampaign(scope.tenantId, selectedId) : null;
  const selectedStats = selected ? await campaignStats(selected.id) : null;
  const recipients = selected ? await listRecipients(scope.tenantId, selected.id, 50) : [];

  const channels = channelStatus();
  const savedText = params.saved ? MESSAGES[params.saved] : null;
  const errorText = params.error ? (ERRORS[params.error] ?? params.error) : null;

  const sampleAudience: CampaignAudience =
    selected && isCampaignAudience(selected.audience) ? selected.audience : "repeat";

  return (
    <div className="flex flex-col gap-5">
      <div>
        <PageIntro icon="megaphone" title={tr("Campaigns")} hint={tr("Sab customers ko offer bhejein")} />
      </div>

      {savedText && (
        <div className="rounded-md border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-sm">
          {tr(savedText)}
          {params.saved === "created" && params.recipients && (
            <span className="ms-2">
              {tr("Audience: {count} customers", { count: params.recipients })}
            </span>
          )}
          {params.saved === "queued" && (
            <span className="ms-2">
              {tr("Queue: {queued} · Bheje: {sent}", {
                queued: params.queued ?? "0",
                sent: params.sent ?? "0",
              })}
            </span>
          )}
          {params.saved === "cancelled" && params.skipped && (
            <span className="ms-2">{tr("Skip hue: {count}", { count: params.skipped })}</span>
          )}
        </div>
      )}
      {errorText && (
        <div className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {tr(errorText)}
        </div>
      )}

      {(!channels.whatsapp || !channels.sms) && (
        <div className="rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs">
          {tr("Credentials na hon to messages sirf outbox (dev log) mein jate hain — Campaigns test karne ke liye kaafi hai.")}
        </div>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="text-base">{tr("Audience (kitne customers hain)")}</CardTitle>
          <p className="text-xs text-muted-foreground">
            {tr("Marketing consent sirf opted-in customers ko message bhejne deta hai.")}
          </p>
        </CardHeader>
        <CardContent>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
            {AUDIENCES.map((audience) => {
              const row = counts[audience];
              return (
                <div key={audience} className="rounded-md border p-3">
                  <p className="text-xs font-medium">{audienceLabel(audience, tr)}</p>
                  <p className="mt-1 text-xl font-bold tabular-nums">{row.optedIn}</p>
                  <p className="text-xs text-muted-foreground">
                    {tr("{total} total · {opted} opted-in", { total: row.total, opted: row.optedIn })}
                  </p>
                </div>
              );
            })}
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">{tr("Nayi campaign")}</CardTitle>
          <p className="text-xs text-muted-foreground">
            {tr("Message mein {name}, {phone} aur {restaurant} placeholders use kar sakte hain.")}
          </p>
        </CardHeader>
        <CardContent>
          <form action={createCampaignAction} className="flex flex-col gap-3">
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <div className="lg:col-span-2">
                <Label htmlFor="name">{tr("Campaign ka naam")}</Label>
                <Input id="name" name="name" className="mt-1" placeholder="Eid Offer 2026" required />
              </div>
              <div>
                <Label htmlFor="audience">{tr("Kisko bhejein")}</Label>
                <select
                  id="audience"
                  name="audience"
                  defaultValue="repeat"
                  className="mt-1 h-11 w-full rounded-md border border-input bg-card px-3 text-sm"
                >
                  {AUDIENCES.map((audience) => (
                    <option key={audience} value={audience}>
                      {audienceLabel(audience, tr)} ({counts[audience].optedIn})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <Label htmlFor="channel">{tr("Channel")}</Label>
                <select
                  id="channel"
                  name="channel"
                  defaultValue="whatsapp"
                  className="mt-1 h-11 w-full rounded-md border border-input bg-card px-3 text-sm"
                >
                  <option value="whatsapp">{tr("WhatsApp")}</option>
                  <option value="sms">{tr("SMS")}</option>
                </select>
              </div>
              <div>
                <Label htmlFor="locale">{tr("Zubaan")}</Label>
                <select
                  id="locale"
                  name="locale"
                  defaultValue="en"
                  className="mt-1 h-11 w-full rounded-md border border-input bg-card px-3 text-sm"
                >
                  <option value="en">{tr("English")}</option>
                  <option value="ur">{tr("Urdu (اردو)")}</option>
                </select>
              </div>
              <div>
                <Label htmlFor="scheduledFor">{tr("Kab bhejein (khali = abhi nahi)")}</Label>
                <Input
                  id="scheduledFor"
                  name="scheduledFor"
                  type="datetime-local"
                  className="mt-1"
                />
              </div>
              <div className="flex items-end">
                <label className="flex items-center gap-2 text-sm">
                  <input type="checkbox" name="onlyOptedIn" defaultChecked className="size-4" />
                  {tr("Sirf opted-in customers")}
                </label>
              </div>
            </div>

            <div>
              <Label htmlFor="message">{tr("Message")}</Label>
              <textarea
                id="message"
                name="message"
                rows={4}
                className="mt-1 w-full rounded-md border border-input bg-card p-3 text-sm"
                placeholder={tr(
                  "Assalam-o-Alaikum {name}! Aaj {restaurant} par 20% chhoot — code EID20. Offer sirf aaj tak.",
                )}
                required
              />
              <p className="mt-1 text-xs text-muted-foreground">
                {tr("Misaal:")} {previewCampaignMessage(
                  tr("Assalam-o-Alaikum {name}! {restaurant} par aaj 20% chhoot — code EID20."),
                  "en",
                  "Ali",
                )}
              </p>
            </div>

            <div className="flex flex-wrap gap-2">
              <Button type="submit">{tr("Campaign banaen")}</Button>
            </div>
            <p className="text-xs text-muted-foreground">
              {audienceHint(sampleAudience, tr)}
            </p>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">{tr("Campaigns")}</CardTitle>
          <p className="text-xs text-muted-foreground">
            {tr("Campaign banate waqt audience ka snapshot le liya jata hai — count kabhi badalta nahi.")}
          </p>
        </CardHeader>
        <CardContent className="overflow-x-auto">
          {campaigns.length === 0 ? (
            <p className="text-sm text-muted-foreground">{tr("Abhi koi campaign nahi bani.")}</p>
          ) : (
            <table className="w-full min-w-[44rem] text-sm">
              <thead>
                <tr className="border-b text-xs uppercase text-muted-foreground">
                  <th className="py-2 pe-3 text-start">{tr("Naam")}</th>
                  <th className="py-2 pe-3 text-start">{tr("Audience")}</th>
                  <th className="py-2 pe-3 text-start">{tr("Channel")}</th>
                  <th className="py-2 pe-3 text-end">{tr("Recipients")}</th>
                  <th className="py-2 pe-3 text-start">{tr("Status")}</th>
                  <th className="py-2 text-end">{tr("Kaam")}</th>
                </tr>
              </thead>
              <tbody>
                {campaigns.map((campaign) => (
                  <tr key={campaign.id} className="border-b align-top last:border-0">
                    <td className="py-2 pe-3">
                      <p className="font-medium">{campaign.name}</p>
                      <p className="text-xs text-muted-foreground">
                        {campaign.createdAt.slice(0, 16).replace("T", " ")}
                        {campaign.scheduledFor
                          ? ` · ${tr("scheduled")}: ${campaign.scheduledFor.slice(0, 16).replace("T", " ")}`
                          : ""}
                      </p>
                    </td>
                    <td className="py-2 pe-3 text-xs">{audienceLabel(campaign.audience, tr)}</td>
                    <td className="py-2 pe-3 text-xs uppercase">{campaign.channel}</td>
                    <td className="py-2 pe-3 text-end tabular-nums">{campaign.totalRecipients}</td>
                    <td className="py-2 pe-3">
                      <Badge variant={STATUS_VARIANT[campaign.status] ?? "outline"}>
                        {tr(STATUS_LABELS[campaign.status] ?? campaign.status)}
                      </Badge>
                    </td>
                    <td className="py-2 text-end">
                      <div className="flex flex-wrap items-center justify-end gap-1">
                        <a
                          href={`/admin/campaigns?campaign=${campaign.id}`}
                          className="rounded-md border px-2 py-1 text-xs hover:bg-muted"
                        >
                          {tr("Tafseel")}
                        </a>
                        {(campaign.status === "draft" || campaign.status === "queued") && (
                          <form action={runCampaignAction}>
                            <input type="hidden" name="campaignId" value={campaign.id} />
                            <Button type="submit" size="sm" variant="outline">
                              {tr("Abhi bhejein")}
                            </Button>
                          </form>
                        )}
                        {canCancelCampaign(campaign.status) && (
                          <form action={cancelCampaignAction}>
                            <input type="hidden" name="campaignId" value={campaign.id} />
                            <Button type="submit" size="sm" variant="outline">
                              {tr("Cancel")}
                            </Button>
                          </form>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </CardContent>
      </Card>

      {selected && selectedStats && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">
              {tr("Tafseel")}: {selected.name}
            </CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
              {[
                { label: tr("Total"), value: selectedStats.total },
                { label: tr("Bheje"), value: selectedStats.sent },
                { label: tr("Baqi"), value: selectedStats.pending },
                { label: tr("Fail"), value: selectedStats.failed },
                { label: tr("Skip"), value: selectedStats.skipped },
              ].map((card) => (
                <div key={card.label} className="rounded-md border p-3">
                  <p className="text-xs text-muted-foreground">{card.label}</p>
                  <p className="text-xl font-bold tabular-nums">{card.value}</p>
                </div>
              ))}
            </div>

            <div className="rounded-md border bg-muted/40 p-3">
              <p className="text-xs text-muted-foreground">{tr("Message (jaise customer ko jayega)")}</p>
              <p className="mt-1 whitespace-pre-line text-sm">
                {previewCampaignMessage(selected.message, selected.locale, recipients[0]?.name ?? "Ali")}
              </p>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full min-w-[30rem] text-sm">
                <thead>
                  <tr className="border-b text-xs uppercase text-muted-foreground">
                    <th className="py-2 pe-3 text-start">{tr("Customer")}</th>
                    <th className="py-2 pe-3 text-start">{tr("Number")}</th>
                    <th className="py-2 text-end">{tr("Status")}</th>
                  </tr>
                </thead>
                <tbody>
                  {recipients.map((recipient) => (
                    <tr key={recipient.id} className="border-b last:border-0">
                      <td className="py-1.5 pe-3">{recipient.name ?? tr("Guest")}</td>
                      <td className="py-1.5 pe-3 tabular-nums text-xs">{formatPhone(recipient.phone)}</td>
                      <td className="py-1.5 text-end">
                        <Badge
                          variant={
                            recipient.status === "sent"
                              ? "default"
                              : recipient.status === "failed"
                                ? "destructive"
                                : recipient.status === "skipped"
                                  ? "outline"
                                  : "secondary"
                          }
                        >
                          {tr(recipient.status)}
                        </Badge>
                        {recipient.error && (
                          <p className="text-xs text-destructive">{recipient.error}</p>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="text-base">{tr("Auto dispatch (cron)")}</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-2 text-sm">
          <p className="text-muted-foreground">
            {tr("Scheduled campaigns aur outbox bhejne ke liye ye endpoint chalayein:")}
          </p>
          <code className="block overflow-x-auto rounded bg-muted px-2 py-1 text-xs" dir="ltr">
            curl -X POST https://your-domain.com/api/campaigns/dispatch -H &quot;x-cron-secret:
            $CRON_SECRET&quot;
          </code>
          <p className="text-xs text-muted-foreground">
            {tr("Ye route /api/notifications/dispatch ki tarah CRON_SECRET ya owner/manager session se chalta hai.")}
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
