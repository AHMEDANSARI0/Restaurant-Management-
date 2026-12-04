import { redirect } from "next/navigation";
import { getTr } from "@/lib/i18n/server";
import { PageIntro } from "@/components/page-intro";
import { resolveAdminScope, todayISO } from "@/lib/reports/access";
import { clampRange, lastNDays, monthRange, periodLabel } from "@/lib/expenses/format";
import { formatMoney } from "@/lib/inventory/format";
import { createAdminClient } from "@/lib/supabase/admin";
import { summarizeTax, taxCsv, taxTotals, type TaxBucketInput } from "@/lib/reports/tax";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

export const dynamic = "force-dynamic";

/**
 * Phase 35 — GST / tax summary.
 *
 * Return file karne ke liye sirf itna chahiye: kis rate par kitna tax bana.
 * Har order ka `tax_breakdown` pehle se mehfooz hai — yahan usay jama karte hain.
 */
export default async function TaxReportPage({
  searchParams,
}: {
  searchParams: Promise<{ from?: string; to?: string }>;
}) {
  const params = await searchParams;
  const tr = await getTr();
  const scope = await resolveAdminScope();
  if (!scope) redirect("/login?next=/admin/reports/tax");

  const today = todayISO();
  const range = clampRange({ from: params.from, to: params.to }, today);

  const admin = createAdminClient();
  const { data: orders } = await admin
    .from("orders")
    .select("status, tax_minor, tax_breakdown")
    .eq("tenant_id", scope.tenantId)
    .eq("branch_id", scope.branchId)
    .gte("business_date", range.from)
    .lte("business_date", range.to);

  const rows = (orders ?? []).map((row) => ({
    status: String(row.status ?? ""),
    taxMinor: Number(row.tax_minor ?? 0),
    breakdown: Array.isArray(row.tax_breakdown)
      ? (row.tax_breakdown as TaxBucketInput[])
      : null,
  }));

  const buckets = summarizeTax(rows);
  const totals = taxTotals(buckets);

  const presets = [
    { label: tr("Aaj"), range: { from: today, to: today } },
    { label: tr("Is mahine"), range: monthRange(today) },
    { label: tr("30 din"), range: lastNDays(today, 30) },
  ];

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <PageIntro icon="banknote" title={tr("Tax summary")} hint={tr("GST return ke liye rate wise tax")} />
          <p className="text-sm text-muted-foreground">
            {scope.branchName} · {periodLabel(range)}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {presets.map((preset) => (
            <a
              key={preset.label}
              href={`/admin/reports/tax?from=${preset.range.from}&to=${preset.range.to}`}
              className="rounded-md border border-input px-3 py-2 text-sm hover:bg-muted"
            >
              {preset.label}
            </a>
          ))}
        </div>
      </div>

      <div className="grid gap-2 sm:grid-cols-2">
        <Card>
          <CardHeader className="pb-1">
            <CardTitle className="text-xs font-medium text-muted-foreground">
              {tr("Taxable amount")}
            </CardTitle>
          </CardHeader>
          <CardContent className="font-heading text-lg font-semibold tabular-nums">
            {formatMoney(totals.taxableMinor)}
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-1">
            <CardTitle className="text-xs font-medium text-muted-foreground">{tr("Tax")}</CardTitle>
          </CardHeader>
          <CardContent className="font-heading text-lg font-semibold tabular-nums">
            {formatMoney(totals.taxMinor)}
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-sm">{tr("Rate wise")}</CardTitle>
        </CardHeader>
        <CardContent className="overflow-x-auto p-0">
          <table className="w-full text-sm">
            <thead className="border-b text-xs uppercase text-muted-foreground">
              <tr>
                <th className="p-2 text-start">{tr("Rate")}</th>
                <th className="p-2 text-end">{tr("Taxable amount")}</th>
                <th className="p-2 text-end">{tr("Tax")}</th>
                <th className="p-2 text-end">{tr("Orders")}</th>
              </tr>
            </thead>
            <tbody>
              {buckets.length === 0 && (
                <tr>
                  <td colSpan={4} className="p-4 text-center text-muted-foreground">
                    {tr("Nothing here yet")}
                  </td>
                </tr>
              )}
              {buckets.map((bucket) => (
                <tr key={bucket.rateBps} className="border-b last:border-0">
                  <td className="p-2">{`${(bucket.rateBps / 100).toFixed(2)}%`}</td>
                  <td className="p-2 text-end tabular-nums">{formatMoney(bucket.taxableMinor)}</td>
                  <td className="p-2 text-end tabular-nums">{formatMoney(bucket.taxMinor)}</td>
                  <td className="p-2 text-end tabular-nums text-muted-foreground">{bucket.orders}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </CardContent>
      </Card>

      <details className="rounded-md border p-3 text-sm">
        <summary className="cursor-pointer">{tr("CSV (accountant ke liye)")}</summary>
        <pre className="mt-2 overflow-x-auto rounded bg-muted p-2 text-xs">{taxCsv(buckets)}</pre>
      </details>
    </div>
  );
}
