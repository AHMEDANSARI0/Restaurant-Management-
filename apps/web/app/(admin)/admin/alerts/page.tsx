import { getTr } from "@/lib/i18n/server";
import { PageIntro } from "@/components/page-intro";
import { resolveAdminScope } from "@/lib/reports/access";
import { tenantHasModule } from "@/lib/modules/guard";
import { ModuleOffCard } from "@/components/modules/module-off-card";
import { loadAlertBoard } from "@/lib/analytics/data";
import { Badge } from "@/components/ui/badge";
import { businessDateFor, loadPosSettings } from "@/lib/pos/settings";
import { loadLowStock } from "@/lib/inventory/data";
import { lowStockLine, summarizeLowStock } from "@/lib/inventory/low-stock";

export const dynamic = "force-dynamic";

/**
 * Phase 58 — fraud / anomaly alerts.
 *
 * Ye screen kisi ko "chor" nahi kehti: har alert ke saath number hota hai
 * (void %, refund %, drawer ka farq) taake owner khud dekh kar faisla kare.
 * Sab hisaab mojood rows se — koi naya tracking nahi.
 */

const SEVERITY_TEXT = {
  high: "Needs a look today",
  medium: "Keep an eye",
  low: "Worth a glance",
} as const;

export default async function AlertsPage() {
  const tr = await getTr();
  const scope = await resolveAdminScope();

  if (!scope) {
    return (
      <PageIntro icon="alert-triangle" title={tr("Alerts")} hint={tr("Void, refund aur cash ki shak wali baatein")} />
    );
  }

  const has = await tenantHasModule(scope.tenantId, "reports");
  if (!has) {
    return (
      <div className="space-y-5">
        <PageIntro icon="alert-triangle" title={tr("Alerts")} hint={tr("Void, refund aur cash ki shak wali baatein")} />
        <ModuleOffCard name={tr("Reports")} />
      </div>
    );
  }

  const settings = await loadPosSettings(scope.tenantId, scope.branchId);
  const businessDate = businessDateFor(new Date(), settings.timezone, settings.businessDayCutoff);
  const board = await loadAlertBoard(scope.tenantId, scope.branchId, businessDate);
  // Phase 60 — stock ki kami bhi yahan dikhti hai (warna owner ko do screens dekhni parti).
  const lowStock = await loadLowStock(scope.branchId);
  const lowSummary = summarizeLowStock(lowStock);

  return (
    <div className="space-y-5">
      <PageIntro icon="alert-triangle" title={tr("Alerts")} hint={tr("Void, refund aur cash ki shak wali baatein")} />

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label={tr("Orders")} value={String(board.counters.ordersCount)} />
        <Stat label={tr("Voided")} value={`${board.counters.voidedOrders}`} />
        <Stat label={tr("Refunds")} value={`${board.counters.refundCount}`} note={rupees(board.counters.refundMinor)} />
        <Stat label={tr("Manual discounts")} value={`${board.counters.manualDiscounts}`} note={rupees(board.counters.discountMinor)} />
      </div>

      {board.anomalies.length === 0 ? (
        <div className="rounded-xl border border-dashed p-6">
          <p className="font-medium">{tr("Aaj koi baat ghalat nahi lagi.")}</p>
          <p className="mt-1 text-sm text-muted-foreground">
            {tr("Void, refund, discount aur cash — sab apni hadd mein hain. Din band hone par phir check hoga.")}
          </p>
        </div>
      ) : (
        <ul className="space-y-3">
          {board.anomalies.map((alert) => (
            <li key={`${alert.kind}-${alert.score}`} className="rounded-xl border p-4">
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant={alert.severity === "high" ? "destructive" : "outline"}>
                  {tr(SEVERITY_TEXT[alert.severity])}
                </Badge>
                <p className="font-medium">{alert.title}</p>
                <span className="text-xs text-muted-foreground">{alert.score}/100</span>
              </div>
              <p className="mt-1 text-sm text-muted-foreground">{alert.detail}</p>
              <dl className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
                {Object.entries(alert.metrics).map(([key, value]) => (
                  <div key={key} className="flex gap-1">
                    <dt>{key.replace(/_/g, " ")}</dt>
                    <dd className="font-medium text-foreground">{value}</dd>
                  </div>
                ))}
              </dl>
            </li>
          ))}
        </ul>
      )}

      <section className="rounded-xl border p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-heading text-base font-semibold">{tr("Stock ki kami")}</h2>
          <a className="text-sm underline" href="/admin/inventory">
            {tr("Stock kholein")}
          </a>
        </div>
        {lowStock.length === 0 ? (
          <p className="mt-2 text-sm text-muted-foreground">{tr("Sab ingredient reorder level se ooper hain.")}</p>
        ) : (
          <>
            <p className="mt-1 text-xs text-muted-foreground">
              {tr("Khatam")}: {lowSummary.out} · {tr("Critical")}: {lowSummary.critical} · {tr("Kam")}: {lowSummary.low}
            </p>
            <ul className="mt-2 divide-y text-sm">
              {lowStock.slice(0, 10).map((row) => (
                <li key={row.ingredientId} className="flex items-center justify-between gap-2 py-1.5">
                  <span className="min-w-0 truncate">
                    <Badge variant={row.severity === "out" ? "destructive" : "outline"}>
                      {tr(row.severity === "out" ? "Khatam" : row.severity === "critical" ? "Critical" : "Kam")}
                    </Badge>{" "}
                    {lowStockLine(row)}
                  </span>
                  <a className="shrink-0 text-xs underline" href="/admin/inventory/wastage">
                    {tr("Wastage")}
                  </a>
                </li>
              ))}
            </ul>
          </>
        )}
      </section>

      <p className="text-xs text-muted-foreground">
        {tr("Har alert ke peeche number hai — kisi par ilzaam nahi. Shak ho to us din ka order khol kar dekhein.")}
      </p>
    </div>
  );
}

function Stat({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="rounded-xl border p-3">
      <p className="text-xs uppercase tracking-wide text-muted-foreground">{label}</p>
      <p className="font-heading text-xl font-semibold">{value}</p>
      {note && <p className="text-xs text-muted-foreground">{note}</p>}
    </div>
  );
}

function rupees(minor: number): string {
  return `Rs ${Math.round(minor / 100).toLocaleString("en-PK")}`;
}
