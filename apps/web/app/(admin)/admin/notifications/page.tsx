import { redirect } from "next/navigation";
import { getTr } from "@/lib/i18n/server";
import { PageIntro } from "@/components/page-intro";
import { resolveAdminScope } from "@/lib/reports/access";
import { getNotificationSettings } from "@/lib/notifications/settings";
import { listNotifications, notificationStats } from "@/lib/notifications/queue";
import { channelStatus } from "@/lib/notifications/providers";
import { formatPhone } from "@/lib/notifications/phone";
import { todayISO } from "@/lib/reports/access";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  dispatchNowAction,
  retryAction,
  saveSettingsAction,
  sendTestAction,
} from "./actions";

export const dynamic = "force-dynamic";

const MESSAGES: Record<string, string> = {
  settings: "Notification settings save ho gayin.",
  test: "Test message bhej diya — neeche outbox mein status dekhein.",
  dispatched: "Dispatch chal gaya.",
  retried: "Message dobara queue mein daal diya.",
};

const ERRORS: Record<string, string> = {
  "invalid-settings": "Form ki values theek nahi hain (time HH:MM format mein likhein).",
  "invalid-phone": "Phone number theek nahi — misaal: 03001234567 ya +923001234567.",
  "save-failed": "Settings save nahi hui — dobara koshish karein.",
  "no-recipients": "Pehle owner ka WhatsApp number likhein, phir test bhejein.",
  "retry-failed": "Ye message retry nahi ho saka.",
  invalid: "Request theek nahi thi.",
};

const EVENT_LABELS: Record<string, string> = {
  order_created: "Naya order",
  order_ready: "Order tayyar",
  low_stock: "Kam stock",
  daily_summary: "Din ka summary",
  refund_created: "Refund",
  shift_closed: "Shift close",
  test: "Test",
};

const STATUS_VARIANT: Record<string, "default" | "secondary" | "outline" | "destructive"> = {
  sent: "default",
  pending: "secondary",
  sending: "secondary",
  failed: "destructive",
  skipped: "outline",
};

