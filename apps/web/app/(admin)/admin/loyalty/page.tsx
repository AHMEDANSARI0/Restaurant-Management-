import { redirect } from "next/navigation";
import { getTr } from "@/lib/i18n/server";
import { PageIntro } from "@/components/page-intro";
import { resolveAdminScope } from "@/lib/reports/access";
import { loadCustomers, loadLoyaltyConfig, loadRecentLedger } from "@/lib/crm/data";
import { formatPhone, formatPoints } from "@/lib/crm/format";
import { formatMoney } from "@/lib/inventory/format";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { saveLoyaltyConfigAction } from "./actions";

export const dynamic = "force-dynamic";

export default async function LoyaltyPage({
  searchParams,
}: {
  searchParams: Promise<{ ok?: string; error?: string }>;
}) {
  const tr = await getTr();
  const { ok, error } = await searchParams;
  const scope = await resolveAdminScope();
  if (!scope) redirect("/login?next=/admin/loyalty");

  const [config, customers, ledger] = await Promise.all([
    loadLoyaltyConfig(scope.tenantId),
    loadCustomers(scope.tenantId),
    loadRecentLedger(scope.tenantId, 12),
  ]);

  const topCustomers = [...customers].sort((a, b) => b.points - a.points).slice(0, 5);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <PageIntro icon="gift" title={tr("Loyalty")} hint={tr("Points aur vouchers ka program")} />
        </div>
        <a href="/admin/customers" className="rounded-md border border-input px-3 py-2 text-sm hover:bg-muted">
          Customers →
        </a>
      </div>

      {ok === "saved" && (
        <div className="rounded-md border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-sm">
          Loyalty settings save ho gayin.
        </div>
      )}
      {error && (
        <div className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm">
          {error === "invalid-tiers"
            ? "Gold tier ka threshold Silver se bara hona chahiye."
            : "Settings save nahi huin — values check karein."}
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Program settings</CardTitle>
          </CardHeader>
          <CardContent>
            <form action={saveLoyaltyConfigAction} className="grid gap-3">
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" name="isEnabled" defaultChecked={config.isEnabled} className="h-4 w-4" />
                {tr("Loyalty program chalu hai")}
              </label>

              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <Label htmlFor="earnPointsPer100">Points per Rs 100</Label>
                  <Input
                    id="earnPointsPer100"
                    name="earnPointsPer100"
                    type="number"
                    min={0}
                    defaultValue={config.earnPointsPer100}
                    className="mt-1"
                  />
                </div>
                <div>
                  <Label htmlFor="pointValue">{tr("1 point ki value (Rs)")}</Label>
                  <Input
                    id="pointValue"
                    name="pointValue"
                    type="number"
                    step="0.01"
                    min={0}
                    defaultValue={(config.pointValueMinor / 100).toFixed(2)}
                    className="mt-1"
                  />
                </div>
              </div>

              <div>
                <Label htmlFor="minRedeemPoints">Minimum redeem points</Label>
                <Input
                  id="minRedeemPoints"
                  name="minRedeemPoints"
                  type="number"
                  min={0}
                  defaultValue={config.minRedeemPoints}
                  className="mt-1"
                />
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <Label htmlFor="silverSpend">Silver tier spend (Rs)</Label>
                  <Input
                    id="silverSpend"
                    name="silverSpend"
                    type="number"
                    min={0}
                    defaultValue={Math.round(config.tierSilverSpendMinor / 100)}
                    className="mt-1"
                  />
                </div>
                <div>
                  <Label htmlFor="goldSpend">Gold tier spend (Rs)</Label>
                  <Input
                    id="goldSpend"
                    name="goldSpend"
                    type="number"
                    min={0}
                    defaultValue={Math.round(config.tierGoldSpendMinor / 100)}
                    className="mt-1"
                  />
                </div>
              </div>

              <Button type="submit">Save settings</Button>
            </form>
          </CardContent>
        </Card>

        <div className="flex flex-col gap-4">
          <Card>
            <CardHeader>
              <CardTitle>Top points balance</CardTitle>
            </CardHeader>
            <CardContent>
              {topCustomers.length === 0 ? (
                <p className="text-sm text-muted-foreground">{tr("Abhi koi customer nahi.")}</p>
              ) : (
                <ul className="flex flex-col gap-2 text-sm">
                  {topCustomers.map((customer) => (
                    <li key={customer.customerId} className="flex items-center justify-between border-b pb-1 last:border-0">
                      <a href={`/admin/customers/${customer.customerId}`} className="hover:underline">
                        {customer.name}
                        <span className="block text-xs text-muted-foreground">{formatPhone(customer.phone)}</span>
                      </a>
                      <span className="tabular-nums">{formatPoints(customer.points)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Recent points activity</CardTitle>
            </CardHeader>
            <CardContent>
              {ledger.length === 0 ? (
                <p className="text-sm text-muted-foreground">{tr("Abhi koi activity nahi.")}</p>
              ) : (
                <ul className="flex flex-col gap-2 text-sm">
                  {ledger.map((row) => (
                    <li key={row.id} className="flex items-center justify-between border-b pb-1 last:border-0">
                      <span>
                        {row.customerName}
                        <span className="block text-xs text-muted-foreground">
                          {row.note ?? row.kind}
                        </span>
                      </span>
                      <Badge variant={row.points > 0 ? "secondary" : "outline"}>
                        {row.points > 0 ? "+" : ""}
                        {row.points}
                      </Badge>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
        </div>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>{tr("Voucher kaise kaam karta hai")}</CardTitle>
        </CardHeader>
        <CardContent className="text-sm text-muted-foreground">
          <p>
            1. Customer profile par <strong>Redeem</strong> dabayein — {config.minRedeemPoints} points ={" "}
            {formatMoney(config.minRedeemPoints * config.pointValueMinor)} ka code ban jata hai (jaise{" "}
            <span className="font-mono">LP9F2C1A7B</span>).
          </p>
          <p className="mt-1">
            {tr("2. POS par discount code ki jagah wahi code likhein — discount engine khud amount laga deta hai (single use).")}
          </p>
          <p className="mt-1">{tr("3. Code 30 din tak chalta hai; ek dafa use hote hi khatam.")}</p>
        </CardContent>
      </Card>
    </div>
  );
}
