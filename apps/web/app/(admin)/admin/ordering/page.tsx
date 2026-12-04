import { redirect } from "next/navigation";
import { getTr } from "@/lib/i18n/server";
import { PageIntro } from "@/components/page-intro";
import { resolveAdminScope } from "@/lib/reports/access";
import { loadOrderingSettings, loadOrderSlots } from "@/lib/website/ordering";
import { getTenantSlug } from "@/lib/tenant";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { saveOrderingAction } from "./actions";

export const dynamic = "force-dynamic";

/** Phase 46.4 — online ordering ki setting: busy pause, slots, OTP aur tracking. */
export default async function OrderingPage({
  searchParams,
}: {
  searchParams: Promise<{ saved?: string; error?: string }>;
}) {
  const params = await searchParams;
  const tr = await getTr();
  const scope = await resolveAdminScope();
  if (!scope) redirect("/login?next=/admin/ordering");

  const settings = await loadOrderingSettings(scope.tenantId);
  const slug = await getTenantSlug();
  const slots = slug ? await loadOrderSlots(slug, 1) : { slots: [], busy: false, note: null };

  return (
    <div className="space-y-4">
      <PageIntro icon="flame" title={tr("Online ordering")} hint={tr("Busy pause, pickup slots, OTP aur tracking")} />

      {params.saved ? (
        <p className="rounded-md border border-emerald-600/40 bg-emerald-50 p-3 text-sm text-emerald-900 dark:bg-emerald-950 dark:text-emerald-100">
          {tr("Setting save ho gayi.")}
        </p>
      ) : null}
      {params.error ? (
        <p className="rounded-md bg-destructive/10 p-3 text-sm text-destructive">
          {tr("Save nahi hua — values check karein.")}
        </p>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle>{tr("Kitchen ka bojh")}</CardTitle>
        </CardHeader>
        <CardContent>
          <form action={saveOrderingAction} className="space-y-3">
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" name="busyPaused" defaultChecked={settings.busyPaused} />
              {tr("Busy — naye online order rok dein (menu phir bhi dikhta rahega)")}
            </label>

            <label className="block text-sm">
              <span className="text-muted-foreground">{tr("Busy ka paigham (guest ko dikhta hai)")}</span>
              <input
                name="busyNote"
                defaultValue={settings.busyNote ?? ""}
                maxLength={200}
                className="mt-1 min-h-[44px] w-full rounded-md border bg-background px-3"
              />
            </label>

            <div className="grid gap-3 sm:grid-cols-3">
              <label className="block text-sm">
                <span className="text-muted-foreground">{tr("Slot har (minute)")}</span>
                <input
                  type="number"
                  name="slotIntervalMinutes"
                  min={5}
                  max={120}
                  defaultValue={settings.slotIntervalMinutes}
                  className="mt-1 min-h-[44px] w-full rounded-md border bg-background px-3 tabular-nums"
                />
              </label>
              <label className="block text-sm">
                <span className="text-muted-foreground">{tr("Kam az kam tayyari (minute)")}</span>
                <input
                  type="number"
                  name="leadTimeMinutes"
                  min={0}
                  max={180}
                  defaultValue={settings.leadTimeMinutes}
                  className="mt-1 min-h-[44px] w-full rounded-md border bg-background px-3 tabular-nums"
                />
              </label>
              <label className="block text-sm">
                <span className="text-muted-foreground">{tr("Kitne din aage tak slot")}</span>
                <input
                  type="number"
                  name="slotHorizonDays"
                  min={1}
                  max={14}
                  defaultValue={settings.slotHorizonDays}
                  className="mt-1 min-h-[44px] w-full rounded-md border bg-background px-3 tabular-nums"
                />
              </label>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block text-sm">
                <span className="text-muted-foreground">{tr("OTP kis raqam se upar (Rs)")}</span>
                <input
                  type="number"
                  name="otpThreshold"
                  min={0}
                  defaultValue={Math.round(settings.otpThresholdMinor / 100)}
                  className="mt-1 min-h-[44px] w-full rounded-md border bg-background px-3 tabular-nums"
                />
              </label>
              <label className="block text-sm">
                <span className="text-muted-foreground">{tr("Kitni koshishon ke baad OTP")}</span>
                <input
                  type="number"
                  name="otpAttempts"
                  min={1}
                  max={20}
                  defaultValue={settings.otpAttemptsLimit}
                  className="mt-1 min-h-[44px] w-full rounded-md border bg-background px-3 tabular-nums"
                />
              </label>
            </div>

            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" name="trackingWhatsapp" defaultChecked={settings.trackingWhatsapp} />
              {tr("Order track karne ka WhatsApp link bhejein")}
            </label>

            <Button type="submit" className="min-h-[44px]">
              {tr("Save karein")}
            </Button>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{tr("Agle khaali slots")}</CardTitle>
        </CardHeader>
        <CardContent>
          {slots.busy ? (
            <p className="text-sm text-muted-foreground">
              {tr("Busy chal raha hai — pehle busy hataayein.")}
            </p>
          ) : slots.slots.length === 0 ? (
            <p className="text-sm text-muted-foreground">{tr("Koi slot nahi bana.")}</p>
          ) : (
            <ul className="flex flex-wrap gap-1.5 text-sm">
              {slots.slots.slice(0, 12).map((slot) => (
                <li key={slot.at} className="rounded-full border px-2.5 py-1 tabular-nums">
                  {slot.label}
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
