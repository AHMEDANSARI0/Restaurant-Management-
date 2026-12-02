import { getTr } from "@/lib/i18n/server";
import { PageIntro } from "@/components/page-intro";
import { CURRENCIES, formatMoney } from "@restaurant/money";
import { createAdminClient } from "@/lib/supabase/admin";
import { resolveAdminScope } from "@/lib/reports/access";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { recordRefundAction, voidRefundAction } from "./actions";

export const dynamic = "force-dynamic";

const ERROR_TEXT: Record<string, string> = {
  "no-tenant": "Tenant subdomain se kholna zaroori hai (e.g. demo.localhost:3000).",
  "invalid-input": "Form ki values theek nahi hain.",
  "invalid-amount": "Amount plain number hona chahiye, jaise 1250.00",
  "amount-too-high": "Refund paid amount se zyada nahi ho sakta.",
  "voided-order": "Voided order par refund nahi ho sakta.",
  "refund-failed": "Refund save nahi hua. Dobara try karein.",
  "already-voided": "Ye refund pehle hi void ho chuka hai.",
  "void-failed": "Refund void nahi hua.",
};

type OrderRow = {
  id: string;
  order_number: number;
  business_date: string;
  status: string;
  total_minor: number;
};

export default async function RefundsPage({
  searchParams,
}: {
  searchParams: Promise<{ order?: string; q?: string; error?: string; refunded?: string; voided?: string }>;
}) {
  const params = await searchParams;
  const tr = await getTr();
  const scope = await resolveAdminScope();

  if (!scope) {
    return (
      <div className="flex flex-col gap-4">
        <PageIntro icon="rotate-ccw" title={tr("Refunds")} hint={tr("Paise wapas kiye gaye orders")} />
        <p className="text-sm text-muted-foreground">{ERROR_TEXT["no-tenant"]}</p>
      </div>
    );
  }

  const admin = createAdminClient();
  const currency = CURRENCIES.PKR;
  const money = (minor: number) =>
    formatMoney(minor, { currency, displayDecimals: 0, locale: "en-PK" });

  const search = (params.q ?? "").trim();
  let order: OrderRow | null = null;
  let refundable = 0;
  let paid = 0;
  let refunded = 0;
  let orderRefunds: {
    id: string;
    amount_minor: number;
    method_code: string;
    reason: string;
    status: string;
    created_at: string;
  }[] = [];

  const targetId = params.order ?? null;
  const query = admin
    .from("orders")
    .select("id, order_number, business_date, status, total_minor")
    .eq("tenant_id", scope.tenantId)
    .eq("branch_id", scope.branchId)
    .limit(1);

  const { data: found } = targetId
    ? await query.eq("id", targetId).maybeSingle()
    : search
      ? await query.eq("order_number", Number(search) || -1).maybeSingle()
      : { data: null };

  if (found) {
    order = found as OrderRow;
    paid = Number(
      (await admin.rpc("order_paid_minor", { p_order: order.id })).data ?? 0,
    );
    refunded = Number(
      (await admin.rpc("order_refunded_minor", { p_order: order.id })).data ?? 0,
    );
    refundable = Math.max(0, paid - refunded);

    const { data: rows } = await admin
      .from("refunds")
      .select("id, amount_minor, method_code, reason, status, created_at")
      .eq("tenant_id", scope.tenantId)
      .eq("order_id", order.id)
      .order("created_at", { ascending: false });
    orderRefunds = rows ?? [];
  }

  const [{ data: methods }, { data: recent }] = await Promise.all([
    admin
      .from("payment_methods")
      .select("code, name")
      .eq("tenant_id", scope.tenantId)
      .eq("is_active", true)
      .order("sort_order"),
    admin
      .from("refunds")
      .select("id, order_id, amount_minor, method_code, reason, status, created_at, orders(order_number)")
      .eq("tenant_id", scope.tenantId)
      .eq("branch_id", scope.branchId)
      .order("created_at", { ascending: false })
      .limit(20),
  ]);

  return (
    <div className="flex flex-col gap-4">
      <PageIntro icon="rotate-ccw" title={tr("Refunds")} hint={tr("Paise wapas kiye gaye orders")} />

      {params.error && (
        <p role="alert" className="rounded-md bg-destructive/10 p-3 text-sm text-destructive">
          {tr(ERROR_TEXT[params.error] ?? "Kuch ghalat ho gaya.")}
        </p>
      )}

      {params.refunded === "1" && (
        <p role="status" className="rounded-md bg-secondary p-3 text-sm">
          {tr("Refund save ho gaya.")}
        </p>
      )}

      {params.voided === "1" && (
        <p role="status" className="rounded-md bg-secondary p-3 text-sm">
          {tr("Refund void ho gaya — amount dobara refundable hai.")}
        </p>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Order dhoondein</CardTitle>
        </CardHeader>
        <CardContent>
          <form method="get" className="flex flex-wrap items-end gap-2">
            <div className="flex flex-col gap-1">
              <Label htmlFor="q">Order number</Label>
              <Input id="q" name="q" inputMode="numeric" placeholder="e.g. 1042" className="w-40" />
            </div>
            <Button type="submit" variant="outline" className="min-h-[44px]">
              Search
            </Button>
          </form>
        </CardContent>
      </Card>

      {order && (
        <div className="grid gap-4 lg:grid-cols-2">
          <Card>
            <CardHeader>
              <CardTitle>
                Order #{order.order_number}{" "}
                <Badge variant={order.status === "voided" ? "destructive" : "outline"}>{order.status}</Badge>
              </CardTitle>
            </CardHeader>
            <CardContent className="flex flex-col gap-3">
              <dl className="flex flex-col gap-1 text-sm">
                <div className="flex justify-between">
                  <dt className="text-muted-foreground">Order total</dt>
                  <dd className="tabular-nums">{money(Number(order.total_minor))}</dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-muted-foreground">Paid</dt>
                  <dd className="tabular-nums">{money(paid)}</dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-muted-foreground">Already refunded</dt>
                  <dd className="tabular-nums">{money(refunded)}</dd>
                </div>
                <div className="flex justify-between border-t pt-1 font-medium">
                  <dt>Refundable</dt>
                  <dd className="tabular-nums">{money(refundable)}</dd>
                </div>
              </dl>

              {refundable > 0 && order.status !== "voided" ? (
                <form action={recordRefundAction} className="flex flex-col gap-2">
                  <input type="hidden" name="orderId" value={order.id} />
                  <div className="flex flex-col gap-1">
                    <Label htmlFor="amount">Refund amount</Label>
                    <Input
                      id="amount"
                      name="amount"
                      inputMode="decimal"
                      defaultValue={(refundable / 100).toFixed(2)}
                    />
                  </div>
                  <div className="flex flex-col gap-1">
                    <Label htmlFor="methodCode">Refund via</Label>
                    <select
                      id="methodCode"
                      name="methodCode"
                      defaultValue="cash"
                      className="min-h-[44px] rounded-md border border-input bg-card px-3 text-sm"
                    >
                      {(methods ?? []).map((method) => (
                        <option key={method.code} value={method.code}>
                          {method.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="flex flex-col gap-1">
                    <Label htmlFor="reason">Reason</Label>
                    <Input id="reason" name="reason" maxLength={300} placeholder="Customer complaint, wrong item…" />
                  </div>
                  <Button type="submit" className="min-h-[44px]">
                    Record refund
                  </Button>
                </form>
              ) : (
                <p className="text-sm text-muted-foreground">
                  {order.status === "voided"
                    ? "Voided order — refund nahi ho sakta."
                    : "Poora amount pehle hi refund ho chuka hai."}
                </p>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>{tr("Is order ke refunds")}</CardTitle>
            </CardHeader>
            <CardContent>
              {orderRefunds.length === 0 ? (
                <p className="text-sm text-muted-foreground">{tr("Abhi koi refund nahi.")}</p>
              ) : (
                <ul className="flex flex-col gap-2 text-sm">
                  {orderRefunds.map((row) => (
                    <li key={row.id} className="flex items-start justify-between gap-2 border-b pb-2 last:border-0">
                      <div>
                        <p className="font-medium tabular-nums">{money(Number(row.amount_minor))}</p>
                        <p className="text-xs text-muted-foreground">
                          {row.method_code} · {new Date(row.created_at).toLocaleString("en-PK")}
                        </p>
                        <p className="text-xs">{row.reason}</p>
                        {row.status === "voided" && (
                          <Badge variant="destructive" className="mt-1">
                            voided
                          </Badge>
                        )}
                      </div>
                      {row.status === "completed" && (
                        <form action={voidRefundAction}>
                          <input type="hidden" name="refundId" value={row.id} />
                          <Button type="submit" variant="outline" size="sm" className="min-h-[44px]">
                            {tr("Void")}
                          </Button>
                        </form>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
        </div>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Recent refunds</CardTitle>
        </CardHeader>
        <CardContent>
          {!recent || recent.length === 0 ? (
            <p className="text-sm text-muted-foreground">{tr("Abhi tak koi refund nahi hua.")}</p>
          ) : (
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b text-left text-muted-foreground">
                  <th className="py-1">Order</th>
                  <th className="py-1">{tr("Amount")}</th>
                  <th className="py-1">Method</th>
                  <th className="py-1">Reason</th>
                  <th className="py-1">Status</th>
                </tr>
              </thead>
              <tbody>
                {recent.map((row) => {
                  const orderNumber = (row.orders as { order_number?: number } | null)?.order_number;
                  return (
                    <tr key={row.id as string} className="border-b last:border-0">
                      <td className="py-1">
                        {orderNumber ? (
                          <a className="underline" href={`/admin/refunds?order=${row.order_id}`}>
                            #{orderNumber}
                          </a>
                        ) : (
                          "—"
                        )}
                      </td>
                      <td className="py-1 tabular-nums">{money(Number(row.amount_minor))}</td>
                      <td className="py-1">{row.method_code as string}</td>
                      <td className="py-1 text-xs">{row.reason as string}</td>
                      <td className="py-1">
                        <Badge variant={row.status === "voided" ? "destructive" : "secondary"}>
                          {row.status as string}
                        </Badge>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
