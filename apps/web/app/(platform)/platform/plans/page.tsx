import Link from "next/link";
import { cookies } from "next/headers";
import { AppShell } from "@/components/app-shell";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { getTr } from "@/lib/i18n/server";
import { loadPlans, priceLabel } from "@/lib/billing/plan";

export const dynamic = "force-dynamic";

const PLATFORM_NAV = [
  { href: "/platform", label: "Tenants" },
  { href: "/platform/plans", label: "Plans" },
  { href: "/platform/tickets", label: "Support" },
];

/** 47.1 — plans ka catalogue (limits ka source of truth DB hai). */
export default async function PlansPage() {
  const tr = await getTr();
  const locale = (await cookies()).get("locale")?.value ?? "en";
  const plans = await loadPlans();

  return (
    <AppShell title="Platform Admin" locale={locale} nav={PLATFORM_NAV}>
      <div className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="text-2xl font-bold">{tr("Plans")}</h1>
          <Link href="/platform" className="text-sm underline">
            ← {tr("Tenants")}
          </Link>
        </div>

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {plans.map((plan) => (
            <Card key={plan.id}>
              <CardHeader>
                <CardTitle>
                  {plan.name} {plan.code ? <span className="text-sm text-muted-foreground">({plan.code})</span> : null}
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-1 text-sm">
                <p className="text-lg font-semibold">{priceLabel(plan.priceMinor, plan.currency)}</p>
                <p className="text-muted-foreground">
                  {plan.trialDays} {tr("din trial")} · {plan.graceDays} {tr("din grace")}
                </p>
                <ul className="mt-2 space-y-1">
                  <li>
                    {tr("Branches")}: {plan.limits.branches ?? "∞"}
                  </li>
                  <li>
                    {tr("Staff")}: {plan.limits.staff ?? "∞"}
                  </li>
                  <li>
                    {tr("Tables")}: {plan.limits.tables ?? "∞"}
                  </li>
                  <li>
                    {tr("Menu items")}: {plan.limits.menu_items ?? "∞"}
                  </li>
                  <li>
                    {tr("Orders / month")}: {plan.limits.orders_per_month ?? "∞"}
                  </li>
                </ul>
                {!plan.isActive ? <p className="text-xs text-destructive">{tr("band")}</p> : null}
              </CardContent>
            </Card>
          ))}
          {plans.length === 0 ? <p className="text-sm text-muted-foreground">{tr("Plans set nahi.")}</p> : null}
        </div>

        <p className="text-xs text-muted-foreground">
          {tr("Limits DB mein hain (plans table) — SQL Editor se badlein, app khud naye numbers par chal jati hai.")}
        </p>
      </div>
    </AppShell>
  );
}
