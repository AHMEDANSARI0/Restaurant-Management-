import { redirect } from "next/navigation";
import { getTr } from "@/lib/i18n/server";
import { PageIntro } from "@/components/page-intro";
import { resolveAdminScope } from "@/lib/reports/access";
import { formatMoney } from "@/lib/inventory/format";
import { categoryLabel } from "@/lib/expenses/constants";
import {
  clampRange,
  formatBps,
  lastNDays,
  monthRange,
  pnlLines,
  periodLabel,
  todayISO,
} from "@/lib/expenses/format";
import { loadPnl } from "@/lib/expenses/data";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export const dynamic = "force-dynamic";

function previousMonth(today: string): { from: string; to: string } {
  const { from } = monthRange(today);
  const start = new Date(`${from}T00:00:00Z`);
  start.setUTCMonth(start.getUTCMonth() - 1);
  const first = start.toISOString().slice(0, 10);
  return monthRange(first);
}

export default async function PnlPage({
  searchParams,
}: {
  searchParams: Promise<{ from?: string; to?: string }>;
}) {
  const params = await searchParams;
  const tr = await getTr();
  const scope = await resolveAdminScope();
  if (!scope) redirect("/login?next=/admin/pnl");

  const today = todayISO();
  const range = clampRange({ from: params.from, to: params.to }, today);
  const view = await loadPnl(scope.branchId, range);
  const lines = pnlLines(view, tr);

  const presets: Array<{ label: string; range: { from: string; to: string } }> = [
    { label: tr("Aaj"), range: { from: today, to: today } },
    { label: tr("7 din"), range: lastNDays(today, 7) },
    { label: tr("30 din"), range: lastNDays(today, 30) },
    { label: tr("Is mahine"), range: monthRange(today) },
    { label: tr("Pichla mahina"), range: previousMonth(today) },
  ];

  const profitPositive = view.netProfitMinor >= 0;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <PageIntro icon="trending-up" title={tr("Munafa / nuqsan")} hint={tr("Kamai, kharcha aur bacha hua")} />
          <p className="text-sm text-muted-foreground">
            {scope.branchName} · {periodLabel(range)} · {tr("paisa tax ke baghair")}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <a href={`/admin/expenses?from=${range.from}&to=${range.to}`} className="rounded-md border border-input px-3 py-2 text-sm hover:bg-muted">
            {tr("Kharcha likhein →")}
          </a>
          <a
            href="/api/admin/export?entity=expenses&format=csv"
            className="rounded-md border border-input px-3 py-2 text-sm hover:bg-muted"
          >
            {tr("CSV export")}
          </a>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {presets.map((preset) => {
          const active = preset.range.from === range.from && preset.range.to === range.to;
          return (
            <a
              key={preset.label}
              href={`/admin/pnl?from=${preset.range.from}&to=${preset.range.to}`}
              className={`rounded-md border px-3 py-1.5 text-sm ${
                active ? "border-foreground bg-foreground text-background" : "border-input hover:bg-muted"
              }`}
            >
              {preset.label}
            </a>
          );
        })}
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card>
          <CardHeader>
            <CardTitle className="text-sm font-medium text-muted-foreground">{tr("Net revenue")}</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-2xl font-bold tabular-nums">{formatMoney(view.revenueMinor)}</p>
            <p className="text-xs text-muted-foreground">{tr("{n} order(s) · tax excluded", { n: view.ordersCount })}</p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="text-sm font-medium text-muted-foreground">{tr("Food cost")}</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-2xl font-bold tabular-nums">{formatMoney(view.foodCostMinor)}</p>
            <p className="text-xs text-muted-foreground">{formatBps(view.foodCostBps)} {tr("of revenue")}</p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="text-sm font-medium text-muted-foreground">{tr("Kharcha")}</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-2xl font-bold tabular-nums">{formatMoney(view.expensesMinor)}</p>
            <p className="text-xs text-muted-foreground">{tr("{n} entry(s)", { n: view.expensesCount })}</p>
          </CardContent>
        </Card>
        <Card className={profitPositive ? "border-emerald-500/40" : "border-destructive/40"}>
          <CardHeader>
            <CardTitle className="text-sm font-medium text-muted-foreground">{tr("Net profit")}</CardTitle>
          </CardHeader>
          <CardContent>
            <p className={`text-2xl font-bold tabular-nums ${profitPositive ? "text-emerald-600" : "text-destructive"}`}>
              {formatMoney(view.netProfitMinor)}
            </p>
            <p className="text-xs text-muted-foreground">{formatBps(view.netMarginBps)} {tr("margin")}</p>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>{tr("Statement")}</CardTitle>
        </CardHeader>
        <CardContent>
          <table className="w-full text-sm">
            <tbody>
              {lines.map((line) => (
                <tr
                  key={line.label}
                  className={line.kind === "total" || line.kind === "profit" ? "border-t font-semibold" : "border-t"}
                >
                  <td className="py-2 pr-3">
                    {tr(line.label)}
                    {line.hint && <span className="ml-2 text-xs font-normal text-muted-foreground">{line.hint}</span>}
                  </td>
                  <td
                    className={`py-2 text-right tabular-nums ${
                      line.kind === "profit" ? (line.amountMinor >= 0 ? "text-emerald-600" : "text-destructive") : ""
                    }`}
                  >
                    {formatMoney(line.amountMinor)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-3 text-xs text-muted-foreground">
            {tr("Revenue = sales − refunds − tax. Net profit = revenue − food cost − expenses. Wastage ({amount}) is tracked separately.", { amount: formatMoney(view.wastageMinor) })}
          </p>
        </CardContent>
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>{tr("Kharcha — category wise")}</CardTitle>
          </CardHeader>
          <CardContent>
            {view.expensesByCategory.length === 0 ? (
              <p className="text-sm text-muted-foreground">Is period mein koi kharcha nahi.</p>
            ) : (
              <table className="w-full text-sm">
                <thead className="text-left text-muted-foreground">
                  <tr>
                    <th className="py-1 pr-3">Category</th>
                    <th className="py-1 pr-3 text-right">Entries</th>
                    <th className="py-1 text-right">Amount</th>
                  </tr>
                </thead>
                <tbody>
                  {view.expensesByCategory.map((row) => (
                    <tr key={row.category} className="border-t">
                      <td className="py-1.5 pr-3">{tr(categoryLabel(row.category))}</td>
                      <td className="py-1.5 pr-3 text-right tabular-nums">{row.count}</td>
                      <td className="py-1.5 text-right tabular-nums">{formatMoney(row.amountMinor)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>{tr("Tax collected — rate wise")}</CardTitle>
          </CardHeader>
          <CardContent>
            {view.taxRates.length === 0 ? (
              <p className="text-sm text-muted-foreground">Is period mein tax wali koi sale nahi.</p>
            ) : (
              <table className="w-full text-sm">
                <thead className="text-left text-muted-foreground">
                  <tr>
                    <th className="py-1 pr-3">{tr("Rate")}</th>
                    <th className="py-1 pr-3 text-right">{tr("Taxable")}</th>
                    <th className="py-1 text-right">{tr("Tax")}</th>
                  </tr>
                </thead>
                <tbody>
                  {view.taxRates.map((row) => (
                    <tr key={row.rateBps} className="border-t">
                      <td className="py-1.5 pr-3">
                        <Badge variant="outline">{formatBps(row.rateBps)}</Badge>
                      </td>
                      <td className="py-1.5 pr-3 text-right tabular-nums">{formatMoney(row.taxableMinor)}</td>
                      <td className="py-1.5 text-right tabular-nums">{formatMoney(row.taxMinor)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            <p className="mt-3 text-xs text-muted-foreground">{tr("Tax sarkar ka paisa hai — profit mein nahi ginte.")}</p>
          </CardContent>
        </Card>
      </div>

      {view.daily.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>{tr("Roz ka hisaab")}</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="text-left text-muted-foreground">
                  <tr>
                    <th className="py-1 pr-3">{tr("Tareekh")}</th>
                    <th className="py-1 pr-3 text-right">{tr("Orders")}</th>
                    <th className="py-1 pr-3 text-right">{tr("Sales")}</th>
                    <th className="py-1 pr-3 text-right">{tr("Refunds")}</th>
                    <th className="py-1 text-right">{tr("Kharcha")}</th>
                  </tr>
                </thead>
                <tbody>
                  {view.daily.map((day) => (
                    <tr key={day.date} className="border-t">
                      <td className="py-1.5 pr-3 tabular-nums">{day.date}</td>
                      <td className="py-1.5 pr-3 text-right tabular-nums">{day.orders}</td>
                      <td className="py-1.5 pr-3 text-right tabular-nums">{formatMoney(day.salesMinor)}</td>
                      <td className="py-1.5 pr-3 text-right tabular-nums">{formatMoney(day.refundsMinor)}</td>
                      <td className="py-1.5 text-right tabular-nums">{formatMoney(day.expensesMinor)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
      )}

      <form action="/admin/pnl" className="flex flex-wrap items-end gap-2">
        <div>
          <Label htmlFor="from" className="text-xs">
            {tr("Se")}
          </Label>
          <Input id="from" name="from" type="date" defaultValue={range.from} className="mt-1 h-10" />
        </div>
        <div>
          <Label htmlFor="to" className="text-xs">
            {tr("Tak")}
          </Label>
          <Input id="to" name="to" type="date" defaultValue={range.to} className="mt-1 h-10" />
        </div>
        <Button type="submit" variant="outline" className="h-10">
          {tr("Report banayein")}
        </Button>
      </form>
    </div>
  );
}
