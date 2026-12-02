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
import { createDiscountAction, toggleDiscountAction } from "./actions";

export const dynamic = "force-dynamic";

const ERROR_TEXT: Record<string, string> = {
  "no-tenant": "Tenant subdomain se kholna zaroori hai (e.g. demo.localhost:3000).",
  "invalid-input": "Form ki values theek nahi hain.",
  "invalid-code": "Code 2–32 characters: A-Z, 0-9, - ya _.",
  "invalid-value": "Value sahi nahi (percent 1-100 ya amount > 0).",
  "duplicate-code": "Ye code pehle se mojood hai.",
  "create-failed": "Coupon save nahi hua.",
  "toggle-failed": "Status change nahi hua.",
};

type DiscountRow = {
  id: string;
  code: string;
  name: string;
  kind: "percent" | "amount";
  value_bps: number | null;
  value_minor: number | null;
  max_discount_minor: number | null;
  min_order_minor: number;
  max_uses: number | null;
  uses_count: number;
  is_active: boolean;
  starts_at: string | null;
  ends_at: string | null;
};

export default async function DiscountsPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; created?: string; toggled?: string }>;
}) {
  const params = await searchParams;
  const tr = await getTr();
  const scope = await resolveAdminScope();

  if (!scope) {
    return (
      <div className="flex flex-col gap-4">
        <PageIntro icon="tag" title={tr("Discounts")} hint={tr("Coupon aur chhoot ke code")} />
        <p className="text-sm text-muted-foreground">{ERROR_TEXT["no-tenant"]}</p>
      </div>
    );
  }

  const admin = createAdminClient();
  const currency = CURRENCIES.PKR;
  const money = (minor: number) =>
    formatMoney(minor, { currency, displayDecimals: 0, locale: "en-PK" });

  const { data: rows } = await admin
    .from("discounts")
    .select(
      "id, code, name, kind, value_bps, value_minor, max_discount_minor, min_order_minor, max_uses, uses_count, is_active, starts_at, ends_at",
    )
    .eq("tenant_id", scope.tenantId)
    .order("created_at", { ascending: false });

  const { data: usage } = await admin.rpc("discount_usage", {
    p_tenant: scope.tenantId,
    p_limit: 50,
  });

  const discounts = (rows ?? []) as DiscountRow[];
  const usageByCode = new Map<string, { redemptions: number; amount_minor: number }>();
  for (const row of (usage ?? []) as { code: string; redemptions: number; amount_minor: number }[]) {
    usageByCode.set(row.code, { redemptions: row.redemptions, amount_minor: row.amount_minor });
  }

  const now = Date.now();
  const status = (row: DiscountRow): { label: string; tone: "default" | "secondary" | "destructive" } => {
    if (!row.is_active) return { label: "off", tone: "secondary" };
    if (row.starts_at && Date.parse(row.starts_at) > now) return { label: "scheduled", tone: "secondary" };
    if (row.ends_at && Date.parse(row.ends_at) < now) return { label: "expired", tone: "destructive" };
    if (row.max_uses !== null && row.uses_count >= row.max_uses) return { label: "used up", tone: "destructive" };
    return { label: "active", tone: "default" };
  };

  return (
    <div className="flex flex-col gap-4">
      <PageIntro icon="tag" title={tr("Discounts")} hint={tr("Coupon aur chhoot ke code")} />

      {params.error && (
        <p role="alert" className="rounded-md bg-destructive/10 p-3 text-sm text-destructive">
          {tr(ERROR_TEXT[params.error] ?? "Kuch ghalat ho gaya.")}
        </p>
      )}
      {params.created === "1" && (
        <p role="status" className="rounded-md bg-secondary p-3 text-sm">
          {tr("Coupon ban gaya — POS par code likh kar use ho sakta hai.")}
        </p>
      )}
      {params.toggled === "1" && (
        <p role="status" className="rounded-md bg-secondary p-3 text-sm">
          {tr("Coupon ka status update ho gaya.")}
        </p>
      )}

      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>Coupons</CardTitle>
          </CardHeader>
          <CardContent>
            {discounts.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                {tr("Abhi koi coupon nahi. Right side se naya banayein.")}
              </p>
            ) : (
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b text-left text-muted-foreground">
                    <th className="py-1">Code</th>
                    <th className="py-1">Offer</th>
                    <th className="py-1 text-right">Min order</th>
                    <th className="py-1 text-right">Uses</th>
                    <th className="py-1 text-right">Discount</th>
                    <th className="py-1">Status</th>
                    <th className="py-1" />
                  </tr>
                </thead>
                <tbody>
                  {discounts.map((row) => {
                    const state = status(row);
                    const used = usageByCode.get(row.code);
                    return (
                      <tr key={row.id} className="border-b last:border-0">
                        <td className="py-1 font-medium">{row.code}</td>
                        <td className="py-1">
                          {row.kind === "percent"
                            ? `${((row.value_bps ?? 0) / 100).toFixed((row.value_bps ?? 0) % 100 === 0 ? 0 : 2)}% off`
                            : `${money(row.value_minor ?? 0)} off`}
                          {row.max_discount_minor ? (
                            <span className="text-muted-foreground"> (max {money(row.max_discount_minor)})</span>
                          ) : null}
                          <p className="text-xs text-muted-foreground">{row.name}</p>
                        </td>
                        <td className="py-1 text-right tabular-nums">
                          {row.min_order_minor > 0 ? money(row.min_order_minor) : "—"}
                        </td>
                        <td className="py-1 text-right tabular-nums">
                          {row.uses_count}
                          {row.max_uses !== null ? ` / ${row.max_uses}` : ""}
                        </td>
                        <td className="py-1 text-right tabular-nums">
                          {used ? money(used.amount_minor) : "—"}
                        </td>
                        <td className="py-1">
                          <Badge variant={state.tone}>{state.label}</Badge>
                        </td>
                        <td className="py-1 text-right">
                          <form action={toggleDiscountAction}>
                            <input type="hidden" name="discountId" value={row.id} />
                            <input type="hidden" name="next" value={row.is_active ? "false" : "true"} />
                            <Button type="submit" variant="outline" size="sm" className="min-h-[36px]">
                              {row.is_active ? "Stop" : "Start"}
                            </Button>
                          </form>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>{tr("Naya coupon")}</CardTitle>
          </CardHeader>
          <CardContent>
            <form action={createDiscountAction} className="flex flex-col gap-2">
              <div className="flex flex-col gap-1">
                <Label htmlFor="code">Code</Label>
                <Input id="code" name="code" placeholder="EID10" maxLength={32} required />
              </div>
              <div className="flex flex-col gap-1">
                <Label htmlFor="name">Naam (internal)</Label>
                <Input id="name" name="name" placeholder="Eid special" maxLength={80} required />
              </div>
              <div className="flex flex-col gap-1">
                <Label htmlFor="kind">Type</Label>
                <select
                  id="kind"
                  name="kind"
                  defaultValue="percent"
                  className="min-h-[44px] rounded-md border border-input bg-card px-3 text-sm"
                >
                  <option value="percent">Percent %</option>
                  <option value="amount">Fixed amount</option>
                </select>
              </div>
              <div className="flex flex-col gap-1">
                <Label htmlFor="value">Value</Label>
                <Input id="value" name="value" inputMode="decimal" placeholder="10" required />
              </div>
              <div className="flex flex-col gap-1">
                <Label htmlFor="minOrder">Minimum order (optional)</Label>
                <Input id="minOrder" name="minOrder" inputMode="decimal" placeholder="500" />
              </div>
              <div className="flex flex-col gap-1">
                <Label htmlFor="maxDiscount">Max discount cap (optional)</Label>
                <Input id="maxDiscount" name="maxDiscount" inputMode="decimal" placeholder="500" />
              </div>
              <div className="flex flex-col gap-1">
                <Label htmlFor="maxUses">Max uses (optional)</Label>
                <Input id="maxUses" name="maxUses" inputMode="numeric" placeholder="100" />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div className="flex flex-col gap-1">
                  <Label htmlFor="startsAt">Start</Label>
                  <Input id="startsAt" name="startsAt" type="datetime-local" />
                </div>
                <div className="flex flex-col gap-1">
                  <Label htmlFor="endsAt">End</Label>
                  <Input id="endsAt" name="endsAt" type="datetime-local" />
                </div>
              </div>
              <Button type="submit" className="min-h-[44px]">
                Create coupon
              </Button>
              <p className="text-xs text-muted-foreground">
                {tr("Discount cashier ke POS par code daal kar lagega — amount DB par dobara check hota hai.")}
              </p>
            </form>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
