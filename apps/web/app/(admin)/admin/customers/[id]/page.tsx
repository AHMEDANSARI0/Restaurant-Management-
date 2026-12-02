import { getTr } from "@/lib/i18n/server";
import { PageIntro } from "@/components/page-intro";
import { notFound, redirect } from "next/navigation";
import { resolveAdminScope } from "@/lib/reports/access";
import { loadCustomerProfile, loadLoyaltyConfig } from "@/lib/crm/data";
import {
  formatPhone,
  formatPoints,
  pointsToMoneyMinor,
  voucherStatusLabel,
} from "@/lib/crm/format";
import { formatMoney } from "@/lib/inventory/format";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Icon } from "@/components/icons";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { pointsAction, saveCustomerAction } from "../actions";

export const dynamic = "force-dynamic";

const MESSAGES: Record<string, string> = {
  saved: "Customer save ho gaya.",
  adjusted: "Points adjust ho gaye.",
  redeemed: "Voucher ban gaya",
};

const ERRORS: Record<string, string> = {
  "invalid-points": "Points ki value theek likhein (0 nahi).",
  "below-minimum": "Itne points redeem nahi ho sakte — minimum se kam hain.",
  "redeem-failed": "Redeem nahi hua (points kam hain?).",
  "adjust-failed": "Points adjust nahi hue — balance zero se neeche nahi ja sakta.",
  "save-failed": "Customer save nahi hua.",
};

const LEDGER_LABELS: Record<string, string> = {
  earn: "Order se mila",
  redeem: "Voucher banaya",
  adjust: "Adjustment",
  bonus: "Bonus",
};

