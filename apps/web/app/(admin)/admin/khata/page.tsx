import Link from "next/link";
import { redirect } from "next/navigation";
import { getTr } from "@/lib/i18n/server";
import { PageIntro } from "@/components/page-intro";
import { resolveAdminScope } from "@/lib/reports/access";
import { khataTone, limitUsedPct, loadKhataAging, loadKhataList, overdueTone } from "@/lib/crm/khata";
import { priceLabel } from "@/lib/billing/plan";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";

export const dynamic = "force-dynamic";

/** Phase 48.1 — khata: kis se kitna lena hai. */
export default async function KhataPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const params = await searchParams;
  const tr = await getTr();
  const scope = await resolveAdminScope();
  if (!scope) redirect("/login?next=/admin/khata");

  const [rows, aging] = await Promise.all([loadKhataList(scope.tenantId), loadKhataAging(scope.tenantId)]);
  const withUdhaar = rows.filter((row) => row.balanceMinor > 0);

  const buckets = [
    { label: tr("0–7 din"), value: aging.b0_7_minor },
    { label: tr("8–30 din"), value: aging.b8_30_minor },
    { label: tr("31–60 din"), value: aging.b31_60_minor },
    { label: tr("60+ din"), value: aging.b60p_minor },
  ];

  return (
    <div className="space-y-4">
      <PageIntro icon="notebook" title={tr("Khata")} hint={tr("Udhaar, wasooli aur aging")} />

      {params.error ? (
        <p role="alert" className="rounded-md bg-destructive/10 p-3 text-sm text-destructive">
          {tr("Nahi hua — values check karein.")}
        </p>
      ) : null}

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
        <Card>
          <CardContent className="p-3">
            <p className="text-xs text-muted-foreground">{tr("Total udhaar")}</p>
            <p className="text-lg font-semibold">{priceLabel(aging.total_minor)}</p>
          </CardContent>
        </Card>
        {buckets.map((bucket) => (
          <Card key={bucket.label}>
            <CardContent className="p-3">
              <p className="text-xs text-muted-foreground">{bucket.label}</p>
              <p className="text-lg font-semibold">{priceLabel(bucket.value)}</p>
            </CardContent>
          </Card>
        ))}
      </div>

      <Card>
        <CardHeader>
          <CardTitle>
            {tr("Khaate")} ({withUdhaar.length})
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-2 text-sm">
          {withUdhaar.length === 0 ? (
            <p className="text-muted-foreground">
              {tr("Koi udhaar nahi — sab clear hai. Customer ke khaate /admin/customers se kholein.")}
            </p>
          ) : null}

          {withUdhaar.map((row) => {
            const tone = khataTone(row.balanceMinor, row.creditLimitMinor);
            const pct = limitUsedPct(row.balanceMinor, row.creditLimitMinor);
            const old = overdueTone(row.overdueDays);
            return (
              <div key={row.customerId} className="rounded-md border p-3">
                <div className="flex flex-wrap items-center gap-2">
                  <Link href={`/admin/khata/${row.customerId}`} className="font-medium underline">
                    {row.name ?? row.phone}
                  </Link>
                  <span dir="ltr" className="text-xs text-muted-foreground">
                    {row.phone}
                  </span>
                  <span className="font-semibold">{priceLabel(row.balanceMinor)}</span>
                  <Badge variant={tone === "over" ? "destructive" : tone === "near" ? "secondary" : "outline"}>
                    {tr("limit")}: {priceLabel(row.creditLimitMinor)}
                  </Badge>
                  {row.overdueDays > 0 ? (
                    <Badge variant={old === "old" ? "destructive" : "secondary"}>
                      {row.overdueDays} {tr("din purana")}
                    </Badge>
                  ) : null}
                  {row.isBlocked ? <Badge variant="destructive">{tr("band")}</Badge> : null}
                </div>

                <div className="mt-2 h-1.5 w-full rounded-full bg-muted">
                  <div
                    className={tone === "over" ? "h-1.5 rounded-full bg-destructive" : "h-1.5 rounded-full bg-primary"}
                    style={{ width: `${pct}%` }}
                  />
                </div>

                <div className="mt-2 flex flex-wrap items-center gap-3 text-xs">
                  <Link href={`/admin/khata/${row.customerId}`} className="underline">
                    {tr("register dekhein")}
                  </Link>
                  <span className="text-muted-foreground">
                    {tr("Baqi limit")}: {priceLabel(Math.max(0, row.availableMinor))}
                  </span>
                </div>
              </div>
            );
          })}
        </CardContent>
      </Card>

      <p className="text-xs text-muted-foreground">
        {tr("Khata ka poora record rehta hai — koi entry badli ya miti nahi ja sakti. Paisa wasool karte waqt customer ko register dikha sakte hain.")}
      </p>
    </div>
  );
}
