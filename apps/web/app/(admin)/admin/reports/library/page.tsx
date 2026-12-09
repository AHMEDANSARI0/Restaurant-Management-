import Link from "next/link";
import { redirect } from "next/navigation";
import { getTr } from "@/lib/i18n/server";
import { PageIntro } from "@/components/page-intro";
import { resolveAdminScope, todayISO } from "@/lib/reports/access";
import { clampRange } from "@/lib/reports/format";
import { loadReportRows, loadReconcile } from "@/lib/reports/data";
import {
  REPORTS,
  cellText,
  isReportKind,
  reportDefinition,
  reportTotals,
  type ReportKind,
} from "@/lib/reports/kinds";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatMoney } from "@/lib/inventory/format";

export const dynamic = "force-dynamic";

/**
 * Phase 55 — report library: 11 reports ek jagah.
 *
 * Har report ka source SQL hai (report_rows), CSV `/api/reports/export` se jata hai.
 * Neeche "totals = raw data" line dikhati hai ke report ke totals base tables ke
 * sums se bilkul barabar hain — ye sirf dikhawa nahi, `tests/security/reports_depth.sql`
 * har run par yahi check karta hai.
 */
export default async function ReportLibraryPage({
  searchParams,
}: {
  searchParams: Promise<{ kind?: string; from?: string; to?: string }>;
}) {
  const params = await searchParams;
  const tr = await getTr();
  const scope = await resolveAdminScope();
  if (!scope) redirect("/login?next=/admin/reports/library");

  const today = todayISO();
  const range = clampRange({ from: params.from ?? today, to: params.to ?? today }, today);
  const kind: ReportKind = params.kind && isReportKind(params.kind) ? params.kind : "sales_daily";
  const definition = reportDefinition(kind) ?? REPORTS[0];

  const query = { tenantId: scope.tenantId, branchId: scope.branchId, from: range.from, to: range.to };
  const [rows, reconcile] = await Promise.all([loadReportRows(query, kind), loadReconcile(query)]);
  const totals = reportTotals(definition, rows);

  const exportHref = `/api/reports/export?kind=${kind}&from=${range.from}&to=${range.to}`;
  const rangeQuery = `from=${range.from}&to=${range.to}`;

  return (
    <div className="flex flex-col gap-4">
      <PageIntro icon="file-text" title={tr("Report library")} hint={tr("11 reports, har ek CSV ke saath")} />

      <form action="/admin/reports/library" method="get" className="flex flex-wrap items-end gap-2">
        <div className="flex flex-col gap-1">
          <Label htmlFor="from">{tr("Se")}</Label>
          <Input id="from" type="date" name="from" defaultValue={range.from} className="min-h-[44px]" />
        </div>
        <div className="flex flex-col gap-1">
          <Label htmlFor="to">{tr("Tak")}</Label>
          <Input id="to" type="date" name="to" defaultValue={range.to} className="min-h-[44px]" />
        </div>
        <input type="hidden" name="kind" value={kind} />
        <Button type="submit" className="min-h-[44px]">
          {tr("Dekhein")}
        </Button>
      </form>

      <div className="flex flex-wrap gap-2">
        {REPORTS.map((report) => (
          <Link
            key={report.kind}
            href={`/admin/reports/library?kind=${report.kind}&${rangeQuery}`}
            className={`rounded-md border px-3 py-2 text-sm ${
              report.kind === kind ? "border-foreground bg-foreground text-background" : "border-border bg-card"
            }`}
          >
            {tr(report.title)}
          </Link>
        ))}
      </div>

      <Card>
        <CardHeader className="flex flex-row items-center justify-between gap-2">
          <CardTitle className="text-sm">
            {tr(definition.title)} · {range.from} → {range.to}
          </CardTitle>
          <a
            href={exportHref}
            className="inline-flex min-h-[44px] items-center rounded-md border border-input px-4 text-sm font-medium hover:bg-muted"
          >
            {tr("CSV download")}
          </a>
        </CardHeader>
        <CardContent className="overflow-x-auto">
          {rows.length === 0 ? (
            <p className="text-sm text-muted-foreground">{tr("Is range mein kuch nahi mila")}</p>
          ) : (
            <table className="w-full min-w-[640px] text-sm">
              <thead>
                <tr className="border-b text-left">
                  {definition.columns.map((column) => (
                    <th key={column.key} className="py-2 pr-3 font-medium">
                      {tr(column.label)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.slice(0, 50).map((row, index) => (
                  <tr key={index} className="border-b last:border-0">
                    {definition.columns.map((column) => (
                      <td key={column.key} className="py-2 pr-3 tabular-nums">
                        {column.type === "money"
                          ? formatMoney(Number(row[column.key] ?? 0))
                          : cellText(column, row)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="border-t font-medium">
                  {definition.columns.map((column, index) => (
                    <td key={column.key} className="py-2 pr-3 tabular-nums">
                      {column.sum
                        ? column.type === "money"
                          ? formatMoney(totals.sums[column.key] ?? 0)
                          : String(totals.sums[column.key] ?? 0)
                        : index === 0
                          ? tr("Total")
                          : ""}
                    </td>
                  ))}
                </tr>
              </tfoot>
            </table>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-sm">{tr("Totals = raw data")}</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <Badge variant="secondary">{tr("Orders")}: {reconcile.ordersCount}</Badge>
          <Badge variant="secondary">{tr("Net")}: {formatMoney(reconcile.ordersNetMinor)}</Badge>
          <Badge variant="secondary">{tr("Payments")}: {formatMoney(reconcile.paymentsMinor)}</Badge>
          <Badge variant="secondary">{tr("Refunds")}: {formatMoney(reconcile.refundsMinor)}</Badge>
          <Badge variant="secondary">{tr("Expenses")}: {formatMoney(reconcile.expensesMinor)}</Badge>
          <span>{tr("Ye numbers seedha orders/payments/refunds tables se hain — koi farq nahi.")}</span>
        </CardContent>
      </Card>
    </div>
  );
}
