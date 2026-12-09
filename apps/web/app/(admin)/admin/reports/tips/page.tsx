import { redirect } from "next/navigation";
import { getTr } from "@/lib/i18n/server";
import { PageIntro } from "@/components/page-intro";
import { resolveAdminScope, todayISO } from "@/lib/reports/access";
import { clampRange } from "@/lib/reports/format";
import { loadTipPoolRows } from "@/lib/reports/data";
import { distributePool, poolBalances, weightForRole } from "@/lib/reports/tip-pool";
import { formatMoney } from "@/lib/inventory/format";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export const dynamic = "force-dynamic";

/**
 * Phase 55 — tip pool.
 *
 * Do surtein saath dikhti hain:
 *   "jis ne li" — us staff ki apni tip
 *   "pool" — role ke weight se bantti hui (waiter 50%, cashier 25%, kitchen 15%, rider 10%)
 *
 * Pool hamesha total ke barabar bantta hai (largest remainder) — ek paisa bhi gum nahi.
 */
export default async function TipPoolPage({
  searchParams,
}: {
  searchParams: Promise<{ from?: string; to?: string }>;
}) {
  const params = await searchParams;
  const tr = await getTr();
  const scope = await resolveAdminScope();
  if (!scope) redirect("/login?next=/admin/reports/tips");

  const today = todayISO();
  const range = clampRange({ from: params.from ?? today, to: params.to ?? today }, today);

  const rows = await loadTipPoolRows({
    tenantId: scope.tenantId,
    branchId: scope.branchId,
    from: range.from,
    to: range.to,
  });

  const totalMinor = rows.reduce((sum, row) => sum + row.tipMinor, 0);
  const pool = distributePool(
    rows.map((row) => ({
      id: row.staffId || row.staffName,
      name: row.staffName,
      role: row.role,
      tipMinor: row.tipMinor,
    })),
    totalMinor,
  );
  const balanced = poolBalances(pool, totalMinor);

  return (
    <div className="flex flex-col gap-4">
      <PageIntro icon="hand-coins" title={tr("Tip pool")} hint={tr("Kis staff ne kitni tip li, pool ka hisaab")} />

      <form action="/admin/reports/tips" method="get" className="flex flex-wrap items-end gap-2">
        <div className="flex flex-col gap-1">
          <Label htmlFor="from">{tr("Se")}</Label>
          <Input id="from" type="date" name="from" defaultValue={range.from} className="min-h-[44px]" />
        </div>
        <div className="flex flex-col gap-1">
          <Label htmlFor="to">{tr("Tak")}</Label>
          <Input id="to" type="date" name="to" defaultValue={range.to} className="min-h-[44px]" />
        </div>
        <Button type="submit" className="min-h-[44px]">
          {tr("Dekhein")}
        </Button>
      </form>

      <div className="flex flex-wrap items-center gap-2 text-sm">
        <Badge variant="secondary">{scope.branchName}</Badge>
        <span>
          {range.from} → {range.to}
        </span>
        <Badge>{tr("Total")}: {formatMoney(totalMinor)}</Badge>
        <Badge variant={balanced ? "secondary" : "destructive"}>
          {balanced ? tr("Pool barabar bantta hai") : tr("Pool mein farq hai")}
        </Badge>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-sm">{tr("Tip by staff")}</CardTitle>
        </CardHeader>
        <CardContent className="overflow-x-auto">
          {pool.length === 0 ? (
            <p className="text-sm text-muted-foreground">{tr("Is range mein koi tip nahi")}</p>
          ) : (
            <table className="w-full min-w-[560px] text-sm">
              <thead>
                <tr className="border-b text-left">
                  <th className="py-2 pr-3 font-medium">{tr("Staff")}</th>
                  <th className="py-2 pr-3 font-medium">{tr("Role")}</th>
                  <th className="py-2 pr-3 font-medium">{tr("Orders")}</th>
                  <th className="py-2 pr-3 font-medium">{tr("Tip mili")}</th>
                  <th className="py-2 pr-3 font-medium">{tr("Pool share")}</th>
                </tr>
              </thead>
              <tbody>
                {pool.map((share) => {
                  const row = rows.find((item) => (item.staffId || item.staffName) === share.id);
                  return (
                    <tr key={share.id} className="border-b last:border-0">
                      <td className="py-2 pr-3">{share.name}</td>
                      <td className="py-2 pr-3 capitalize">
                        {share.role} <span className="text-xs text-muted-foreground">({weightForRole(share.role) / 100}%)</span>
                      </td>
                      <td className="py-2 pr-3 tabular-nums">{row?.orders ?? 0}</td>
                      <td className="py-2 pr-3 tabular-nums">{formatMoney(share.tipMinor)}</td>
                      <td className="py-2 pr-3 tabular-nums">{formatMoney(share.shareMinor)}</td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr className="border-t font-medium">
                  <td className="py-2 pr-3">{tr("Total")}</td>
                  <td />
                  <td />
                  <td className="py-2 pr-3 tabular-nums">{formatMoney(totalMinor)}</td>
                  <td className="py-2 pr-3 tabular-nums">
                    {formatMoney(pool.reduce((sum, share) => sum + share.shareMinor, 0))}
                  </td>
                </tr>
              </tfoot>
            </table>
          )}
        </CardContent>
      </Card>

      <p className="text-xs text-muted-foreground">
        {tr("Pool role ke weight se bantta hai; bachay hue paise baray hisson ko jate hain.")}
      </p>
    </div>
  );
}
