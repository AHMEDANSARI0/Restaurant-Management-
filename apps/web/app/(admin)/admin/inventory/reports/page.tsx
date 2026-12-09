import { redirect } from "next/navigation";
import { getTr } from "@/lib/i18n/server";
import { PageIntro } from "@/components/page-intro";
import { resolveAdminScope } from "@/lib/reports/access";
import { loadCosting, loadRecentMovements, loadSuspicious, loadVariance } from "@/lib/inventory/data";
import {
  foodCostTone,
  formatMoney,
  formatPercentFromBps,
  formatQuantity,
  formatSignedMoney,
  movementKindLabel,
} from "@/lib/inventory/format";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { STOCK_REPORTS } from "@/lib/inventory/stock-reports";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Button, buttonVariants } from "@/components/ui/button";

export const dynamic = "force-dynamic";

function isoDaysAgo(days: number): string {
  const date = new Date(Date.now() - days * 86_400_000);
  return date.toISOString().slice(0, 10);
}

export default async function InventoryReportsPage({
  searchParams,
}: {
  searchParams: Promise<{ from?: string; to?: string }>;
}) {
  const params = await searchParams;
  const tr = await getTr();
  const scope = await resolveAdminScope();
  if (!scope) redirect("/login?next=/admin/inventory/reports");

  const from = /^\d{4}-\d{2}-\d{2}$/.test(params.from ?? "") ? params.from! : isoDaysAgo(7);
  const to = /^\d{4}-\d{2}-\d{2}$/.test(params.to ?? "") ? params.to! : isoDaysAgo(0);

  const [costing, variance, suspicious, movements] = await Promise.all([
    loadCosting(scope.tenantId),
    loadVariance(scope.branchId, from, to),
    loadSuspicious(scope.tenantId, from, to),
    loadRecentMovements(scope.branchId, 25),
  ]);

  const withRecipe = costing.filter((row) => row.hasRecipe);
  const averageFoodCost =
    withRecipe.length > 0
      ? Math.round(withRecipe.reduce((sum, row) => sum + row.foodCostBps, 0) / withRecipe.length)
      : 0;
  const varianceValue = variance.reduce((sum, row) => sum + Math.abs(row.varianceValueMinor), 0);

  return (
    <div className="flex flex-col gap-4">
      <div>
        <PageIntro icon="clipboard" title={tr("Stock reports")} hint={tr("Khapat, wastage aur stock ki value")} />
        <p className="text-sm text-muted-foreground">{scope.branchName}</p>
      </div>

      {/* Phase 60 — CSV: har report ka download (Excel mein khul jata hai). */}
      <Card>
        <CardHeader>
          <CardTitle>{tr("CSV download")}</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-wrap gap-2">
          {STOCK_REPORTS.map((report) => (
            <a
              key={report.kind}
              href={`/api/admin/inventory/export?kind=${report.kind}&from=${from}&to=${to}`}
              className={buttonVariants({ variant: "outline", size: "sm" })}
            >
              {tr(report.title)} · CSV
            </a>
          ))}
        </CardContent>
      </Card>

      <form method="get" className="flex flex-wrap items-end gap-2">
        <div>
          <label className="text-xs text-muted-foreground" htmlFor="from">
            From
          </label>
          <Input id="from" name="from" type="date" defaultValue={from} className="mt-1 w-40" />
        </div>
        <div>
          <label className="text-xs text-muted-foreground" htmlFor="to">
            To
          </label>
          <Input id="to" name="to" type="date" defaultValue={to} className="mt-1 w-40" />
        </div>
        <Button type="submit" variant="outline" size="sm">
          Apply
        </Button>
      </form>

      <div className="grid gap-3 sm:grid-cols-3">
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">Average food cost</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-2xl font-semibold tabular-nums">{formatPercentFromBps(averageFoodCost)}</p>
            <p className="text-xs text-muted-foreground">{withRecipe.length} items with recipe</p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">Stock variance value</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-2xl font-semibold tabular-nums">{formatMoney(varianceValue)}</p>
            <p className="text-xs text-muted-foreground">{from} → {to}</p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">Flagged staff activity</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-2xl font-semibold tabular-nums">{suspicious.filter((row) => row.flagged).length}</p>
            <p className="text-xs text-muted-foreground">voids / adjustments</p>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Food cost per item</CardTitle>
        </CardHeader>
        <CardContent className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-muted-foreground">
              <tr>
                <th className="py-2">Item</th>
                <th className="py-2 text-right">Price</th>
                <th className="py-2 text-right">Cost</th>
                <th className="py-2 text-right">Margin</th>
                <th className="py-2 text-right">{tr("Food cost")}</th>
              </tr>
            </thead>
            <tbody>
              {costing.map((row) => {
                const tone = foodCostTone(row.foodCostBps);
                return (
                  <tr key={row.menuItemId} className="border-t">
                    <td className="py-2">
                      {row.itemName}
                      <span className="block text-xs text-muted-foreground">{row.categoryName}</span>
                    </td>
                    <td className="py-2 text-right tabular-nums">{formatMoney(row.priceMinor)}</td>
                    <td className="py-2 text-right tabular-nums">{row.hasRecipe ? formatMoney(row.costMinor) : "—"}</td>
                    <td className="py-2 text-right tabular-nums">{row.hasRecipe ? formatMoney(row.marginMinor) : "—"}</td>
                    <td className="py-2 text-right">
                      {row.hasRecipe ? (
                        <Badge variant={tone === "good" ? "outline" : tone === "watch" ? "secondary" : "destructive"}>
                          {formatPercentFromBps(row.foodCostBps)}
                        </Badge>
                      ) : (
                        <span className="text-xs text-muted-foreground">{tr("recipe nahi")}</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </CardContent>
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Stock variance</CardTitle>
          </CardHeader>
          <CardContent className="overflow-x-auto">
            {variance.length === 0 ? (
              <p className="text-sm text-muted-foreground">{tr("Is period mein koi movement nahi.")}</p>
            ) : (
              <table className="w-full text-sm">
                <thead className="text-left text-muted-foreground">
                  <tr>
                    <th className="py-2">Ingredient</th>
                    <th className="py-2 text-right">Khaya</th>
                    <th className="py-2 text-right">Wastage</th>
                    <th className="py-2 text-right">Count farq</th>
                  </tr>
                </thead>
                <tbody>
                  {variance.map((row) => (
                    <tr key={row.ingredientId} className="border-t">
                      <td className="py-2">{row.ingredientName}</td>
                      <td className="py-2 text-right tabular-nums">{formatQuantity(row.consumedMilli, row.unit)}</td>
                      <td className="py-2 text-right tabular-nums">{formatQuantity(row.wastageMilli, row.unit)}</td>
                      <td
                        className={`py-2 text-right tabular-nums ${
                          row.countAdjustmentMilli < 0 ? "text-destructive" : ""
                        }`}
                      >
                        {formatQuantity(row.countAdjustmentMilli, row.unit)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Suspicious activity</CardTitle>
          </CardHeader>
          <CardContent>
            {suspicious.length === 0 ? (
              <p className="text-sm text-muted-foreground">{tr("Kuch nahi mila — sab saaf hai.")}</p>
            ) : (
              <ul className="flex flex-col gap-2 text-sm">
                {suspicious.map((row, index) => (
                  <li key={`${row.actorProfileId ?? "system"}-${index}`} className="flex items-center justify-between border-b pb-1 last:border-0">
                    <span>
                      {row.actorName}
                      <span className="block text-xs text-muted-foreground">
                        {row.voidedOrders} void · {row.stockAdjustments} stock adjustments
                      </span>
                    </span>
                    <span className="flex items-center gap-2 tabular-nums">
                      <span className="text-muted-foreground">
                        {formatMoney(row.voidedValueMinor)} / {formatMoney(row.stockAdjustmentValueMinor)}
                      </span>
                      {row.flagged && <Badge variant="destructive">check</Badge>}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Recent stock movements</CardTitle>
        </CardHeader>
        <CardContent className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-muted-foreground">
              <tr>
                <th className="py-2">Ingredient</th>
                <th className="py-2">Type</th>
                <th className="py-2">Note</th>
                <th className="py-2 text-right">Value</th>
                <th className="py-2 text-right">Time</th>
              </tr>
            </thead>
            <tbody>
              {movements.map((row) => (
                <tr key={row.id} className="border-t">
                  <td className="py-2">{row.ingredientName}</td>
                  <td className="py-2">{movementKindLabel(row.kind)}</td>
                  <td className="py-2 text-muted-foreground">{row.note ?? "—"}</td>
                  <td className="py-2 text-right tabular-nums">{formatSignedMoney(row.valueMinor)}</td>
                  <td className="py-2 text-right text-xs text-muted-foreground">
                    {new Date(row.createdAt).toLocaleString("en-PK", { dateStyle: "short", timeStyle: "short" })}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </CardContent>
      </Card>
    </div>
  );
}
