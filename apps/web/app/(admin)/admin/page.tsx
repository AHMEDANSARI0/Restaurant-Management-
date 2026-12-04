import Link from "next/link";
import { cookies } from "next/headers";
import { getTr } from "@/lib/i18n/server";
import { PageIntro } from "@/components/page-intro";
import { resolveAdminScope, todayISO } from "@/lib/reports/access";
import { loadOwnerDashboard } from "@/lib/dashboard/data";
import { agoText, loadBackupStatus } from "@/lib/backup/status";
import {
  averageBill,
  buildAttentionItems,
  compactMoney,
  computeDelta,
  foodCostShareBps,
} from "@/lib/dashboard/format";
import { formatMoney } from "@/lib/inventory/format";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Icon, type IconName } from "@/components/icons";
import { Button } from "@/components/ui/button";

export const dynamic = "force-dynamic";

/** Bara card — dashboard ka asli kaam: ek nazar mein samajh aa jaye. */
function BigCard({
  label,
  value,
  sub,
  tone,
  icon,
}: {
  label: string;
  value: string;
  sub?: React.ReactNode;
  tone?: "good" | "bad" | "plain";
  icon?: IconName;
}) {
  const color =
    tone === "good" ? "text-emerald-600" : tone === "bad" ? "text-destructive" : "text-foreground";

  return (
    <Card>
      <CardContent className="flex flex-col gap-1 p-4">
        <p className="flex items-center gap-1.5 text-xs font-medium uppercase tracking-wide text-muted-foreground">
          {icon && <Icon name={icon} className="size-3.5" />}
          {label}
        </p>
        <p className={`text-3xl font-bold tabular-nums ${color}`}>{value}</p>
        {sub && <div className="text-xs text-muted-foreground">{sub}</div>}
      </CardContent>
    </Card>
  );
}

function DeltaLine({
  delta,
  tr,
}: {
  delta: ReturnType<typeof computeDelta>;
  tr: (source: string, vars?: Record<string, string | number>) => string;
}) {
  if (delta.tone === "none") return <span>{tr("Kal kuch nahi bika")}</span>;

  const color =
    delta.tone === "good" ? "text-emerald-600" : delta.tone === "bad" ? "text-destructive" : "";

  if (delta.direction === 0) {
    return <span className="text-muted-foreground">{tr("kal se")} 0%</span>;
  }

  return (
    <span className={`inline-flex items-center gap-1 ${color}`}>
      <Icon name={delta.direction === 1 ? "arrow-up" : "arrow-down"} className="size-3.5" />
      {delta.pct}% {tr("kal se")}
    </span>
  );
}

