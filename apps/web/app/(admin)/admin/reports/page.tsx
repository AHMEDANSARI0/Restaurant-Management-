import { getTr } from "@/lib/i18n/server";
import { PageIntro } from "@/components/page-intro";
import { headers } from "next/headers";
import { CURRENCIES, formatMoney } from "@restaurant/money";
import { createAdminClient } from "@/lib/supabase/admin";
import { resolveAdminScope, todayISO } from "@/lib/reports/access";
import { clampRange, sharePercent, hourlyBuckets, formatQuantity } from "@/lib/reports/format";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export const dynamic = "force-dynamic";

type Report = {
  from: string;
  to: string;
  order_count: number;
  gross_minor: number;
  discount_minor: number;
  service_charge_minor: number;
  tax_minor: number;
  tip_minor: number;
  net_minor: number;
  collected_minor: number;
  refund_minor: number;
  net_collected_minor: number;
  daily: {
    business_date: string;
    order_count: number;
    gross_minor: number;
    discount_minor: number;
    tax_minor: number;
    net_minor: number;
    collected_minor: number;
    refund_minor: number;
  }[];
  payment_mix: { method_code: string; method_name: string; amount_minor: number; count: number }[];
  top_items: { name: string; quantity_milli: number; gross_minor: number }[];
  hourly: { hour: number; order_count: number; net_minor: number }[];
};

