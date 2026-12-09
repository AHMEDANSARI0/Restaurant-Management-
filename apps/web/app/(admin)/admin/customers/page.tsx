import { redirect } from "next/navigation";
import { getTr } from "@/lib/i18n/server";
import { PageIntro } from "@/components/page-intro";
import { resolveAdminScope } from "@/lib/reports/access";
import { loadCustomers } from "@/lib/crm/data";
import { getActor } from "@/lib/auth/actor";
import { loadSecuritySettings } from "@/lib/auth/security-settings";
import { canSeeFullPii, maskCustomerForDisplay } from "@/lib/security/mask";
import { formatPhone, formatPoints, relDays, segmentLabel, segmentTone, tierLabel } from "@/lib/crm/format";
import { formatMoney } from "@/lib/inventory/format";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";

export const dynamic = "force-dynamic";

export default async function CustomersPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; error?: string }>;
}) {
  const tr = await getTr();
  const { q, error } = await searchParams;
  const scope = await resolveAdminScope();
  if (!scope) redirect("/login?next=/admin/customers");

  const rows = await loadCustomers(scope.tenantId, q);

  // Phase 57 — PII masking: waiter/cashier ko poora phone/naam nahi (setting se).
  const [actor, security] = await Promise.all([
    getActor(),
    loadSecuritySettings(scope.tenantId),
  ]);
  const fullPii = canSeeFullPii(actor?.role, security.maskPii);
  const customers = rows.map((row) => maskCustomerForDisplay(row, fullPii));

  const totalSpend = customers.reduce((sum, row) => sum + row.lifetimeSpendMinor, 0);
  const repeat = customers.filter((row) => row.ordersCount > 1).length;
  const lapsed = customers.filter((row) => row.segment === "lapsed").length;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <PageIntro icon="users" title={tr("Customers")} hint={tr("Kaun kitni dafa aaya, kitna kharch kiya")} />
        </div>
        <a href="/admin/loyalty" className="rounded-md border border-input px-3 py-2 text-sm hover:bg-muted">
          Loyalty settings
        </a>
      </div>

      {error && (
        <div className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm">
          {tr("Kuch ghalat hua — dobara koshish karein.")}
        </div>
      )}

      {security.maskPii && !fullPii && (
        <p className="rounded-md border bg-muted px-3 py-2 text-xs text-muted-foreground">
          {tr("Phone numbers and names are masked for your role. Ask an owner to see them in full.")}
        </p>
      )}

      <div className="grid gap-3 sm:grid-cols-3">
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">Total customers</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-2xl font-semibold tabular-nums">{customers.length}</p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">Repeat customers</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-2xl font-semibold tabular-nums">{repeat}</p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">Lifetime spend</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-2xl font-semibold tabular-nums">{formatMoney(totalSpend)}</p>
            <p className="text-xs text-muted-foreground">{lapsed} lapsed customers</p>
          </CardContent>
        </Card>
      </div>

      <form method="get" className="flex gap-2">
        <Input name="q" defaultValue={q ?? ""} placeholder={tr("Naam ya phone se search…")} className="max-w-sm" />
        <Button type="submit" variant="outline">
          Search
        </Button>
      </form>

      <Card>
        <CardContent className="overflow-x-auto pt-6">
          {customers.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              {tr("Koi customer nahi mila. QR order ya counter par phone number lene se customer khud ban jayega.")}
            </p>
          ) : (
            <table className="w-full text-sm">
              <thead className="text-left text-muted-foreground">
                <tr>
                  <th className="py-2">Customer</th>
                  <th className="py-2">Segment</th>
                  <th className="py-2">Tier</th>
                  <th className="py-2 text-right">{tr("Orders")}</th>
                  <th className="py-2 text-right">Spend</th>
                  <th className="py-2 text-right">Points</th>
                  <th className="py-2 text-right">Last visit</th>
                </tr>
              </thead>
              <tbody>
                {customers.map((row) => (
                  <tr key={row.customerId} className="border-t">
                    <td className="py-2">
                      <a href={`/admin/customers/${row.customerId}`} className="font-medium hover:underline">
                        {row.name}
                      </a>
                      <span className="block text-xs text-muted-foreground">
                        {formatPhone(row.phone)}
                        {row.isOptedIn ? tr(" · marketing ok") : ""}
                      </span>
                    </td>
                    <td className="py-2">
                      <Badge variant={segmentTone(row.segment)}>{segmentLabel(row.segment, tr)}</Badge>
                    </td>
                    <td className="py-2 text-muted-foreground">{tierLabel(row.tier, tr)}</td>
                    <td className="py-2 text-right tabular-nums">{row.ordersCount}</td>
                    <td className="py-2 text-right tabular-nums">{formatMoney(row.lifetimeSpendMinor)}</td>
                    <td className="py-2 text-right tabular-nums">{formatPoints(row.points)}</td>
                    <td className="py-2 text-right text-xs text-muted-foreground">{relDays(row.daysSinceLast, tr)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
