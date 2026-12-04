import { redirect } from "next/navigation";
import { getTr } from "@/lib/i18n/server";
import { PageIntro } from "@/components/page-intro";
import { resolveAdminScope, todayISO } from "@/lib/reports/access";
import { clampRange, lastNDays, monthRange, periodLabel } from "@/lib/expenses/format";
import { formatMoney } from "@/lib/inventory/format";
import { createAdminClient } from "@/lib/supabase/admin";
import { summarizeStaff, staffTotals, tipRateBps } from "@/lib/reports/team";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";

export const dynamic = "force-dynamic";

/**
 * Phase 35 — "kaun kitna kaam karta hai".
 *
 * Waiter/cashier ka kaam dikhta nahi tha: owner ko pata nahi tha kis ne kitne
 * order liye, kitni tip mili. Yahan wahi ek jagah.
 */
export default async function TeamReportPage({
  searchParams,
}: {
  searchParams: Promise<{ from?: string; to?: string }>;
}) {
  const params = await searchParams;
  const tr = await getTr();
  const scope = await resolveAdminScope();
  if (!scope) redirect("/login?next=/admin/reports/team");

  const today = todayISO();
  const range = clampRange({ from: params.from, to: params.to }, today);

  const admin = createAdminClient();
  const { data: orders } = await admin
    .from("orders")
    .select("created_by, total_minor, tip_minor, status")
    .eq("tenant_id", scope.tenantId)
    .eq("branch_id", scope.branchId)
    .gte("business_date", range.from)
    .lte("business_date", range.to);

  const rows = (orders ?? []).map((row) => ({
    createdBy: row.created_by as string | null,
    totalMinor: Number(row.total_minor ?? 0),
    tipMinor: Number(row.tip_minor ?? 0),
    status: String(row.status ?? ""),
  }));

  const ids = [...new Set(rows.map((row) => row.createdBy).filter((id): id is string => Boolean(id)))];

  const names: Record<string, string> = {};
  if (ids.length > 0) {
    const { data: profiles } = await admin
      .from("profiles")
      .select("id, full_name")
      .eq("tenant_id", scope.tenantId)
      .in("id", ids);

    for (const profile of profiles ?? []) {
      names[profile.id as string] = (profile.full_name as string) ?? (profile.id as string).slice(0, 8);
    }
  }

  const stats = summarizeStaff(rows, names);
  const totals = staffTotals(stats);

  const presets = [
    { label: tr("Aaj"), range: { from: today, to: today } },
    { label: tr("7 din"), range: lastNDays(today, 7) },
    { label: tr("Is mahine"), range: monthRange(today) },
  ];

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <PageIntro icon="check-circle" title={tr("Waiter performance")} hint={tr("Kis ne kitne order liye, kitni tip")} />
          <p className="text-sm text-muted-foreground">
            {scope.branchName} · {periodLabel(range)}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {presets.map((preset) => (
            <a
              key={preset.label}
              href={`/admin/reports/team?from=${preset.range.from}&to=${preset.range.to}`}
              className="rounded-md border border-input px-3 py-2 text-sm hover:bg-muted"
            >
              {preset.label}
            </a>
          ))}
        </div>
      </div>

      <div className="grid gap-2 sm:grid-cols-4">
        {[
          { label: tr("Orders"), value: String(totals.orders) },
          { label: tr("Sales"), value: formatMoney(totals.grossMinor) },
          { label: tr("Tips"), value: formatMoney(totals.tipsMinor) },
          { label: tr("Voided"), value: String(totals.voided) },
        ].map((card) => (
          <Card key={card.label}>
            <CardHeader className="pb-1">
              <CardTitle className="text-xs font-medium text-muted-foreground">{card.label}</CardTitle>
            </CardHeader>
            <CardContent className="font-heading text-lg font-semibold tabular-nums">
              {card.value}
            </CardContent>
          </Card>
        ))}
      </div>

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-sm">{tr("Team")}</CardTitle>
        </CardHeader>
        <CardContent className="overflow-x-auto p-0">
          <table className="w-full text-sm">
            <thead className="border-b text-xs uppercase text-muted-foreground">
              <tr>
                <th className="p-2 text-start">{tr("Name")}</th>
                <th className="p-2 text-end">{tr("Orders")}</th>
                <th className="p-2 text-end">{tr("Sales")}</th>
                <th className="p-2 text-end">{tr("Average")}</th>
                <th className="p-2 text-end">{tr("Tips")}</th>
                <th className="p-2 text-end">{tr("Voided")}</th>
              </tr>
            </thead>
            <tbody>
              {stats.length === 0 && (
                <tr>
                  <td colSpan={6} className="p-4 text-center text-muted-foreground">
                    {tr("Nothing here yet")}
                  </td>
                </tr>
              )}
              {stats.map((stat) => (
                <tr key={stat.profileId ?? "unknown"} className="border-b last:border-0">
                  <td className="p-2">
                    {stat.name}
                    {stat.profileId === null && (
                      <Badge variant="outline" className="ms-2 text-[10px]">
                        {tr("API / QR")}
                      </Badge>
                    )}
                  </td>
                  <td className="p-2 text-end tabular-nums">{stat.orders}</td>
                  <td className="p-2 text-end tabular-nums">{formatMoney(stat.grossMinor)}</td>
                  <td className="p-2 text-end tabular-nums">{formatMoney(stat.averageMinor)}</td>
                  <td className="p-2 text-end tabular-nums">
                    {formatMoney(stat.tipsMinor)}
                    {stat.tipsMinor > 0 && (
                      <span className="ms-1 text-xs text-muted-foreground">
                        {`${(tipRateBps(stat) / 100).toFixed(1)}%`}
                      </span>
                    )}
                  </td>
                  <td className="p-2 text-end tabular-nums text-muted-foreground">{stat.voided}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </CardContent>
      </Card>
    </div>
  );
}