export default async function CustomerPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ ok?: string; error?: string; code?: string }>;
}) {
  const tr = await getTr();
  const { id } = await params;
  const { ok, error, code } = await searchParams;
  const scope = await resolveAdminScope();
  if (!scope) redirect(`/login?next=/admin/customers/${id}`);

  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();

  const [profile, config] = await Promise.all([loadCustomerProfile(id), loadLoyaltyConfig(scope.tenantId)]);
  if (!profile) notFound();

  const { customer } = profile;
  const redeemable = Math.floor(customer.points / Math.max(config.minRedeemPoints, 1)) * config.minRedeemPoints;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <PageIntro
            icon="users"
            title={customer.name || tr("Guest")}
            hint={tr("Kaun kitni dafa aaya, kitna kharch kiya")}
          />
          <p className="text-sm text-muted-foreground">
            {formatPhone(customer.phone)} · {customer.ordersCount} orders · {formatMoney(customer.lifetimeSpendMinor)}{" "}
            lifetime
          </p>
        </div>
        <a href="/admin/customers" className="rounded-md border border-input px-3 py-2 text-sm hover:bg-muted">
          {tr("← Sab customers")}
        </a>
      </div>

      {ok && (
        <div className="rounded-md border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-sm">
          {tr(MESSAGES[ok] ?? "Save ho gaya.")}
          {ok === "redeemed" && code && (
            <span className="ml-2 font-mono font-semibold">{code}</span>
          )}
          {ok === "redeemed" && (
            <span className="ml-2 text-muted-foreground">{tr("— POS par discount code ki jagah ye code lagayein.")}</span>
          )}
        </div>
      )}
      {error && (
        <div className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm">
          {tr(ERRORS[error] ?? "Kuch ghalat hua.")}
        </div>
      )}

      <div className="grid gap-3 sm:grid-cols-3">
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">Points</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-2xl font-semibold tabular-nums">{formatPoints(customer.points)}</p>
            <p className="text-xs text-muted-foreground">
              Value {formatMoney(pointsToMoneyMinor(customer.points, config.pointValueMinor))}
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">Marketing consent</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-sm">
              <span className="inline-flex items-center gap-1.5">
                <Icon
                  name={customer.isOptedIn ? "check-circle" : "ban"}
                  className={`size-4 ${customer.isOptedIn ? "text-emerald-600" : "text-destructive"}`}
                />
                {customer.isOptedIn
                  ? tr("Opted in — offers bhej sakte hain")
                  : tr("Opted out — offers nahi bhejein")}
              </span>
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">Vouchers</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-2xl font-semibold tabular-nums">
              {profile.vouchers.filter((voucher) => voucher.status === "active").length}
            </p>
            <p className="text-xs text-muted-foreground">active</p>
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Customer details</CardTitle>
          </CardHeader>
          <CardContent>
            <form action={saveCustomerAction} className="grid gap-3">
              <input type="hidden" name="customerId" value={customer.id} />

              <div>
                <Label htmlFor="name">Name</Label>
                <Input id="name" name="name" defaultValue={customer.name ?? ""} className="mt-1" />
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <Label htmlFor="email">Email</Label>
                  <Input id="email" name="email" type="email" defaultValue={customer.email ?? ""} className="mt-1" />
                </div>
                <div>
                  <Label htmlFor="birthday">Birthday</Label>
                  <Input id="birthday" name="birthday" type="date" defaultValue={customer.birthday ?? ""} className="mt-1" />
                </div>
              </div>

              <div>
                <Label htmlFor="tags">{tr("Tags (comma se alag)")}</Label>
                <Input id="tags" name="tags" defaultValue={customer.tags.join(", ")} placeholder="vip, family" className="mt-1" />
              </div>

              <div>
                <Label htmlFor="notes">Notes</Label>
                <Input id="notes" name="notes" defaultValue={customer.notes ?? ""} placeholder={tr("mirchi kam, regular customer…")} className="mt-1" />
              </div>

              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" name="optedIn" defaultChecked={customer.isOptedIn} className="h-4 w-4" />
                {tr("Marketing messages ke liye consent hai")}
              </label>

              <Button type="submit">{tr("Save karein")}</Button>
            </form>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Points</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-4">
            <form action={pointsAction} className="grid gap-2">
              <input type="hidden" name="customerId" value={customer.id} />
              <input type="hidden" name="intent" value="redeem" />
              <Label htmlFor="redeem-points" className="text-sm">
                Voucher banayein ({config.minRedeemPoints} points = {formatMoney(pointsToMoneyMinor(config.minRedeemPoints, config.pointValueMinor))})
              </Label>
              <div className="flex gap-2">
                <Input
                  id="redeem-points"
                  name="points"
                  type="number"
                  min={config.minRedeemPoints}
                  step={config.minRedeemPoints}
                  defaultValue={redeemable >= config.minRedeemPoints ? redeemable : ""}
                  className="w-32"
                />
                <Button type="submit" variant="outline" disabled={customer.points < config.minRedeemPoints}>
                  Redeem
                </Button>
              </div>
            </form>

            <form action={pointsAction} className="grid gap-2 border-t pt-3">
              <input type="hidden" name="customerId" value={customer.id} />
              <input type="hidden" name="intent" value="adjust" />
              <Label htmlFor="adjust-points" className="text-sm">
                Manual adjust (+ ya -)
              </Label>
              <div className="flex gap-2">
                <Input id="adjust-points" name="points" type="number" placeholder="50 ya -50" className="w-32" />
                <Input name="note" placeholder={tr("wajah")} className="flex-1" />
                <Button type="submit" variant="outline">
                  Adjust
                </Button>
              </div>
            </form>

            <div className="border-t pt-3">
              <p className="mb-2 text-sm font-medium">Aakhri points entries</p>
              <ul className="flex flex-col gap-1 text-sm">
                {profile.pointsLedger.slice(0, 6).map((row) => (
                  <li key={row.id} className="flex justify-between border-b pb-1 last:border-0">
                    <span className="text-muted-foreground">
                      {LEDGER_LABELS[row.kind] ?? row.kind}
                      {row.note ? ` · ${row.note}` : ""}
                    </span>
                    <span className={`tabular-nums ${row.points > 0 ? "text-emerald-600" : "text-destructive"}`}>
                      {row.points > 0 ? "+" : ""}
                      {row.points}
                    </span>
                  </li>
                ))}
                {profile.pointsLedger.length === 0 && <li className="text-muted-foreground">{tr("Abhi koi entry nahi.")}</li>}
              </ul>
            </div>
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Order history</CardTitle>
          </CardHeader>
          <CardContent>
            {profile.orders.length === 0 ? (
              <p className="text-sm text-muted-foreground">{tr("Abhi koi order nahi.")}</p>
            ) : (
              <ul className="flex flex-col gap-2 text-sm">
                {profile.orders.map((order) => (
                  <li key={order.orderId} className="flex items-center justify-between border-b pb-1 last:border-0">
                    <span>
                      #{order.orderNumber}
                      <span className="text-muted-foreground"> · {order.businessDate} · {order.source}</span>
                    </span>
                    <span className="flex items-center gap-2">
                      <Badge variant={order.status === "voided" ? "destructive" : "outline"}>{order.status}</Badge>
                      <span className="tabular-nums">{formatMoney(order.totalMinor)}</span>
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Vouchers</CardTitle>
          </CardHeader>
          <CardContent>
            {profile.vouchers.length === 0 ? (
              <p className="text-sm text-muted-foreground">{tr("Abhi koi voucher nahi — points redeem karke banayein.")}</p>
            ) : (
              <ul className="flex flex-col gap-2 text-sm">
                {profile.vouchers.map((voucher) => (
                  <li key={voucher.id} className="flex items-center justify-between border-b pb-1 last:border-0">
                    <span className="font-mono text-xs">{voucher.code}</span>
                    <span className="flex items-center gap-2">
                      <span className="tabular-nums">{formatMoney(voucher.amountMinor)}</span>
                      <Badge variant={voucher.status === "active" ? "secondary" : "outline"}>
                        {voucherStatusLabel(voucher.status, tr)}
                      </Badge>
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