export default async function NotificationsPage({
  searchParams,
}: {
  searchParams: Promise<{ saved?: string; error?: string; sent?: string; failed?: string }>;
}) {
  const params = await searchParams;
  const tr = await getTr();
  const scope = await resolveAdminScope();
  if (!scope) redirect("/login?next=/admin/notifications");

  const today = todayISO();
  const monthStart = `${today.slice(0, 7)}-01`;

  const [settings, outbox, stats] = await Promise.all([
    getNotificationSettings(scope.tenantId),
    listNotifications(scope.tenantId, 30),
    notificationStats(scope.tenantId, { from: monthStart, to: today }),
  ]);

  const channels = channelStatus();
  const savedText = params.saved ? MESSAGES[params.saved] : null;
  const errorText = params.error ? (ERRORS[params.error] ?? params.error) : null;

  return (
    <div className="flex flex-col gap-5">
      <div>
        <PageIntro icon="bell" title={tr("Notifications")} hint={tr("WhatsApp/SMS par khabar")} />
      </div>

      {savedText && (
        <div className="rounded-md border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-sm">
          {tr(savedText)}
          {params.saved === "dispatched" && (
            <span className="ms-2">
              {tr("Sent: {sent} · Failed: {failed}", {
                sent: params.sent ?? "0",
                failed: params.failed ?? "0",
              })}
            </span>
          )}
        </div>
      )}
      {errorText && (
        <div className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {errorText}
        </div>
      )}

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Card>
          <CardHeader>
            <CardTitle className="text-sm">{tr("Is mahine bheje")}</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-2xl font-bold tabular-nums">{stats.sent}</p>
            <p className="text-xs text-muted-foreground">
              {tr("Total {total} · Pending {pending}", { total: stats.total, pending: stats.pending })}
            </p>
          </CardContent>
        </Card>
        <Card className={stats.failed > 0 ? "border-destructive/40" : undefined}>
          <CardHeader>
            <CardTitle className="text-sm">{tr("Fail hue")}</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-2xl font-bold tabular-nums">{stats.failed}</p>
            <p className="text-xs text-muted-foreground">{tr("Outbox se retry kar sakte hain")}</p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="text-sm">{tr("WhatsApp")}</CardTitle>
          </CardHeader>
          <CardContent>
            <Badge variant={channels.whatsapp ? "default" : "outline"}>
              {channels.whatsapp ? tr("connected") : tr("credentials nahi")}
            </Badge>
            <p className="mt-1 text-xs text-muted-foreground">
              {tr("Bheje: {count}", { count: stats.whatsapp })}
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="text-sm">{tr("SMS")}</CardTitle>
          </CardHeader>
          <CardContent>
            <Badge variant={channels.sms ? "default" : "outline"}>
              {channels.sms ? tr("connected") : tr("credentials nahi")}
            </Badge>
            <p className="mt-1 text-xs text-muted-foreground">{tr("Bheje: {count}", { count: stats.sms })}</p>
          </CardContent>
        </Card>
      </div>

      {(!channels.whatsapp || !channels.sms) && (
        <div className="rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm">
          <p className="font-medium">{tr("Credentials ke baghair messages sirf outbox (dev log) mein jate hain.")}</p>
          <p className="mt-1 text-xs text-muted-foreground">
            {tr("apps/web/.env.local mein daalein:")}{" "}
            <code>WHATSAPP_TOKEN</code>, <code>WHATSAPP_PHONE_NUMBER_ID</code> (WhatsApp Cloud API) ·{" "}
            <code>SMS_API_URL</code>, <code>SMS_API_KEY</code>, <code>SMS_SENDER</code> (SMS gateway) ·{" "}
            <code>CRON_SECRET</code> (auto dispatch)
          </p>
        </div>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="text-base">{tr("Settings")}</CardTitle>
          <p className="text-xs text-muted-foreground">
            {tr("Yahan numbers likhein — comma se alag karke kai numbers bhi de sakte hain.")}
          </p>
        </CardHeader>
        <CardContent>
          <form action={saveSettingsAction} className="flex flex-col gap-4">
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              <div>
                <Label htmlFor="ownerWhatsapp">{tr("Owner WhatsApp")}</Label>
                <Input
                  id="ownerWhatsapp"
                  name="ownerWhatsapp"
                  defaultValue={settings.ownerWhatsapp}
                  placeholder="03001234567"
                  className="mt-1"
                />
              </div>
              <div>
                <Label htmlFor="managerWhatsapp">{tr("Manager WhatsApp")}</Label>
                <Input
                  id="managerWhatsapp"
                  name="managerWhatsapp"
                  defaultValue={settings.managerWhatsapp}
                  placeholder="03007654321"
                  className="mt-1"
                />
              </div>
              <div>
                <Label htmlFor="ownerSms">{tr("Owner SMS")}</Label>
                <Input
                  id="ownerSms"
                  name="ownerSms"
                  defaultValue={settings.ownerSms}
                  placeholder="03001234567"
                  className="mt-1"
                />
              </div>
              <div>
                <Label htmlFor="dailySummaryTime">{tr("Daily summary ka waqt")}</Label>
                <Input
                  id="dailySummaryTime"
                  name="dailySummaryTime"
                  type="time"
                  defaultValue={settings.dailySummaryTime}
                  className="mt-1"
                />
              </div>
              <div>
                <Label htmlFor="locale">{tr("Message ki zubaan")}</Label>
                <select
                  id="locale"
                  name="locale"
                  defaultValue={settings.locale}
                  className="mt-1 h-11 w-full rounded-md border border-input bg-card px-3 text-sm"
                >
                  <option value="en">{tr("English")}</option>
                  <option value="ur">{tr("Urdu (اردو)")}</option>
                </select>
              </div>
            </div>

            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" name="whatsappEnabled" defaultChecked={settings.whatsappEnabled} className="size-4" />
                {tr("WhatsApp par bhejein")}
              </label>
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" name="smsEnabled" defaultChecked={settings.smsEnabled} className="size-4" />
                {tr("SMS par bhejein")}
              </label>
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" name="alertOnOrder" defaultChecked={settings.alertOnOrder} className="size-4" />
                {tr("Naya order aane par")}
              </label>
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" name="alertOnReady" defaultChecked={settings.alertOnReady} className="size-4" />
                {tr("Order tayyar hone par")}
              </label>
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" name="alertOnLowStock" defaultChecked={settings.alertOnLowStock} className="size-4" />
                {tr("Kam stock par")}
              </label>
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" name="alertOnRefund" defaultChecked={settings.alertOnRefund} className="size-4" />
                {tr("Refund hone par")}
              </label>
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" name="dailySummary" defaultChecked={settings.dailySummary} className="size-4" />
                {tr("Roz ka summary")}
              </label>
            </div>

            <div className="flex flex-wrap gap-2">
              <Button type="submit">{tr("Settings save karein")}</Button>
            </div>
          </form>

          <div className="mt-3 flex flex-wrap gap-2 border-t pt-3">
            <form action={sendTestAction}>
              <Button type="submit" variant="outline" size="sm">
                {tr("Test message bhejein")}
              </Button>
            </form>
            <form action={dispatchNowAction}>
              <Button type="submit" variant="outline" size="sm">
                {tr("Abhi queue bhejein")}
              </Button>
            </form>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">{tr("Outbox")}</CardTitle>
          <p className="text-xs text-muted-foreground">
            {tr("Aakhri 30 messages — jo text bahar gaya bilkul wahi yahan bhi hai.")}
          </p>
        </CardHeader>
        <CardContent className="overflow-x-auto">
          {outbox.length === 0 ? (
            <p className="text-sm text-muted-foreground">{tr("Abhi koi message nahi bheja gaya.")}</p>
          ) : (
            <table className="w-full min-w-[46rem] text-sm">
              <thead>
                <tr className="border-b text-xs uppercase text-muted-foreground">
                  <th className="py-2 pe-3 text-start">{tr("Waqt")}</th>
                  <th className="py-2 pe-3 text-start">{tr("Event")}</th>
                  <th className="py-2 pe-3 text-start">{tr("Channel")}</th>
                  <th className="py-2 pe-3 text-start">{tr("Number")}</th>
                  <th className="py-2 pe-3 text-start">{tr("Text")}</th>
                  <th className="py-2 text-end">{tr("Status")}</th>
                </tr>
              </thead>
              <tbody>
                {outbox.map((row) => (
                  <tr key={row.id} className="border-b align-top last:border-0">
                    <td className="py-2 pe-3 text-xs text-muted-foreground tabular-nums">
                      {row.createdAt.slice(0, 16).replace("T", " ")}
                    </td>
                    <td className="py-2 pe-3 text-xs">{tr(EVENT_LABELS[row.event] ?? row.event)}</td>
                    <td className="py-2 pe-3 text-xs uppercase">{row.channel}</td>
                    <td className="py-2 pe-3 text-xs tabular-nums">
                      {row.recipients.map((phone) => formatPhone(phone)).join(", ") || "—"}
                    </td>
                    <td className="py-2 pe-3">
                      <p className="max-w-[22rem] whitespace-pre-line text-xs">{row.body}</p>
                      {row.lastError && (
                        <p className="mt-1 max-w-[22rem] text-xs text-destructive">{row.lastError}</p>
                      )}
                    </td>
                    <td className="py-2 text-end">
                      <div className="flex items-center justify-end gap-2">
                        <Badge variant={STATUS_VARIANT[row.status] ?? "outline"}>{tr(row.status)}</Badge>
                        {row.provider === "log" && (
                          <Badge variant="outline" title={tr("Credentials na hone par dev log")}>
                            {tr("dev log")}
                          </Badge>
                        )}
                        {(row.status === "failed" || row.status === "sent") && (
                          <form action={retryAction}>
                            <input type="hidden" name="id" value={row.id} />
                            <Button variant="outline" size="sm" type="submit">
                              {tr("Dobara")}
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

      <Card>
        <CardHeader>
          <CardTitle className="text-base">{tr("Auto dispatch (cron)")}</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-2 text-sm">
          <p className="text-muted-foreground">
            {tr("Queue khud bhejne ke liye ye endpoint har 5–15 minute par chalayein:")}
          </p>
          <code className="block overflow-x-auto rounded bg-muted px-2 py-1 text-xs" dir="ltr">
            curl -X POST https://your-domain.com/api/notifications/dispatch -H &quot;x-cron-secret:
            $CRON_SECRET&quot;
          </code>
          <p className="text-xs text-muted-foreground">
            {tr("CRON_SECRET set na ho to sirf admin session se dispatch chalta hai (owner/manager).")}
          </p>
          <p className="text-xs text-muted-foreground">
            {tr("Roz ka summary bhi isi dispatch se jata hai — waqt settings mein set karein.")}
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
