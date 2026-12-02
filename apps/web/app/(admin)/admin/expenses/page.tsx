import { redirect } from "next/navigation";
import { getTr } from "@/lib/i18n/server";
import { PageIntro } from "@/components/page-intro";
import { resolveAdminScope } from "@/lib/reports/access";
import { formatMoney } from "@/lib/inventory/format";
import { EXPENSE_CATEGORIES, PAID_VIA, categoryLabel, paidViaLabel } from "@/lib/expenses/constants";
import { clampRange, periodLabel, todayISO } from "@/lib/expenses/format";
import { expensesTotal, loadExpenses } from "@/lib/expenses/data";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { createExpenseAction, voidExpenseAction } from "./actions";

export const dynamic = "force-dynamic";

const MESSAGES: Record<string, string> = {
  created: "Kharcha save ho gaya.",
  voided: "Entry void ho gayi — hisaab se nikal gayi, record bacha hua hai.",
};

const ERRORS: Record<string, string> = {
  "no-tenant": "Tenant resolve nahi hua.",
  invalid: "Form ki values theek nahi thin.",
  "invalid-category": "Category theek chunein.",
  "invalid-amount": "Amount positive number mein likhein (jaise 1250.50).",
  "future-date": "Aane wali tareekh ki entry nahi ho sakti.",
  "create-failed": "Kharcha save nahi hua.",
  "void-invalid": "Void ke liye wajah likhna zaroori hai (3 harf se zyada).",
  "not-found": "Ye entry nahi mili.",
  "void-failed": "Void nahi ho saka.",
};

