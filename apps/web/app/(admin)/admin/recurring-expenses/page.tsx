import { redirect } from "next/navigation";
import { getTr } from "@/lib/i18n/server";
import { PageIntro } from "@/components/page-intro";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { resolveAdminScope, todayISO } from "@/lib/reports/access";
import { formatMoney } from "@/lib/inventory/format";
import { loadRecurring } from "@/lib/accounting/credits-data";
import {
  categoryLabelKey,
  dueRecurring,
  monthlyTotalMinor,
  paidViaLabelKey,
  RECURRING_CATEGORIES,
  yearlyTotalMinor,
} from "@/lib/expenses/recurring";
import { runRecurringAction, saveRecurringAction, toggleRecurringAction } from "./actions";

export const dynamic = "force-dynamic";

const BASE = "/admin/recurring-expenses";

const ERRORS: Record<string, string> = {
  name: "Naam likhein (1–80 harf).",
  amount: "Raqam zero se zyada likhein.",
  day: "Din 1 se 28 ke darmiyan chunein.",
  category: "Qism chunein.",
  paid_via: "Adaigi ka tareeqa chunein.",
  branch: "Branch nahi mili.",
  missing: "Record nahi mila.",
  not_found: "Record nahi mila.",
  period_locked: "Ye tareekh band period mein hai.",
  failed: "Kaam nahi hua — dobara koshish karein.",
};

const MESSAGES: Record<string, string> = {
  saved: "Recurring kharcha set ho gaya.",
  posted: "Due kharche post ho gaye — Kharcha screen par dekh lein.",
  skipped: "Kuch kharche band period ki wajah se nahi post hue.",
  nothing: "Abhi koi kharcha due nahi.",
  paused: "Recurring band kar diya.",
  resumed: "Recurring dobara chalu.",
};

