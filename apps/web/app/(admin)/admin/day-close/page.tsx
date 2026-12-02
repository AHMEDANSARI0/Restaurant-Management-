import { headers } from "next/headers";
import { CURRENCIES, formatMoney } from "@restaurant/money";
import { createAdminClient } from "@/lib/supabase/admin";
import { getTr } from "@/lib/i18n/server";
import { PageIntro } from "@/components/page-intro";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { varianceLabel } from "@/lib/payments/tender";
import { closeBusinessDayAction } from "./actions";

export const dynamic = "force-dynamic";

type Report = {
  business_date: string;
  branch_id: string;
  order_count: number;
  void_count: number;
  open_count: number;
  gross_sales_minor: number;
  discount_minor: number;
  service_charge_minor: number;
  tax_minor: number;
  tip_minor: number;
  rounding_minor: number;
  net_sales_minor: number;
  collected_minor: number;
  unpaid_minor: number;
  refund_minor: number;
  net_collected_minor: number;
  payments: { method_code: string; method_name: string; amount_minor: number; count: number }[];
  refunds: { method_code: string; method_name: string; amount_minor: number; count: number }[];
  tax_breakdown: { name: string; rate_bps: number; tax_minor: number }[];
};

const ERROR_TEXT: Record<string, string> = {
  "no-tenant": "Open this page on a tenant subdomain (e.g. demo.localhost:3000).",
  "invalid-input": "Check the date and the amounts.",
  "invalid-amount": "Cash amounts must be plain numbers, e.g. 12500.00.",
  "already-closed": "This business day is already closed.",
  "close-failed": "The day could not be closed. Try again.",
};

function todayInPakistan(): string {
  const now = new Date();
  const shifted = new Date(now.getTime() + 5 * 60 * 60 * 1000);
  return shifted.toISOString().slice(0, 10);
}

