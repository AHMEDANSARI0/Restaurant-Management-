import { redirect } from "next/navigation";
import { getTr } from "@/lib/i18n/server";
import { PageIntro } from "@/components/page-intro";
import { resolveAdminScope } from "@/lib/reports/access";
import {
  daysLabel,
  limitLabel,
  loadPlans,
  loadTenantPlan,
  priceLabel,
  usagePercent,
  usageTone,
  type PlanLimits,
} from "@/lib/billing/plan";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { dueLabel, invoiceTone, loadInvoices } from "@/lib/billing/invoices";
import { requestUpgradeAction } from "./actions";

export const dynamic = "force-dynamic";

const LIMIT_KEYS: (keyof PlanLimits)[] = ["branches", "staff", "tables", "menu_items", "orders_per_month"];

const STATUS_TEXT: Record<string, string> = {
  trial: "Trial chal raha hai",
  active: "Plan chal raha hai",
  past_due: "Payment baqi hai",
  suspended: "Band hai",
  cancelled: "Cancel ho gaya",
  none: "Koi plan set nahi",
};

/** Phase 47.1 — mera plan, kitna use hua, aur upgrade ki darkhwast. */
export default async function BillingPage({
  searchParams,
}: {
  searchParams: Promise<{ saved?: string; error?: string }>;
}) {
  const params = await searchParams;
  const tr = await getTr();
  const scope = await resolveAdminScope();
  if (!scope) redirect("/login?next=/admin/billing");

  const plan = await loadTenantPlan(scope.tenantId);
  const plans = await loadPlans();
  const invoices = await loadInvoices(scope.tenantId);
  const upgrades = plans.filter((row) => row.isPublic && row.isActive && row.code !== plan.planCode);

  return (
    <div className="space-y-4">
      <PageIntro icon="credit-card" title={tr("Mera plan")} hint={tr("Plan, limits aur upgrade")} />

      {params.saved ? (
        <p className="rounded-md bg-emerald-500/10 p-3 text-sm text-emerald-700">{tr("Darkhwast bhej di gayi.")}</p>
      ) : null}
      {params.error ? (
        <p role="alert" className="rounded-md bg-destructive/10 p-3 text-sm text-destructive">
          {tr("Nahi hua — dobara koshish karein.")}
        </p>
      ) : null}

      {plan.readOnly ? (
        <p role="alert" className="rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-sm">
          {tr("Subscription ki wajah se app abhi sirf parhne ke liye hai — naya order nahi banega. Payment karein ya support se raabta karein.")}
        </p>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle>{tr("Aap ka plan")}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3 text-sm">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-lg font-semibold">{plan.planName ?? tr("Koi plan nahi")}</span>
            {plan.planCode ? <Badge variant="outline">{plan.planCode}</Badge> : null}
            <Badge variant={plan.readOnly ? "destructive" : "secondary"}>
              {tr(STATUS_TEXT[plan.status] ?? plan.status)}
            </Badge>
            {plan.daysLeft !== null ? <span className="text-muted-foreground">{daysLabel(plan.daysLeft, plan.status)}</span> : null}
          </div>

          <p className="text-muted-foreground">
            {priceLabel(plan.priceMinor, plan.currency)}
            {plan.status === "trial" ? ` · ${tr("trial ke baad")}` : ` · ${tr("har mahine")}`}
          </p>

          {plan.trialEndsAt ? (
            <p className="text-muted-foreground">
              {tr("Trial khatam")}: {new Date(plan.trialEndsAt).toLocaleDateString("en-PK")}
            </p>
          ) : null}
          {plan.currentPeriodEnd ? (
            <p className="text-muted-foreground">
              {tr("Agli tareekh")}: {new Date(plan.currentPeriodEnd).toLocaleDateString("en-PK")}
            </p>
          ) : null}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{tr("Kitna use hua")}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          {LIMIT_KEYS.map((key) => {
            const used = plan.usage[key];
            const limit = plan.limits[key];
            const percent = usagePercent(used, limit);
            const tone = usageTone(used, limit);

            return (
              <div key={key}>
                <div className="flex items-center justify-between text-sm">
                  <span>{tr(limitLabel(key))}</span>
                  <span className="text-muted-foreground">
                    {used}
                    {limit === null ? ` / ${tr("behad")}` : ` / ${limit}`}
                  </span>
                </div>
                <div className="mt-1 h-2 w-full overflow-hidden rounded-full bg-muted">
                  <div
                    className={
                      tone === "full"
                        ? "h-full bg-destructive"
                        : tone === "warning"
                          ? "h-full bg-amber-500"
                          : "h-full bg-primary"
                    }
                    style={{ width: `${percent ?? 4}%` }}
                  />
                </div>
                {tone === "full" ? (
                  <p className="mt-1 text-xs text-destructive">{tr("Limit pura — mazeed add nahi hoga.")}</p>
                ) : null}
              </div>
            );
          })}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{tr("Bills")}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2 text-sm">
          {invoices.length === 0 ? (
            <p className="text-muted-foreground">{tr("Abhi koi bill nahi.")}</p>
          ) : (
            invoices.map((invoice) => {
              const tone = invoiceTone(invoice.status, invoice.daysOverdue);
              return (
                <div key={invoice.id} className="flex flex-wrap items-center gap-2 border-b pb-1 last:border-0">
                  <span>{new Date(invoice.periodStart).toLocaleDateString("en-PK")}</span>
                  <span className="font-medium">{priceLabel(invoice.amountMinor, invoice.currency)}</span>
                  <Badge variant={tone === "paid" ? "default" : tone === "overdue" ? "destructive" : "secondary"}>
                    {invoice.status}
                  </Badge>
                  {invoice.daysOverdue > 0 ? (
                    <span className="text-xs text-destructive">{dueLabel(invoice.daysOverdue, invoice.status)}</span>
                  ) : null}
                  {invoice.paidAt ? (
                    <span className="text-xs text-muted-foreground">
                      {new Date(invoice.paidAt).toLocaleDateString("en-PK")}
                    </span>
                  ) : null}
                </div>
              );
            })
          )}
        </CardContent>
      </Card>

      {upgrades.length > 0 ? (
        <Card>
          <CardHeader>
            <CardTitle>{tr("Upgrade chahiye?")}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            <p className="text-muted-foreground">
              {tr("Plan badalne ki darkhwast bhejein — support aap se raabta karega (paisa haath se ya transfer se).")}
            </p>
            <ul className="space-y-2">
              {upgrades.map((row) => (
                <li key={row.id} className="flex flex-wrap items-center justify-between gap-2 rounded-md border p-2">
                  <span>
                    {row.name} · {priceLabel(row.priceMinor, row.currency)}
                    <span className="ms-2 text-xs text-muted-foreground">
                      {row.limits.branches ?? "—"} {tr("branches")} · {row.limits.staff ?? "—"} {tr("staff")}
                    </span>
                  </span>
                  <form action={requestUpgradeAction}>
                    <input type="hidden" name="planCode" value={row.code ?? row.name} />
                    <Button type="submit" size="sm" variant="outline" className="min-h-[36px]">
                      {tr("Darkhwast bhejein")}
                    </Button>
                  </form>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}
