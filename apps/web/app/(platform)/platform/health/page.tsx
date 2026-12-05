import Link from "next/link";
import { cookies } from "next/headers";
import { AppShell } from "@/components/app-shell";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { getTr } from "@/lib/i18n/server";
import { loadHealth, riskTone, silenceOf } from "@/lib/platform/health";

export const dynamic = "force-dynamic";

const PLATFORM_NAV = [
  { href: "/platform", label: "Tenants" },
  { href: "/platform/plans", label: "Plans" },
  { href: "/platform/billing", label: "Money" },
  { href: "/platform/tickets", label: "Support" },
  { href: "/platform/announcements", label: "Announcements" },
  { href: "/platform/health", label: "Health" },
];

/** 47.4 — kis tenant ko call karna hai (churn se pehle). */
export default async function HealthPage({
  searchParams,
}: {
  searchParams: Promise<{ only?: string }>;
}) {
  const params = await searchParams;
  const tr = await getTr();
  const locale = (await cookies()).get("locale")?.value ?? "en";
  const onlyRisk = params.only === "risk";
  const rows = await loadHealth(onlyRisk);

  return (
    <AppShell title="Platform Admin" locale={locale} nav={PLATFORM_NAV}>
      <div className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="text-2xl font-bold">{tr("Health")}</h1>
          <Link
            href="/platform/health"
            className={onlyRisk ? "rounded-full border px-2.5 py-1 text-xs text-muted-foreground" : "rounded-full border border-primary bg-primary px-2.5 py-1 text-xs text-primary-foreground"}
          >
            {tr("Sab")}
          </Link>
          <Link
            href="/platform/health?only=risk"
            className={onlyRisk ? "rounded-full border border-primary bg-primary px-2.5 py-1 text-xs text-primary-foreground" : "rounded-full border px-2.5 py-1 text-xs text-muted-foreground"}
          >
            {tr("Khatre mein")}
          </Link>
        </div>

        <Card>
          <CardHeader>
            <CardTitle>
              {rows.length} {tr("tenants")}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-sm">
            {rows.length === 0 ? <p className="text-muted-foreground">{tr("Koi tenant nahi.")}</p> : null}
            {rows.map((row) => {
              const tone = riskTone(row.risk);
              return (
                <div key={row.tenantId} className="flex flex-wrap items-center gap-2 rounded-md border p-2">
                  <Link href={`/platform/tenants/${row.tenantId}`} className="font-medium underline">
                    {row.name}
                  </Link>
                  <Badge variant={tone === "danger" ? "destructive" : tone === "warning" ? "secondary" : "outline"}>
                    {tr(row.risk)}
                  </Badge>
                  <span className="text-xs text-muted-foreground">
                    {(() => {
                      const silence = silenceOf(row.daysSilent);
                      if (silence.kind === "never") return tr("Kabhi order nahi");
                      if (silence.kind === "today") return tr("Aaj order kiya");
                      if (silence.kind === "yesterday") return tr("Kal order kiya");
                      return `${silence.days} ${tr("din se chup")}`;
                    })()}
                  </span>
                  <span className="text-xs text-muted-foreground">
                    {row.orders30d} {tr("orders (30 din)")}
                  </span>
                  <span className="text-xs text-muted-foreground">
                    {tr("Tayari")}: {row.onboardScore}%
                  </span>
                  <Badge variant="outline">{row.subStatus}</Badge>
                  <Link href={`/platform/billing?tenant=${row.tenantId}`} className="text-xs underline">
                    {tr("invoice")}
                  </Link>
                </div>
              );
            })}
          </CardContent>
        </Card>
      </div>
    </AppShell>
  );
}