export default async function DayClosePage({
  searchParams,
}: {
  searchParams: Promise<{ date?: string; error?: string; closed?: string }>;
}) {
  const tr = await getTr();
  const params = await searchParams;
  const slug = (await headers()).get("x-tenant-slug");
  const admin = createAdminClient();

  const currency = CURRENCIES.PKR;
  const money = (minor: number) =>
    formatMoney(minor, { currency, displayDecimals: 0, locale: "en-PK" });

  const date = /^\d{4}-\d{2}-\d{2}$/.test(params.date ?? "") ? (params.date as string) : todayInPakistan();

  if (!slug) {
    return (
      <div className="flex flex-col gap-4">
        <PageIntro icon="moon" title={tr("Din band karein")} hint={tr("Cash gin kar din ka hisaab band")} />
        <p className="text-sm text-muted-foreground">{ERROR_TEXT["no-tenant"]}</p>
      </div>
    );
  }

  const { data: tenant } = await admin.from("tenants").select("id, name").eq("slug", slug).maybeSingle();

  if (!tenant) {
    return (
      <div className="flex flex-col gap-4">
        <PageIntro icon="moon" title={tr("Din band karein")} hint={tr("Cash gin kar din ka hisaab band")} />
        <p className="text-sm text-muted-foreground">Tenant not found for {slug}.</p>
      </div>
    );
  }

  const { data: branch } = await admin
    .from("branches")
    .select("id, name")
    .eq("tenant_id", tenant.id)
    .eq("is_active", true)
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle();

  if (!branch) {
    return (
      <div className="flex flex-col gap-4">
        <PageIntro icon="moon" title={tr("Din band karein")} hint={tr("Cash gin kar din ka hisaab band")} />
        <p className="text-sm text-muted-foreground">No active branch for this tenant.</p>
      </div>
    );
  }

  const { data: reportData } = await admin.rpc("day_close_report", {
    p_tenant: tenant.id,
    p_branch: branch.id,
    p_date: date,
  });

  const report = reportData as Report | null;

  const { data: existing } = await admin
    .from("day_closes")
    .select("id, closed_at, net_sales_minor, cash_expected_minor, cash_counted_minor, variance_minor")
    .eq("tenant_id", tenant.id)
    .eq("branch_id", branch.id)
    .eq("business_date", date)
    .maybeSingle();

  const { data: recent } = await admin
    .from("day_closes")
    .select("id, business_date, net_sales_minor, variance_minor")
    .eq("tenant_id", tenant.id)
    .eq("branch_id", branch.id)
    .order("business_date", { ascending: false })
    .limit(7);

  const stats: { label: string; value: number }[] = report
    ? [
        { label: "Gross sales", value: report.gross_sales_minor },
        { label: "Discounts", value: report.discount_minor },
        { label: "Service charge", value: report.service_charge_minor },
        { label: "Tax", value: report.tax_minor },
        { label: "Tips", value: report.tip_minor },
        { label: "Rounding", value: report.rounding_minor },
        { label: "Net sales", value: report.net_sales_minor },
        { label: "Collected", value: report.collected_minor },
        { label: "Refunds", value: report.refund_minor },
        { label: "Net collected", value: report.net_collected_minor },
        { label: "Still unpaid", value: report.unpaid_minor },
      ]
    : [];

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <PageIntro icon="moon" title={tr("Din band karein")} hint={tr("Cash gin kar din ka hisaab band")} />
        <form className="flex items-end gap-2" method="get">
          <div className="flex flex-col gap-1">
            <Label htmlFor="date">Business date</Label>
            <Input id="date" name="date" type="date" defaultValue={date} className="w-40" />
          </div>
          <Button type="submit" variant="outline" className="min-h-[44px]">
            Load
          </Button>
        </form>
      </div>

      {params.error && (
        <p role="alert" className="rounded-md bg-destructive/10 p-3 text-sm text-destructive">
          {ERROR_TEXT[params.error] ?? "Something went wrong."}
        </p>
      )}

      {params.closed === "1" && (
        <p role="status" className="rounded-md bg-secondary p-3 text-sm">
          Business day {date} is closed. No new orders will be accepted for this date.
        </p>
      )}

      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>
              {branch.name} · {date}
            </CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            {!report || report.order_count === 0 ? (
              <p className="text-sm text-muted-foreground">
                No orders on this date yet. Sales will appear here as soon as the POS records them.
              </p>
            ) : (
              <>
                <div className="flex flex-wrap gap-2 text-sm">
                  <Badge variant="outline">{report.order_count} orders</Badge>
                  {report.void_count > 0 && <Badge variant="destructive">{report.void_count} voided</Badge>}
                  {report.open_count > 0 && <Badge variant="secondary">{report.open_count} unpaid</Badge>}
                </div>

                <dl className="grid gap-1 text-sm sm:grid-cols-2">
                  {stats.map((row) => (
                    <div key={row.label} className="flex justify-between border-b py-1">
                      <dt className="text-muted-foreground">{row.label}</dt>
                      <dd className="tabular-nums">{money(row.value)}</dd>
                    </div>
                  ))}
                </dl>

                <div>
                  <h3 className="mb-1 text-sm font-medium">Payments</h3>
                  {report.payments.length === 0 ? (
                    <p className="text-sm text-muted-foreground">Nothing collected yet.</p>
                  ) : (
                    <ul className="flex flex-col gap-1 text-sm">
                      {report.payments.map((row) => (
                        <li key={row.method_code} className="flex justify-between border-b py-1">
                          <span>
                            {row.method_name} <span className="text-muted-foreground">×{row.count}</span>
                          </span>
                          <span className="tabular-nums">{money(row.amount_minor)}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                {report.refunds.length > 0 && (
                  <div>
                    <h3 className="mb-1 text-sm font-medium">Refunds</h3>
                    <ul className="flex flex-col gap-1 text-sm">
                      {report.refunds.map((row) => (
                        <li key={row.method_code} className="flex justify-between border-b py-1">
                          <span>
                            {row.method_name} <span className="text-muted-foreground">×{row.count}</span>
                          </span>
                          <span className="tabular-nums">- {money(row.amount_minor)}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {report.tax_breakdown.length > 0 && (
                  <div>
                    <h3 className="mb-1 text-sm font-medium">Tax breakdown</h3>
                    <ul className="flex flex-col gap-1 text-sm">
                      {report.tax_breakdown.map((row) => (
                        <li key={row.name} className="flex justify-between border-b py-1">
                          <span>
                            {row.name} <span className="text-muted-foreground">{(row.rate_bps / 100).toFixed(2)}%</span>
                          </span>
                          <span className="tabular-nums">{money(row.tax_minor)}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </>
            )}
          </CardContent>
        </Card>

        <div className="flex flex-col gap-4">
          <Card>
            <CardHeader>
              <CardTitle>Cash reconciliation</CardTitle>
            </CardHeader>
            <CardContent>
              {existing ? (
                <dl className="flex flex-col gap-1 text-sm">
                  <div className="flex justify-between">
                    <dt className="text-muted-foreground">Closed at</dt>
                    <dd>{new Date(existing.closed_at as string).toLocaleString("en-PK")}</dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="text-muted-foreground">Expected cash</dt>
                    <dd className="tabular-nums">{money(Number(existing.cash_expected_minor))}</dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="text-muted-foreground">Counted cash</dt>
                    <dd className="tabular-nums">{money(Number(existing.cash_counted_minor))}</dd>
                  </div>
                  <div className="flex justify-between font-medium">
                    <dt>Variance</dt>
                    <dd>{varianceLabel(Number(existing.variance_minor))}</dd>
                  </div>
                  <Badge className="mt-2 w-fit" variant="secondary">
                    Day closed
                  </Badge>
                </dl>
              ) : (
                <form action={closeBusinessDayAction} className="flex flex-col gap-3">
                  <input type="hidden" name="businessDate" value={date} />
                  <div className="flex flex-col gap-1">
                    <Label htmlFor="cashExpected">Expected cash</Label>
                    <Input
                      id="cashExpected"
                      name="cashExpected"
                      inputMode="decimal"
                      defaultValue={((report?.collected_minor ?? 0) / 100).toFixed(2)}
                    />
                  </div>
                  <div className="flex flex-col gap-1">
                    <Label htmlFor="cashCounted">Counted cash</Label>
                    <Input id="cashCounted" name="cashCounted" inputMode="decimal" placeholder="Cash in the safe" />
                  </div>
                  <div className="flex flex-col gap-1">
                    <Label htmlFor="notes">Notes (optional)</Label>
                    <Input id="notes" name="notes" maxLength={300} />
                  </div>
                  <Button type="submit" className="min-h-[44px]">
                    Close day
                  </Button>
                  <p className="text-xs text-muted-foreground">
                    Closing locks this date: the POS will refuse new orders for {date}.
                  </p>
                </form>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Recent closes</CardTitle>
            </CardHeader>
            <CardContent>
              {!recent || recent.length === 0 ? (
                <p className="text-sm text-muted-foreground">No days closed yet.</p>
              ) : (
                <ul className="flex flex-col gap-1 text-sm">
                  {recent.map((row) => (
                    <li key={row.id} className="flex justify-between border-b py-1">
                      <a className="underline" href={`/admin/day-close?date=${row.business_date}`}>
                        {row.business_date}
                      </a>
                      <span className="tabular-nums">{money(Number(row.net_sales_minor))}</span>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
