import Link from "next/link";
import { cookies } from "next/headers";
import { AppShell } from "@/components/app-shell";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { getTr } from "@/lib/i18n/server";
import { loadDunningQueue, loadMrrSummary, nextDunningStep } from "@/lib/billing/invoices";
import { priceLabel } from "@/lib/billing/plan";
import { logDunningAction } from "../actions";

export const dynamic = "force-dynamic";

const PLATFORM_NAV = [
  { href: "/platform", label: "Tenants" },
  { href: "/platform/plans", label: "Plans" },
  { href: "/platform/billing", label: "Money" },
  { href: "/platform/tickets", label: "Support" },
];

/** 47.2 — paisa: MRR, wasooli, aur kis ko yaad dilana hai. */
export default async function PlatformBillingPage({
  searchParams,
}: {
  searchParams: Promise<{ saved?: string; error?: string }>;
}) {
  const params = await searchParams;
  const tr = await getTr();
  const locale = (await cookies()).get("locale")?.value ?? "en";

  const [summary, queue] = await Promise.all([loadMrrSummary(), loadDunningQueue()]);

  const cards = [
    { label: tr("MRR"), value: priceLabel(summary.mrrMinor), hint: tr("mahina") },
    { label: tr("Wasooli (30 din)"), value: priceLabel(summary.collected30dMinor), hint: tr("paisa aya") },
    { label: tr("Baqi"), value: priceLabel(summary.outstandingMinor), hint: tr("overdue") },
    { label: tr("Overdue invoices"), value: summary.overdueInvoices, hint: tr("yaad dilana") },
    { label: tr("Trial khatam (7 din)"), value: summary.trialsEnding7d, hint: tr("call karein") },
    { label: tr("Past due"), value: summary.pastDue, hint: tr("grace mein") },
  ];

  return (
    <AppShell title="Platform Admin" locale={locale} nav={PLATFORM_NAV}>
      <div className="flex flex-col gap-4">
        <h1 className="text-2xl font-bold">{tr("Money")}</h1>

        {params.saved ? (
          <p className="rounded-md bg-muted p-3 text-sm" role="status">
            {tr("Save ho gaya")}: {params.saved}
          </p>
        ) : null}
        {params.error ? (
          <p className="rounded-md bg-destructive/10 p-3 text-sm text-destructive" role="alert">
            {tr("Nahi hua")}: {params.error}
          </p>
        ) : null}

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          {cards.map((card) => (
            <Card key={card.label}>
              <CardContent className="p-3">
                <p className="text-xs text-muted-foreground">{card.label}</p>
                <p className="text-lg font-semibold">{card.value}</p>
                <p className="text-xs text-muted-foreground">{card.hint}</p>
              </CardContent>
            </Card>
          ))}
        </div>

        <Card>
          <CardHeader>
            <CardTitle>
              {tr("Yaad dilana")} ({queue.length})
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-sm">
            {queue.length === 0 ? (
              <p className="text-muted-foreground">{tr("Koi invoice late nahi — sab saaf hai.")}</p>
            ) : null}
            {queue.map((row) => {
              const step = nextDunningStep(row.attempts);
              return (
                <div key={row.invoiceId} className="rounded-md border p-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <Link href={`/platform/tenants/${row.tenantId}`} className="font-medium underline">
                      {row.tenantName}
                    </Link>
                    <Badge variant="destructive">{row.daysOverdue} {tr("din late")}</Badge>
                    <span>{priceLabel(row.amountMinor, row.currency)}</span>
                    <span className="text-xs text-muted-foreground">
                      {row.attempts} {tr("koshishein")}
                      {row.lastAttemptAt ? ` · ${new Date(row.lastAttemptAt).toLocaleDateString("en-PK")}` : ""}
                    </span>
                    <Badge variant="outline">{tr("agla")}: {step}</Badge>
                  </div>
                  <div className="mt-2 flex flex-wrap gap-2">
                    <form action={logDunningAction}>
                      <input type="hidden" name="tenantId" value={row.tenantId} />
                      <input type="hidden" name="invoiceId" value={row.invoiceId} />
                      <input type="hidden" name="channel" value="whatsapp" />
                      <input type="hidden" name="outcome" value="sent" />
                      <Button type="submit" size="sm" variant="outline" className="min-h-[32px] text-xs">
                        {tr("WhatsApp bheja")}
                      </Button>
                    </form>
                    <form action={logDunningAction}>
                      <input type="hidden" name="tenantId" value={row.tenantId} />
                      <input type="hidden" name="invoiceId" value={row.invoiceId} />
                      <input type="hidden" name="channel" value="call" />
                      <input type="hidden" name="outcome" value="promised" />
                      <Button type="submit" size="sm" variant="outline" className="min-h-[32px] text-xs">
                        {tr("Call — wada kiya")}
                      </Button>
                    </form>
                    <Link href={`/platform/tenants/${row.tenantId}`} className="text-xs underline">
                      {tr("invoice dekhein")}
                    </Link>
                  </div>
                </div>
              );
            })}
          </CardContent>
        </Card>
      </div>
    </AppShell>
  );
}
