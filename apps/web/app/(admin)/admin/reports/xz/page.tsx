import { redirect } from "next/navigation";
import { getTr } from "@/lib/i18n/server";
import { PageIntro } from "@/components/page-intro";
import { resolveAdminScope, todayISO } from "@/lib/reports/access";
import { isValidDate } from "@/lib/reports/format";
import { loadXz } from "@/lib/reports/data";
import { drawerVerdict } from "@/lib/reports/xz";
import { formatMoney } from "@/lib/inventory/format";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export const dynamic = "force-dynamic";

/**
 * Phase 55 — X / Z report.
 *
 * X: din chal raha hai — "abhi tak" ka hisaab, din band nahi hota.
 * Z: din band hone ke baad — counted vs expected aur variance.
 *
 * Dono ek hi SQL function (`report_xz`) se aate hain, is liye X aur Z ke numbers
 * kabhi aapas mein alag nahi ho sakte.
 */
export default async function XzReportPage({
  searchParams,
}: {
  searchParams: Promise<{ date?: string; kind?: string }>;
}) {
  const params = await searchParams;
  const tr = await getTr();
  const scope = await resolveAdminScope();
  if (!scope) redirect("/login?next=/admin/reports/xz");

  const today = todayISO();
  const date = params.date && isValidDate(params.date) ? params.date : today;
  const kind = params.kind === "z" ? "z" : "x";

  const report = await loadXz({
    tenantId: scope.tenantId,
    branchId: scope.branchId,
    date,
    kind,
  });

  const verdict = drawerVerdict(report.varianceMinor);
  const csvHref = `/api/reports/xz?date=${date}&kind=${kind}&format=csv`;

  return (
    <div className="flex flex-col gap-4">
      <PageIntro icon="printer" title={tr("X / Z report")} hint={tr("Din ke beech ka X, band hone par Z")} />

      <form action="/admin/reports/xz" method="get" className="flex flex-wrap items-end gap-2">
        <div className="flex flex-col gap-1">
          <Label htmlFor="date">{tr("Date")}</Label>
          <Input id="date" type="date" name="date" defaultValue={date} className="min-h-[44px]" />
        </div>
        <div className="flex flex-col gap-1">
          <Label htmlFor="kind">{tr("Report")}</Label>
          <select
            id="kind"
            name="kind"
            defaultValue={kind}
            className="min-h-[44px] rounded-md border border-input bg-card px-3 text-sm"
          >
            <option value="x">{tr("X — abhi tak")}</option>
            <option value="z">{tr("Z — din band")}</option>
          </select>
        </div>
        <Button type="submit" className="min-h-[44px]">
          {tr("Dekhein")}
        </Button>
        <a
          href={csvHref}
          className="inline-flex min-h-[44px] items-center rounded-md border border-input px-4 text-sm font-medium hover:bg-muted"
        >
          {tr("CSV download")}
        </a>
      </form>

      <div className="flex flex-wrap items-center gap-2 text-sm">
        <Badge variant="secondary">{scope.branchName}</Badge>
        <span>{report.businessDate}</span>
        <Badge variant={report.kind === "z" ? "default" : "outline"}>{report.kind.toUpperCase()}</Badge>
        <Badge variant={report.closed ? "default" : "outline"}>
          {report.closed ? tr("Din band ho chuka") : tr("Din khula hai")}
        </Badge>
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
        {[
          { label: tr("Net sales"), value: formatMoney(report.netMinor) },
          { label: tr("Orders"), value: String(report.orders) },
          { label: tr("Average ticket"), value: formatMoney(report.avgTicketMinor) },
          { label: tr("Cash sales"), value: formatMoney(report.cashSalesMinor) },
          { label: tr("Cash refunds"), value: formatMoney(report.cashRefundsMinor) },
          { label: tr("Drawer expected"), value: formatMoney(report.drawerExpectedMinor) },
          { label: tr("Cash counted"), value: formatMoney(report.cashCountedMinor) },
          {
            label: tr("Variance"),
            value: `${formatMoney(report.varianceMinor)} · ${
              verdict === "balanced" ? tr("barabar") : verdict === "short" ? tr("kam") : tr("zyada")
            }`,
          },
        ].map((tile) => (
          <Card key={tile.label}>
            <CardContent className="pt-4">
              <p className="text-xs text-muted-foreground">{tile.label}</p>
              <p className="mt-1 text-lg font-semibold tabular-nums">{tile.value}</p>
            </CardContent>
          </Card>
        ))}
      </div>

      <div className="grid gap-3 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="text-sm">{tr("Payment mix")}</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-2 text-sm">
            {report.payments.length === 0 ? (
              <p className="text-muted-foreground">{tr("No payments yet")}</p>
            ) : (
              report.payments.map((row) => (
                <div key={row.methodCode} className="flex items-center justify-between">
                  <span className="capitalize">{row.methodCode}</span>
                  <span className="tabular-nums">
                    {formatMoney(row.amountMinor)} <span className="text-muted-foreground">× {row.count}</span>
                  </span>
                </div>
              ))
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-sm">{tr("Din ka khulasa")}</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-2 text-sm">
            <div className="flex items-center justify-between">
              <span>{tr("Gross")}</span>
              <span className="tabular-nums">{formatMoney(report.grossMinor)}</span>
            </div>
            <div className="flex items-center justify-between">
              <span>{tr("Discount")}</span>
              <span className="tabular-nums">{formatMoney(report.discountMinor)}</span>
            </div>
            <div className="flex items-center justify-between">
              <span>{tr("Service")}</span>
              <span className="tabular-nums">{formatMoney(report.serviceChargeMinor)}</span>
            </div>
            <div className="flex items-center justify-between">
              <span>{tr("Tax")}</span>
              <span className="tabular-nums">{formatMoney(report.taxMinor)}</span>
            </div>
            <div className="flex items-center justify-between">
              <span>{tr("Tips")}</span>
              <span className="tabular-nums">{formatMoney(report.tipMinor)}</span>
            </div>
            <div className="flex items-center justify-between">
              <span>{tr("Voids")}</span>
              <span className="tabular-nums">{report.voidsCount}</span>
            </div>
            <div className="flex items-center justify-between">
              <span>{tr("Refunds")}</span>
              <span className="tabular-nums">{formatMoney(report.refundMinor)}</span>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