export default async function RecurringExpensesPage({
  searchParams,
}: {
  searchParams: Promise<{ ok?: string; error?: string }>;
}) {
  const params = await searchParams;
  const tr = await getTr();
  const scope = await resolveAdminScope();
  if (!scope) redirect(`/login?next=${BASE}`);

  const today = todayISO();
  const rows = await loadRecurring(scope.tenantId, scope.branchId);
  const due = dueRecurring(rows, today);

  return (
    <div className="flex flex-col gap-4">
      <PageIntro icon="repeat" title={tr("Recurring kharche")} hint={tr("Kiraya, bijli, salary — har mahine khud")} />

      {params.ok && MESSAGES[params.ok] && (
        <p role="status" className="rounded-md bg-secondary p-3 text-sm">
          {tr(MESSAGES[params.ok])}
        </p>
      )}

      {params.error && ERRORS[params.error] && (
        <p role="alert" className="rounded-md bg-destructive/10 p-3 text-sm text-destructive">
          {tr(ERRORS[params.error])}
        </p>
      )}

      <div className="grid gap-3 sm:grid-cols-3">
        <Card>
          <CardHeader>
            <CardTitle className="text-sm font-medium text-muted-foreground">{tr("Mahine ka total")}</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="font-heading text-2xl font-semibold tabular-nums">{formatMoney(monthlyTotalMinor(rows), 0)}</p>
            <p className="text-xs text-muted-foreground">{tr("active recurring kharche")}</p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="text-sm font-medium text-muted-foreground">{tr("Saal ka total")}</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="font-heading text-2xl font-semibold tabular-nums">{formatMoney(yearlyTotalMinor(rows), 0)}</p>
            <p className="text-xs text-muted-foreground">{tr("barah mahine ka andaza")}</p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="text-sm font-medium text-muted-foreground">{tr("Aaj due")}</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="font-heading text-2xl font-semibold tabular-nums">{due.length}</p>
            <form action={runRecurringAction}>
              <Button type="submit" variant="outline" className="mt-2 min-h-[36px]">
                {tr("Ab post karein")}
              </Button>
            </form>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-sm font-medium">{tr("Naya recurring kharcha")}</CardTitle>
        </CardHeader>
        <CardContent>
          <form action={saveRecurringAction} className="grid gap-3 sm:grid-cols-2">
            <div>
              <Label htmlFor="name">{tr("Naam")}</Label>
              <Input id="name" name="name" required maxLength={80} placeholder={tr("Dukan ka kiraya")} className="mt-1" />
            </div>

            <div>
              <Label htmlFor="category">{tr("Qism")}</Label>
              <select
                id="category"
                name="category"
                defaultValue="rent"
                className="mt-1 h-11 w-full rounded-md border bg-background px-3 text-sm"
              >
                {RECURRING_CATEGORIES.map((category) => (
                  <option key={category} value={category}>
                    {tr(categoryLabelKey(category))}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <Label htmlFor="amount">{tr("Raqam")}</Label>
              <Input id="amount" name="amount" type="number" min="1" step="0.01" required className="mt-1" />
            </div>

            <div>
              <Label htmlFor="dayOfMonth">{tr("Mahine ka din")}</Label>
              <Input
                id="dayOfMonth"
                name="dayOfMonth"
                type="number"
                min="1"
                max="28"
                defaultValue="1"
                className="mt-1"
              />
            </div>

            <div>
              <Label htmlFor="paidVia">{tr("Adaigi")}</Label>
              <select
                id="paidVia"
                name="paidVia"
                defaultValue="cash"
                className="mt-1 h-11 w-full rounded-md border bg-background px-3 text-sm"
              >
                <option value="cash">{tr("Cash")}</option>
                <option value="bank">{tr("Bank")}</option>
                <option value="wallet">{tr("Wallet")}</option>
                <option value="other">{tr("Other")}</option>
              </select>
            </div>

            <div>
              <Label htmlFor="vendor">{tr("Vendor")}</Label>
              <Input id="vendor" name="vendor" maxLength={120} className="mt-1" />
            </div>

            <div className="sm:col-span-2">
              <Button type="submit" className="min-h-[44px]">
                {tr("Save karein")}
              </Button>
              <p className="mt-1 text-xs text-muted-foreground">
                {tr("Aik dafa set karein — har mahine usi din kharcha khud ban jata hai.")}
              </p>
            </div>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-sm font-medium">{tr("Set kharche")}</CardTitle>
        </CardHeader>
        <CardContent>
          {rows.length === 0 ? (
            <p className="text-sm text-muted-foreground">{tr("Abhi kuch set nahi.")}</p>
          ) : (
            <ul className="flex flex-col gap-2">
              {rows.map((row) => (
                <li key={row.id} className="flex flex-wrap items-center justify-between gap-2 rounded-md border p-2">
                  <div>
                    <p className="flex flex-wrap items-center gap-2 text-sm font-medium">
                      {row.name}
                      <Badge variant={row.isActive ? "secondary" : "outline"}>
                        {row.isActive ? tr("Chalu") : tr("Band")}
                      </Badge>
                      <span className="tabular-nums">{formatMoney(row.amountMinor, 0)}</span>
                      {row.due && row.isActive && <Badge variant="destructive">{tr("Due")}</Badge>}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {tr(categoryLabelKey(row.category))} · {tr(paidViaLabelKey(row.paidVia))} ·{" "}
                      {tr("har mahine")} {row.dayOfMonth} · {tr("agla")} {row.nextRunOn}
                      {row.lastPostedOn ? ` · ${tr("aakhri")} ${row.lastPostedOn}` : ""}
                      {row.vendor ? ` · ${row.vendor}` : ""}
                    </p>
                  </div>

                  <form action={toggleRecurringAction}>
                    <input type="hidden" name="id" value={row.id} />
                    <Button type="submit" variant="outline" className="min-h-[36px]">
                      {row.isActive ? tr("Band karein") : tr("Chalu karein")}
                    </Button>
                  </form>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