export default async function ReportsPage({
  searchParams,
}: {
  searchParams: Promise<{ from?: string; to?: string }>;
}) {
  const params = await searchParams;
  const tr = await getTr();
  const today = todayISO();
  const range = clampRange({ from: params.from ?? today, to: params.to ?? today }, today);

  const scope = await resolveAdminScope();
  if (!scope) {
    return (
      <div className="flex flex-col gap-4">
        <PageIntro icon="bar-chart" title={tr("Reports")} hint={tr("Sale, orders aur din ka hisaab")} />
        <p className="text-sm text-muted-foreground">
          Open this page on a tenant subdomain (e.g. demo.localhost:3000).
        </p>
      </div>
    );
  }

  const admin = createAdminClient();
  const { data, error } = await admin.rpc("sales_report", {
    p_tenant: scope.tenantId,
    p_branch: scope.branchId,
    p_from: range.from,
    p_to: range.to,
  });

  const report = (data ?? null) as Report | null;
  const currency = CURRENCIES.PKR;
  const money = (minor: number) =>
    formatMoney(minor, { currency, displayDecimals: 0, locale: "en-PK" });

  const hours = hourlyBuckets(report?.hourly ?? []);
  const peak = Math.max(1, ...hours.map((row) => row.order_count));

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <PageIntro icon="bar-chart" title={tr("Reports")} hint={tr("Sale, orders aur din ka hisaab")} />
        <div className="flex flex-wrap items-end gap-2">
          <form method="get" className="flex flex-wrap items-end gap-2">
            <div className="flex flex-col gap-1">
              <Label htmlFor="from">From</Label>
              <Input id="from" name="from" type="date" defaultValue={range.from} className="w-40" />
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor="to">To</Label>
              <Input id="to" name="to" type="date" defaultValue={range.to} className="w-40" />
            </div>
            <Button type="submit" variant="outline" className="min-h-[44px]">
              Apply
            </Button>
          </form>
          <a
            href={`/api/admin/reports/export?from=${range.from}&to=${range.to}`}
            className="inline-flex min-h-[44px] items-center rounded-md border px-3 text-sm"
          >
            Download CSV
          </a>
        </div>
      </div>

      {error && (
        <p role="alert" className="rounded-md bg-destructive/10 p-3 text-sm text-destructive">
          {tr("Report load nahi ho saki. Thodi der baad try karein.")}
        </p>
      )}

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {[
          { label: "Orders", value: String(report?.order_count ?? 0) },
          { label: "Net sales", value: money(report?.net_minor ?? 0) },
          { label: "Collected", value: money(report?.collected_minor ?? 0) },
          { label: "Refunds", value: money(report?.refund_minor ?? 0) },
        ].map((stat) => (
          <Card key={stat.label}>
            <CardHeader>
              <CardTitle className="text-sm text-muted-foreground">{stat.label}</CardTitle>
            </CardHeader>
            <CardContent>
              <p className="font-heading text-2xl font-semibold tabular-nums">{stat.value}</p>
            </CardContent>
          </Card>
        ))}
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Daily sales</CardTitle>
          </CardHeader>
          <CardContent>
            {!report || report.daily.length === 0 ? (
              <p className="text-sm text-muted-foreground">{tr("Is range mein koi order nahi.")}</p>
            ) : (
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b text-left text-muted-foreground">
                    <th className="py-1">Date</th>
                    <th className="py-1 text-right">{tr("Orders")}</th>
                    <th className="py-1 text-right">Net</th>
                    <th className="py-1 text-right">Collected</th>
                    <th className="py-1 text-right">{tr("Refunds")}</th>
                  </tr>
                </thead>
                <tbody>
                  {report.daily.map((day) => (
                    <tr key={day.business_date} className="border-b last:border-0">
                      <td className="py-1">{day.business_date}</td>
                      <td className="py-1 text-right tabular-nums">{day.order_count}</td>
                      <td className="py-1 text-right tabular-nums">{money(day.net_minor)}</td>
                      <td className="py-1 text-right tabular-nums">{money(day.collected_minor)}</td>
                      <td className="py-1 text-right tabular-nums">{money(day.refund_minor)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Payment mix</CardTitle>
          </CardHeader>
          <CardContent>
            {!report || report.payment_mix.length === 0 ? (
              <p className="text-sm text-muted-foreground">{tr("Koi payment nahi mili.")}</p>
            ) : (
              <ul className="flex flex-col gap-2 text-sm">
                {report.payment_mix.map((row) => {
                  const share = sharePercent(row.amount_minor, report.collected_minor);
                  return (
                    <li key={row.method_code}>
                      <div className="flex justify-between">
                        <span>
                          {row.method_name} <span className="text-muted-foreground">×{row.count}</span>
                        </span>
                        <span className="tabular-nums">
                          {money(row.amount_minor)} · {share}%
                        </span>
                      </div>
                      <div className="mt-1 h-2 w-full rounded bg-secondary">
                        <div className="h-2 rounded bg-primary" style={{ width: `${share}%` }} />
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Top items</CardTitle>
          </CardHeader>
          <CardContent>
            {!report || report.top_items.length === 0 ? (
              <p className="text-sm text-muted-foreground">{tr("Data nahi hai.")}</p>
            ) : (
              <ol className="flex flex-col gap-1 text-sm">
                {report.top_items.map((item, index) => (
                  <li key={item.name} className="flex justify-between border-b py-1 last:border-0">
                    <span>
                      {index + 1}. {item.name}{" "}
                      <span className="text-muted-foreground">×{formatQuantity(item.quantity_milli)}</span>
                    </span>
                    <span className="tabular-nums">{money(item.gross_minor)}</span>
                  </li>
                ))}
              </ol>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Busy hours</CardTitle>
          </CardHeader>
          <CardContent>
            {hours.length === 0 ? (
              <p className="text-sm text-muted-foreground">{tr("Data nahi hai.")}</p>
            ) : (
              <ul className="flex flex-col gap-1 text-sm">
                {hours.map((row) => (
                  <li key={row.hour} className="flex items-center gap-2">
                    <span className="w-12 shrink-0 tabular-nums text-muted-foreground">{row.label}</span>
                    <span className="h-3 flex-1 rounded bg-secondary">
                      <span
                        className="block h-3 rounded bg-primary"
                        style={{ width: `${Math.max(4, (row.order_count / peak) * 100)}%` }}
                      />
                    </span>
                    <span className="w-16 shrink-0 text-right tabular-nums">{row.order_count}</span>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>

      {report && (
        <p className="text-xs text-muted-foreground">
          {scope.branchName} · {range.from} → {range.to} · net collected{" "}
          <strong>{money(report.net_collected_minor)}</strong> ({money(report.collected_minor)} collected −{" "}
          {money(report.refund_minor)} refunds)
        </p>
      )}
    </div>
  );
}
