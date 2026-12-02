import { redirect } from "next/navigation";
import { getTr } from "@/lib/i18n/server";
import { PageIntro } from "@/components/page-intro";
import { resolveAdminScope } from "@/lib/reports/access";
import { loadOwnerSummary } from "@/lib/crm/data";
import { buildOwnerMessage } from "@/lib/crm/format";
import { formatMoney, formatQuantity } from "@/lib/inventory/format";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";

export const dynamic = "force-dynamic";

const METHOD_LABELS: Record<string, string> = {
  cash: "Cash",
  card: "Card",
  cod: "COD",
  wallet_transfer: "Wallet transfer",
};

export default async function OwnerSummaryPage({
  searchParams,
}: {
  searchParams: Promise<{ date?: string }>;
}) {
  const tr = await getTr();
  const { date } = await searchParams;
  const scope = await resolveAdminScope();
  if (!scope) redirect("/login?next=/admin/summary");

  const today = new Date().toISOString().slice(0, 10);
  const day = /^\d{4}-\d{2}-\d{2}$/.test(date ?? "") ? date! : today;

  const summary = await loadOwnerSummary(scope.branchId, day);
  if (!summary) {
    return <p className="text-sm text-muted-foreground">{tr("Summary load nahi hui.")}</p>;
  }

  const message = buildOwnerMessage(summary, scope.branchName, tr);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <PageIntro icon="clipboard" title={tr("Daily summary")} hint={tr("Roz ka summary ka text")} />
          <p className="text-sm text-muted-foreground">{scope.branchName} · {day}</p>
        </div>
        <form method="get" className="flex items-end gap-2">
          <Input name="date" type="date" defaultValue={day} className="w-40" />
          <Button type="submit" variant="outline" size="sm">
            {tr("Dekhein")}
          </Button>
        </form>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">{tr("Sales")}</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-2xl font-semibold tabular-nums">{formatMoney(summary.salesMinor)}</p>
            <p className="text-xs text-muted-foreground">{summary.orders} orders</p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">Average ticket</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-2xl font-semibold tabular-nums">{formatMoney(summary.averageTicketMinor)}</p>
            <p className="text-xs text-muted-foreground">discounts {formatMoney(summary.discountMinor)}</p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">Voids</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-2xl font-semibold tabular-nums">{summary.voidedOrders}</p>
            <p className="text-xs text-muted-foreground">{formatMoney(summary.voidedValueMinor)}</p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">QR vs counter</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-2xl font-semibold tabular-nums">
              {summary.qrOrders} / {summary.posOrders}
            </p>
            <p className="text-xs text-muted-foreground">naye customers {summary.newCustomers}</p>
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>WhatsApp message</CardTitle>
          </CardHeader>
          <CardContent>
            <pre className="whitespace-pre-wrap rounded-md bg-muted/40 p-3 text-sm">{message}</pre>
            <p className="mt-2 text-xs text-muted-foreground">
              {tr("Copy karke WhatsApp/SMS par bhej dein. (Auto-delivery aglay phase mein.)")}
            </p>
          </CardContent>
        </Card>

        <div className="flex flex-col gap-4">
          <Card>
            <CardHeader>
              <CardTitle>Payments</CardTitle>
            </CardHeader>
            <CardContent>
              {Object.keys(summary.byMethod).length === 0 ? (
                <p className="text-sm text-muted-foreground">{tr("Is din koi payment nahi.")}</p>
              ) : (
                <ul className="flex flex-col gap-2 text-sm">
                  {Object.entries(summary.byMethod).map(([method, amount]) => (
                    <li key={method} className="flex justify-between border-b pb-1 last:border-0">
                      <span>{METHOD_LABELS[method] ?? method}</span>
                      <span className="tabular-nums">{formatMoney(Number(amount))}</span>
                    </li>
                  ))}
                  <li className="flex justify-between pt-1 font-medium">
                    <span>Total received</span>
                    <span className="tabular-nums">{formatMoney(summary.paidMinor)}</span>
                  </li>
                </ul>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Top items</CardTitle>
            </CardHeader>
            <CardContent>
              {summary.topItems.length === 0 ? (
                <p className="text-sm text-muted-foreground">{tr("Is din koi item nahi bika.")}</p>
              ) : (
                <ul className="flex flex-col gap-2 text-sm">
                  {summary.topItems.map((item) => (
                    <li key={item.name} className="flex justify-between border-b pb-1 last:border-0">
                      <span>
                        {item.name}
                        <span className="text-muted-foreground"> · {formatQuantity(item.qtyMilli, "g")}</span>
                      </span>
                      <span className="tabular-nums">{formatMoney(item.amountMinor)}</span>
                    </li>
                  ))}
                </ul>
              )}
              {(summary.lowStockItems > 0 || summary.pointsEarned > 0) && (
                <p className="mt-3 text-xs text-muted-foreground">
                  {summary.pointsEarned > 0 && `Points: +${summary.pointsEarned} / -${summary.pointsRedeemed}. `}
                  {summary.lowStockItems > 0 && `Kam stock items: ${summary.lowStockItems}.`}
                </p>
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
