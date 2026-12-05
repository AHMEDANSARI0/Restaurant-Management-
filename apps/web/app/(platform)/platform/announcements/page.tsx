import { cookies } from "next/headers";
import { AppShell } from "@/components/app-shell";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { getTr } from "@/lib/i18n/server";
import { loadAnnouncements, loadGrowthMetrics } from "@/lib/platform/support";
import { saveAnnouncementAction } from "./actions";

export const dynamic = "force-dynamic";

const PLATFORM_NAV = [
  { href: "/platform", label: "Tenants" },
  { href: "/platform/plans", label: "Plans" },
  { href: "/platform/billing", label: "Money" },
  { href: "/platform/tickets", label: "Support" },
  { href: "/platform/announcements", label: "Announcements" },
];

/** 47.3 — platform ke paigham + growth numbers. */
export default async function AnnouncementsPage({
  searchParams,
}: {
  searchParams: Promise<{ saved?: string; error?: string }>;
}) {
  const params = await searchParams;
  const tr = await getTr();
  const locale = (await cookies()).get("locale")?.value ?? "en";
  const [items, growth] = await Promise.all([loadAnnouncements(), loadGrowthMetrics()]);

  const cards = [
    { label: tr("Tenants"), value: growth.tenantsTotal },
    { label: tr("Naye (30 din)"), value: growth.tenantsNew30d },
    { label: tr("Active (7 din)"), value: growth.tenantsActive7d },
    { label: tr("Khamosh (7 din)"), value: growth.tenantsNoOrders7d },
    { label: tr("Orders (30 din)"), value: growth.orders30d },
    { label: tr("Staff"), value: growth.staffTotal },
    { label: tr("Khule tickets"), value: growth.openTickets },
    { label: tr("Trial khatam (7 din)"), value: growth.trialsEnding7d },
  ];

  return (
    <AppShell title="Platform Admin" locale={locale} nav={PLATFORM_NAV}>
      <div className="flex flex-col gap-4">
        <h1 className="text-2xl font-bold">{tr("Announcements")}</h1>

        {params.saved ? (
          <p className="rounded-md bg-muted p-3 text-sm" role="status">
            {tr("Save ho gaya")}
          </p>
        ) : null}
        {params.error ? (
          <p className="rounded-md bg-destructive/10 p-3 text-sm text-destructive" role="alert">
            {tr("Nahi hua")}
          </p>
        ) : null}

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {cards.map((card) => (
            <Card key={card.label}>
              <CardContent className="p-3">
                <p className="text-xs text-muted-foreground">{card.label}</p>
                <p className="text-lg font-semibold">{card.value}</p>
              </CardContent>
            </Card>
          ))}
        </div>

        <Card>
          <CardHeader>
            <CardTitle>{tr("Naya paigham")}</CardTitle>
          </CardHeader>
          <CardContent>
            <form action={saveAnnouncementAction} className="grid gap-2 sm:grid-cols-2">
              <label className="text-xs sm:col-span-2">
                <span className="text-muted-foreground">{tr("Title")}</span>
                <input name="title" required maxLength={120} className="mt-1 min-h-[40px] w-full rounded-md border bg-background px-2" />
              </label>
              <label className="text-xs sm:col-span-2">
                <span className="text-muted-foreground">{tr("Paigham")}</span>
                <textarea name="body" required rows={3} maxLength={1000} className="mt-1 w-full rounded-md border bg-background px-2 py-2" />
              </label>
              <label className="text-xs">
                <span className="text-muted-foreground">{tr("Qism")}</span>
                <select name="level" className="mt-1 block min-h-[40px] w-full rounded-md border bg-background px-2">
                  <option value="info">{tr("Khabar")}</option>
                  <option value="warning">{tr("Zaroori")}</option>
                  <option value="maintenance">{tr("Maintenance")}</option>
                </select>
              </label>
              <label className="text-xs">
                <span className="text-muted-foreground">{tr("Kab tak (khaali = hamesha)")}</span>
                <input type="date" name="expiresAt" className="mt-1 block min-h-[40px] w-full rounded-md border bg-background px-2" />
              </label>
              <div className="sm:col-span-2">
                <Button type="submit" className="min-h-[40px]">
                  {tr("Bhejein")}
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>
              {tr("Chalne wale paigham")} ({items.length})
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-sm">
            {items.length === 0 ? <p className="text-muted-foreground">{tr("Koi paigham nahi.")}</p> : null}
            {items.map((item) => (
              <div key={item.id} className="rounded-md border p-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">{item.title}</span>
                  <Badge variant={item.level === "info" ? "secondary" : "destructive"}>{item.level}</Badge>
                  {item.expiresAt ? (
                    <span className="text-xs text-muted-foreground">
                      {new Date(item.expiresAt).toLocaleDateString("en-PK")}
                    </span>
                  ) : null}
                </div>
                <p className="mt-1 text-muted-foreground">{item.body}</p>
              </div>
            ))}
          </CardContent>
        </Card>
      </div>
    </AppShell>
  );
}