export default async function AdminDashboard() {
  const tr = await getTr();
  const cookieStore = await cookies();
  const scope = await resolveAdminScope();

  if (!scope) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>{tr("Dashboard")}</CardTitle>
        </CardHeader>
        <CardContent>
          <p className="text-sm text-muted-foreground">
            {tr("Tenant nahi mila — app ko subdomain se kholein (jaise demo.localhost:3000).")}
          </p>
        </CardContent>
      </Card>
    );
  }

  const date = todayISO();
  const backup = await loadBackupStatus();

  const data = await loadOwnerDashboard({
    tenantId: scope.tenantId,
    branchId: scope.branchId,
    date,
    currencyExponent: 2,
  });

  const money = (minor: number) => formatMoney(minor, data.currencyExponent);
  const shortMoney = (minor: number) => compactMoney(minor, data.currencyExponent);

  const today = data.today;
  const previous = data.previous;
  const avg = averageBill(today.netSalesMinor, today.ordersCount);
  const avgPrev = averageBill(previous.netSalesMinor, previous.ordersCount);
  const foodCostBps = foodCostShareBps(today.foodCostMinor, today.netSalesMinor);

  const alerts = buildAttentionItems({
    lowStockCount: data.lowStock.length,
    lowStockNames: data.lowStock.map((item) => item.name),
    yesterdayClosed: data.yesterdayClosed,
    refundsTodayCount: data.refundsTodayCount,
    refundsTodayMinor: data.refundsTodayMinor,
    cashVarianceMinor: data.cashVarianceMinor,
    draftCampaigns: data.draftCampaigns,
    formatMoney: money,
    tr,
  });

  const profitTone = today.netProfitMinor > 0 ? "good" : today.netProfitMinor < 0 ? "bad" : "plain";
  const locale = cookieStore.get("locale")?.value ?? "en";

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <PageIntro icon="home" title={tr("Assalam-o-Alaikum")} hint={tr("Aaj ki sale, munafa aur zaroori baatein")} />
          <p className="text-sm text-muted-foreground">
            {scope.branchName} · {date} · {tr("aaj ka hisaab")}
          </p>
        </div>
        <div className="flex gap-2">
          <Link href="/pos">
            <Button size="sm">{tr("Naya order")}</Button>
          </Link>
          <Link href="/admin/day-close">
            <Button size="sm" variant="outline">
              {tr("Din band karein")}
            </Button>
          </Link>
        </div>
      </div>

      {alerts.length > 0 && (
        <Card className="border-amber-500/40 bg-amber-500/5">
          <CardHeader>
            <CardTitle className="text-base">{tr("Dhyan dein")}</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-1.5">
            {alerts.map((item) => (
              <Link
                key={item.key}
                href={item.href}
                className="flex items-center justify-between gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-muted"
              >
                <span className="flex items-start gap-2">
                  <Icon
                    name={item.tone === "warn" ? "alert-triangle" : "info"}
                    className={`mt-0.5 size-4 ${item.tone === "warn" ? "text-amber-600" : "text-muted-foreground"}`}
                  />
                  {item.text}
                </span>
                <span className="flex shrink-0 items-center gap-1 text-xs text-muted-foreground">
                  {tr("dekhein")}
                  <Icon name="chevron-right" className="size-3.5 rtl:rotate-180" />
                </span>
              </Link>
            ))}
          </CardContent>
        </Card>
      )}

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <BigCard
          icon="trending-up"
          label={tr("Aaj ki sale")}
          value={shortMoney(today.netSalesMinor)}
          sub={<DeltaLine delta={computeDelta(today.netSalesMinor, previous.netSalesMinor)} tr={tr} />}
        />
        <BigCard
          icon="wallet"
          label={tr("Aaj ka munafa")}
          value={shortMoney(today.netProfitMinor)}
          tone={profitTone}
          sub={<DeltaLine delta={computeDelta(today.netProfitMinor, previous.netProfitMinor)} tr={tr} />}
        />
        <BigCard
          icon="clipboard"
          label={tr("Orders")}
          value={String(today.ordersCount)}
          sub={<DeltaLine delta={computeDelta(today.ordersCount, previous.ordersCount)} tr={tr} />}
        />
        <BigCard
          icon="bar-chart"
          label={tr("Average bill")}
          value={shortMoney(avg)}
          sub={<DeltaLine delta={computeDelta(avg, avgPrev)} tr={tr} />}
        />
        <BigCard
          icon="banknote"
          label={tr("Gallay mein cash")}
          value={shortMoney(data.cashTodayMinor)}
          sub={
            data.cashVarianceMinor
              ? tr("Kal {amount} ka farq tha", { amount: money(data.cashVarianceMinor) })
              : tr("Cash orders se aaj")
          }
        />
        <Card>
          <CardContent className="flex flex-col gap-1.5 p-4">
            <p className="flex items-center gap-1.5 text-xs font-medium uppercase tracking-wide text-muted-foreground">
              <Icon name="utensils" className="size-3.5" />
              {tr("Sab se zyada bikne wale")}
            </p>
            {data.top.length === 0 ? (
              <p className="text-sm text-muted-foreground">{tr("Aaj abhi koi order nahi hua")}</p>
            ) : (
              <ol className="flex flex-col gap-1">
                {data.top.map((item, index) => (
                  <li key={item.name} className="flex items-baseline justify-between gap-2 text-sm">
                    <span className="truncate">
                      <span className="text-muted-foreground">{index + 1}. </span>
                      {item.name}
                    </span>
                    <span className="shrink-0 tabular-nums text-xs text-muted-foreground">
                      {item.quantity} × · {shortMoney(item.totalMinor)}
                    </span>
                  </li>
                ))}
              </ol>
            )}
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        {/* Phase 37 — backup chupke se band ho jata tha; yahan saaf nazar aata hai */}
        <Card className={backup.stale ? "border-amber-500/40 bg-amber-500/5" : undefined}>
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2 text-base">
              <Icon name="download" className="size-4 text-muted-foreground" />
              {tr("Backup")}
            </CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-1 text-sm">
            {backup.never ? (
              <p className="text-muted-foreground">
                {tr("Abhi koi backup nahi — Agent install karein")}
              </p>
            ) : (
              <>
                <p className="flex items-center justify-between">
                  <span className="text-muted-foreground">{tr("Aakhri backup")}</span>
                  <span className="font-medium tabular-nums">{agoText(backup.hoursAgo)}</span>
                </p>
                <p className="flex items-center justify-between">
                  <span className="text-muted-foreground">{tr("Data")}</span>
                  <span className="tabular-nums">
                    {backup.last?.rows ?? 0} · {backup.last?.tables ?? 0} {tr("tables")}
                  </span>
                </p>
                <p className="flex items-center justify-between">
                  <span className="text-muted-foreground">{tr("Cloud")}</span>
                  <Badge variant={backup.cloudOk ? "secondary" : "destructive"}>
                    {backup.cloudOk ? tr("Uploaded") : tr("Nahi gaya")}
                  </Badge>
                </p>
              </>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2 text-base">
              <Icon name="box" className="size-4 text-muted-foreground" />
              {tr("Kam stock")}
            </CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-1.5">
            {data.lowStock.length === 0 ? (
              <p className="flex items-center gap-2 text-sm text-muted-foreground">
                <Icon name="check-circle" className="size-4 text-emerald-600" />
                {tr("Sab kuch stock mein hai")}
              </p>
            ) : (
              <>
                {data.lowStock.map((item) => (
                  <div key={item.name} className="flex items-center justify-between text-sm">
                    <span>{item.name}</span>
                    <Badge variant="destructive">{item.stockLabel}</Badge>
                  </div>
                ))}
                <Link
                  href="/admin/inventory"
                  className="mt-1 inline-flex items-center gap-1 text-xs text-muted-foreground hover:underline"
                >
                  {tr("Stock dekhein")}
                  <Icon name="chevron-right" className="size-3.5 rtl:rotate-180" />
                </Link>
              </>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2 text-base">
              <Icon name="check-circle" className="size-4 text-muted-foreground" />
              {tr("Aaj ke 3 kaam")}
            </CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-1.5 text-sm">
            <Link href="/pos" className="flex items-center gap-2 rounded-md px-2 py-1.5 hover:bg-muted">
              <Icon name="plus-circle" className="size-4 text-muted-foreground" />
              {tr("Naya order lagayein (POS)")}
            </Link>
            <Link href="/admin/menu" className="flex items-center gap-2 rounded-md px-2 py-1.5 hover:bg-muted">
              <Icon name="ban" className="size-4 text-muted-foreground" />
              {tr("Koi item khatam ho gaya? yahan 86 karein")}
            </Link>
            <Link href="/admin/expenses" className="flex items-center gap-2 rounded-md px-2 py-1.5 hover:bg-muted">
              <Icon name="receipt" className="size-4 text-muted-foreground" />
              {tr("Aaj ka kharcha likh dein")}
            </Link>
          </CardContent>
        </Card>
      </div>

      {/* Technical details — chhote cards, neeche (owner ko zaroorat na ho to nazar na aayein) */}
      <details className="rounded-lg border bg-card p-3">
        <summary className="cursor-pointer text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          {tr("Tafseel (technical)")}
        </summary>
        <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-md border p-2">
            <p className="text-[11px] text-muted-foreground">{tr("Food cost")}</p>
            <p className="text-lg font-semibold tabular-nums">{(foodCostBps / 100).toFixed(1)}%</p>
          </div>
          <div className="rounded-md border p-2">
            <p className="text-[11px] text-muted-foreground">{tr("Tax (aaj)")}</p>
            <p className="text-lg font-semibold tabular-nums">{shortMoney(today.taxMinor)}</p>
          </div>
          <div className="rounded-md border p-2">
            <p className="text-[11px] text-muted-foreground">{tr("Kharcha (aaj)")}</p>
            <p className="text-lg font-semibold tabular-nums">{shortMoney(today.expensesMinor)}</p>
          </div>
          <div className="rounded-md border p-2">
            <p className="text-[11px] text-muted-foreground">{tr("Branches / zubaan")}</p>
            <p className="text-lg font-semibold tabular-nums">
              {scope.branches.filter((branch) => branch.isActive).length} · {locale.toUpperCase()}
            </p>
          </div>
        </div>
        <p className="mt-2 text-[11px] text-muted-foreground">
          {tr("Tenant")}: {scope.tenantName} · {tr("Branch")}: {scope.branchName}
        </p>
      </details>
    </div>
  );
}