export default async function ExpensesPage({
  searchParams,
}: {
  searchParams: Promise<{ from?: string; to?: string; ok?: string; error?: string }>;
}) {
  const params = await searchParams;
  const tr = await getTr();
  const scope = await resolveAdminScope();
  if (!scope) redirect("/login?next=/admin/expenses");

  const today = todayISO();
  const range = clampRange({ from: params.from, to: params.to }, today);
  const rows = await loadExpenses(scope.tenantId, scope.branchId, range);
  const total = expensesTotal(rows);
  const postedCount = rows.filter((row) => row.status === "posted").length;
  const periodQuery = `from=${range.from}&to=${range.to}`;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <PageIntro icon="receipt" title={tr("Kharcha")} hint={tr("Kiraya, bijli, tankha wagaira")} />
        </div>
        <div className="flex flex-wrap gap-2">
          <a href={`/admin/pnl?${periodQuery}`} className="rounded-md border border-input px-3 py-2 text-sm hover:bg-muted">
            {tr("P&L dekhein →")}
          </a>
          <a
            href="/api/admin/export?entity=expenses&format=csv"
            className="rounded-md border border-input px-3 py-2 text-sm hover:bg-muted"
          >
            {tr("CSV export")}
          </a>
        </div>
      </div>

      {params.ok && MESSAGES[params.ok] && (
        <div className="rounded-md border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-sm">
          {tr(MESSAGES[params.ok])}
        </div>
      )}
      {params.error && (
        <div className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm">
          {tr(ERRORS[params.error] ?? "Kuch ghalat hua.")}
        </div>
      )}

      <Card>
        <CardHeader>
          <CardTitle>
            {tr("Naya kharcha")}
            <span className="ml-2 text-sm font-normal text-muted-foreground">
              {scope.branchName} · {periodLabel(range)}
            </span>
          </CardTitle>
        </CardHeader>
        <CardContent>
          <form action={createExpenseAction} className="grid gap-3 sm:grid-cols-2">
            <input type="hidden" name="periodFrom" value={range.from} />
            <input type="hidden" name="periodTo" value={range.to} />
            <div>
              <Label htmlFor="category">{tr("Category")}</Label>
              <select
                id="category"
                name="category"
                defaultValue="utilities"
                className="mt-1 h-11 w-full rounded-md border border-input bg-card px-3 text-sm"
              >
                {EXPENSE_CATEGORIES.map((category) => (
                  <option key={category.key} value={category.key}>
                    {tr(category.label)}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <Label htmlFor="amount">{tr("Amount (Rs)")}</Label>
              <Input id="amount" name="amount" inputMode="decimal" placeholder="1250.50" required className="mt-1" />
            </div>
            <div>
              <Label htmlFor="spentOn">{tr("Tareekh")}</Label>
              <Input id="spentOn" name="spentOn" type="date" defaultValue={today} max={today} className="mt-1" />
            </div>
            <div>
              <Label htmlFor="paidVia">{tr("Kis se diya?")}</Label>
              <select
                id="paidVia"
                name="paidVia"
                defaultValue="cash"
                className="mt-1 h-11 w-full rounded-md border border-input bg-card px-3 text-sm"
              >
                {PAID_VIA.map((item) => (
                  <option key={item.key} value={item.key}>
                    {tr(item.label)}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <Label htmlFor="vendor">{tr("Kisko diya (optional)")}</Label>
              <Input id="vendor" name="vendor" placeholder="K-Electric" maxLength={120} className="mt-1" />
            </div>
            <div>
              <Label htmlFor="note">Note (optional)</Label>
              <Input id="note" name="note" placeholder={tr("November ka bill")} maxLength={300} className="mt-1" />
            </div>
            <div className="sm:col-span-2">
              <Button type="submit">{tr("Kharcha save karein")}</Button>
            </div>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>
            {periodLabel(range)}
            <span className="ml-2 text-sm font-normal text-muted-foreground">
              {tr("{n} entry(s) · total {amount}", { n: postedCount, amount: formatMoney(total) })}
            </span>
          </CardTitle>
        </CardHeader>
        <CardContent>
          {rows.length === 0 ? (
            <p className="text-sm text-muted-foreground">Is period mein koi kharcha nahi likha gaya.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="text-left text-muted-foreground">
                  <tr>
                    <th className="py-2 pr-3">Tareekh</th>
                    <th className="py-2 pr-3">{tr("Category")}</th>
                    <th className="py-2 pr-3">{tr("Detail")}</th>
                    <th className="py-2 pr-3">{tr("Diya")}</th>
                    <th className="py-2 pr-3 text-right">Amount</th>
                    <th className="py-2 pr-3">{tr("Halat")}</th>
                    <th className="py-2" />
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => (
                    <tr key={row.id} className="border-t align-top">
                      <td className="py-2 pr-3 tabular-nums">{row.spentOn}</td>
                      <td className="py-2 pr-3">{tr(categoryLabel(row.category))}</td>
                      <td className="py-2 pr-3 text-muted-foreground">
                        {[row.vendor, row.note].filter(Boolean).join(" · ") || "—"}
                        {row.status === "voided" && row.voidReason && (
                          <span className="block text-xs">void: {row.voidReason}</span>
                        )}
                      </td>
                      <td className="py-2 pr-3 text-xs text-muted-foreground">{tr(paidViaLabel(row.paidVia))}</td>
                      <td
                        className={`py-2 pr-3 text-right tabular-nums ${
                          row.status === "voided" ? "line-through text-muted-foreground" : ""
                        }`}
                      >
                        {formatMoney(row.amountMinor)}
                      </td>
                      <td className="py-2 pr-3">
                        <Badge variant={row.status === "voided" ? "outline" : "default"}>{row.status}</Badge>
                      </td>
                      <td className="py-2">
                        {row.status === "posted" && (
                          <form action={voidExpenseAction} className="flex items-center gap-1">
                            <input type="hidden" name="expenseId" value={row.id} />
                            <input type="hidden" name="periodFrom" value={range.from} />
                            <input type="hidden" name="periodTo" value={range.to} />
                            <Input
                              name="reason"
                              placeholder={tr("wajah (3+ harf)")}
                              maxLength={300}
                              required
                              className="h-8 w-40 text-xs"
                            />
                            <Button type="submit" variant="outline" className="h-8 px-2 text-xs">
                              {tr("Void")}
                            </Button>
                          </form>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <p className="mt-3 text-xs text-muted-foreground">
            {tr("Entry delete nahi hoti — ghalti ho to void karein (wajah ke saath). Voided entry hisaab se nikal jati hai magar record rehta hai.")}
          </p>
        </CardContent>
      </Card>

      <form action="/admin/expenses" className="flex flex-wrap items-end gap-2">
        <div>
          <Label htmlFor="from" className="text-xs">
            {tr("Se")}
          </Label>
          <Input id="from" name="from" type="date" defaultValue={range.from} className="mt-1 h-10" />
        </div>
        <div>
          <Label htmlFor="to" className="text-xs">
            {tr("Tak")}
          </Label>
          <Input id="to" name="to" type="date" defaultValue={range.to} className="mt-1 h-10" />
        </div>
        <Button type="submit" variant="outline" className="h-10">
          {tr("Period badlein")}
        </Button>
      </form>
    </div>
  );
}
