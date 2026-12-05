import Link from "next/link";
import { cookies } from "next/headers";
import { AppShell } from "@/components/app-shell";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { getTr } from "@/lib/i18n/server";
import { loadPlatformTenantsAndMetrics } from "@/lib/platform/data";
import { loadPlans, priceLabel } from "@/lib/billing/plan";
import { setTenantStatusAction } from "./actions";

export const dynamic = "force-dynamic";

const PLATFORM_NAV = [
  { href: "/platform", label: "Tenants" },
  { href: "/platform/plans", label: "Plans" },
  { href: "/platform/tickets", label: "Support" },
];

/** Phase 47.1 — SaaS owner ka control room: MRR, trials, limits, plan. */
export default async function PlatformPage({
  searchParams,
}: {
  searchParams: Promise<{ saved?: string; error?: string }>;
}) {
  const params = await searchParams;
  const tr = await getTr();
  const locale = (await cookies()).get("locale")?.value ?? "en";

  const [{ rows, metrics }, plans] = await Promise.all([loadPlatformTenantsAndMetrics(), loadPlans()]);
  const planCodes = plans.map((plan) => plan.code ?? plan.name);

  const cards = [
    { label: tr("Tenants"), value: metrics.tenants, hint: tr("kul restaurants") },
    { label: tr("Active"), value: metrics.active, hint: tr("paisa de rahe hain") },
    { label: tr("Trial"), value: metrics.trial, hint: tr("trial par") },
    { label: tr("Past due"), value: metrics.pastDue, hint: tr("payment baqi") },
    { label: tr("MRR"), value: priceLabel(metrics.mrrMinor), hint: tr("mahina") },
    { label: tr("Read-only"), value: metrics.readOnly, hint: tr("order band") },
  ];

  return (
    <AppShell title="Platform Admin" locale={locale} nav={PLATFORM_NAV}>
      <div className="flex flex-col gap-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h1 className="text-2xl font-bold">{tr("Tenants")}</h1>
          <Link href="/platform/plans" className="text-sm underline">
            {tr("Plans dekhein")}
          </Link>
        </div>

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
                <p className="text-xl font-semibold">{card.value}</p>
                <p className="text-xs text-muted-foreground">{card.hint}</p>
              </CardContent>
            </Card>
          ))}
        </div>

        <Card>
          <CardHeader>
            <CardTitle>{tr("All restaurants")}</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="flex flex-col gap-2">
              {rows.map((row) => (
                <div key={row.id} className="flex flex-wrap items-center gap-3 rounded-md border p-3">
                  <Link href={`/platform/tenants/${row.id}`} className="font-medium underline">
                    {row.name}
                  </Link>
                  <span className="text-sm text-muted-foreground">{row.slug}</span>
                  {row.isDemo ? <Badge variant="secondary">demo</Badge> : null}
                  <Badge variant={row.status === "active" ? "default" : "destructive"}>{row.status}</Badge>
                  <Badge variant="outline">{row.plan.planName ?? tr("plan nahi")}</Badge>
                  {row.plan.status !== "none" ? (
                    <span className="text-xs text-muted-foreground">
                      {row.plan.status}
                      {row.plan.daysLeft !== null ? ` · ${row.plan.daysLeft} ${tr("din")}` : ""}
                    </span>
                  ) : null}
                  {row.plan.readOnly ? <Badge variant="destructive">{tr("read-only")}</Badge> : null}

                  <div className="ms-auto flex flex-wrap items-center gap-2">
                    <form action={setTenantStatusAction}>
                      <input type="hidden" name="tenantId" value={row.id} />
                      <input type="hidden" name="status" value={row.status === "suspended" ? "active" : "suspended"} />
                      <Button size="sm" variant={row.status === "suspended" ? "default" : "destructive"} type="submit">
                        {row.status === "suspended" ? tr("Activate") : tr("Suspend")}
                      </Button>
                    </form>
                  </div>
                </div>
              ))}
              {rows.length === 0 ? (
                <p className="text-sm text-muted-foreground">{tr("Koi tenant nahi — seed chalayein.")}</p>
              ) : null}
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>{tr("Plans")}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-sm">
            {plans.map((plan) => (
              <div key={plan.id} className="flex flex-wrap items-center gap-2 border-b pb-2 last:border-0">
                <span className="font-medium">{plan.name}</span>
                {plan.code ? <Badge variant="outline">{plan.code}</Badge> : null}
                <span>{priceLabel(plan.priceMinor, plan.currency)}</span>
                <span className="text-xs text-muted-foreground">
                  {plan.limits.branches ?? "—"} {tr("branches")} · {plan.limits.staff ?? "—"} {tr("staff")} ·{" "}
                  {plan.limits.tables ?? "—"} {tr("tables")} · {plan.limits.menu_items ?? "—"} {tr("items")}
                </span>
                {!plan.isActive ? <Badge variant="secondary">{tr("band")}</Badge> : null}
              </div>
            ))}
            {planCodes.length === 0 ? <p className="text-muted-foreground">{tr("Plans set nahi.")}</p> : null}
          </CardContent>
        </Card>
      </div>
    </AppShell>
  );
}
