import { redirect } from "next/navigation";
import { getTr } from "@/lib/i18n/server";
import { PageIntro } from "@/components/page-intro";
import { resolveAdminScope } from "@/lib/reports/access";
import { formatMoney } from "@/lib/inventory/format";
import { todayISO } from "@/lib/expenses/format";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { listSupplierOptions, loadBills } from "@/lib/payables/data";
import {
  AGING_BUCKETS,
  agingTotals,
  billStatus,
  bucketLabelKey,
  canPay,
  canVoid,
  daysLate,
  remainingMinor,
  sortBills,
  statusLabelKey,
  supplierRows,
  type AgingBucket,
  type BillLike,
} from "@/lib/payables/payables";
import { payBillAction, saveBillAction, voidBillAction } from "./actions";

export const dynamic = "force-dynamic";

const BASE = "/admin/payables";

const MESSAGES: Record<string, string> = {
  bill_saved: "Bill save ho gaya.",
  exists: "Ye bill number pehle se mojood hai — dobara nahi likha gaya.",
  payment_saved: "Adaigi save ho gayi.",
  bill_paid: "Bill poora ada ho gaya.",
  bill_voided: "Bill void ho gaya — hisaab se nikal gaya, record bacha hua hai.",
};

const ERRORS: Record<string, string> = {
  supplier_missing: "Supplier chunein.",
  bill_number: "Bill number likhein.",
  amount: "Amount positive likhein (jaise 12500 ya 12500.50).",
  due_before_bill: "Due date bill ki tareekh se pehle nahi ho sakti.",
  future: "Aane wali tareekh ki entry nahi ho sakti.",
  overpay: "Baqi raqam se zyada adaigi nahi ho sakti.",
  paid: "Ye bill pehle hi poora ada hai.",
  void: "Void bill par adaigi nahi ho sakti.",
  has_payments: "Jis bill ka paisa de diya gaya ho wo void nahi hota.",
  already_void: "Ye bill pehle hi void hai.",
  reason: "Wajah likhein (3 harf se zyada).",
  bill_missing: "Bill nahi mila.",
  failed: "Kaam nahi hua — dobara koshish karein.",
};

const METHODS: { code: string; label: string }[] = [
  { code: "cash", label: "Cash" },
  { code: "bank", label: "Bank transfer" },
  { code: "card", label: "Card" },
  { code: "wallet", label: "Wallet" },
  { code: "other", label: "Other" },
];

function bucketAmount(label: AgingBucket, bills: readonly BillLike[], today: string): number {
  const totals = agingTotals(bills, today);
  if (label === "current") return totals.currentMinor;
  if (label === "d1_30") return totals.d1_30Minor;
  if (label === "d31_60") return totals.d31_60Minor;
  if (label === "d61_90") return totals.d61_90Minor;
  return totals.d90PlusMinor;
}

export default async function PayablesPage({
  searchParams,
}: {
  searchParams: Promise<{ ok?: string; error?: string; supplier?: string }>;
}) {
  const params = await searchParams;
  const tr = await getTr();
  const scope = await resolveAdminScope();
  if (!scope) redirect(`/login?next=${BASE}`);

  const today = todayISO();
  const supplierFilter = params.supplier && params.supplier !== "all" ? params.supplier : null;
  const [suppliers, bills] = await Promise.all([
    listSupplierOptions(scope.tenantId),
    loadBills(scope.tenantId, scope.branchId, { supplierId: supplierFilter }),
  ]);

  const totals = agingTotals(bills, today);
  const suppliersDue = supplierRows(bills, today);
  const ordered = sortBills(bills, today);
  const openBills = ordered.filter((bill) => billStatus(bill) !== "void");

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <PageIntro icon="wallet" title={tr("Payables")} hint={tr("Supplier ko kitna dena hai, kab tak")} />
        </div>
        <div className="flex flex-wrap gap-2">
          <a
            href={`/admin/pnl?from=${today.slice(0, 8)}01&to=${today}`}
            className="rounded-md border border-input px-3 py-2 text-sm hover:bg-muted"
          >
            {tr("P&L dekhein →")}
          </a>
          <a href="/admin/expenses" className="rounded-md border border-input px-3 py-2 text-sm hover:bg-muted">
            {tr("Kharcha")}
          </a>
        </div>
      </div>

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

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Card>
          <CardHeader>
            <CardTitle className="text-sm font-medium text-muted-foreground">{tr("Total due")}</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="font-heading text-2xl font-semibold tabular-nums">{formatMoney(totals.totalMinor)}</p>
            <p className="text-xs text-muted-foreground">
              {openBills.length} {tr("bills")}
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="text-sm font-medium text-muted-foreground">{tr("Overdue")}</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="font-heading text-2xl font-semibold tabular-nums text-destructive">
              {formatMoney(totals.overdueMinor)}
            </p>
            <p className="text-xs text-muted-foreground">{tr("due date guzar chuki")}</p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="text-sm font-medium text-muted-foreground">{tr("Suppliers")}</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="font-heading text-2xl font-semibold tabular-nums">{suppliersDue.length}</p>
            <p className="text-xs text-muted-foreground">{tr("jinka paisa baqi hai")}</p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="text-sm font-medium text-muted-foreground">{tr("Paid this month")}</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="font-heading text-2xl font-semibold tabular-nums">
              {formatMoney(
                bills
                  .filter((bill) => bill.status === "paid")
                  .reduce((sum, bill) => sum + bill.paidMinor, 0),
              )}
            </p>
            <p className="text-xs text-muted-foreground">{tr("poora ada ho chuka")}</p>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-sm font-medium text-muted-foreground">{tr("Ageing")}</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
            {AGING_BUCKETS.map((bucket) => (
              <div key={bucket} className="rounded-md border p-2">
                <p className="text-xs text-muted-foreground">{tr(bucketLabelKey(bucket))}</p>
                <p
                  className={`font-heading text-base font-semibold tabular-nums ${
                    bucket === "current" ? "" : "text-destructive"
                  }`}
                >
                  {formatMoney(bucketAmount(bucket, bills, today))}
                </p>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>

      <div className="grid gap-4 lg:grid-cols-[1.4fr_1fr]">
        <Card>
          <CardHeader>
            <CardTitle className="text-sm font-medium">{tr("Suppliers ka hisaab")}</CardTitle>
          </CardHeader>
          <CardContent>
            {suppliersDue.length === 0 ? (
              <p className="text-sm text-muted-foreground">{tr("Kisi supplier ka paisa baqi nahi.")}</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="text-xs uppercase tracking-wide text-muted-foreground">
                    <tr>
                      <th className="py-2 text-left">{tr("Supplier")}</th>
                      <th className="py-2 text-right">{tr("Bills")}</th>
                      <th className="py-2 text-right">{tr("Due")}</th>
                      <th className="py-2 text-right">{tr("Late")}</th>
                      <th className="py-2" />
                    </tr>
                  </thead>
                  <tbody>
                    {suppliersDue.map((row) => (
                      <tr key={row.supplierId} className="border-t">
                        <td className="py-2">{row.supplierName}</td>
                        <td className="py-2 text-right tabular-nums">{row.bills}</td>
                        <td className="py-2 text-right tabular-nums">{formatMoney(row.dueMinor)}</td>
                        <td className="py-2 text-right tabular-nums">
                          {row.worstDaysLate > 0 ? (
                            <span className="text-destructive">
                              {row.worstDaysLate} {tr("din")}
                            </span>
                          ) : (
                            <span className="text-muted-foreground">—</span>
                          )}
                        </td>
                        <td className="py-2 text-right">
                          <a
                            href={`${BASE}?supplier=${row.supplierId}`}
                            className="rounded-md border border-input px-2 py-1 text-xs hover:bg-muted"
                          >
                            {tr("Dekhein")}
                          </a>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-sm font-medium">{tr("Naya supplier bill")}</CardTitle>
          </CardHeader>
          <CardContent>
            {suppliers.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                {tr("Pehle supplier banayein — Stock page par suppliers ka hissa hai.")}
              </p>
            ) : (
              <form action={saveBillAction} className="flex flex-col gap-2">
                <div>
                  <Label htmlFor="supplierId">{tr("Supplier")}</Label>
                  <select
                    id="supplierId"
                    name="supplierId"
                    required
                    aria-label={tr("Supplier")}
                    className="mt-1 h-11 w-full rounded-md border bg-card px-2 text-sm"
                  >
                    <option value="">{tr("Chunein")}</option>
                    {suppliers.map((supplier) => (
                      <option key={supplier.id} value={supplier.id}>
                        {supplier.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <Label htmlFor="billNumber">{tr("Bill number")}</Label>
                  <Input id="billNumber" name="billNumber" required maxLength={60} className="mt-1" />
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <Label htmlFor="billDate">{tr("Bill date")}</Label>
                    <Input id="billDate" name="billDate" type="date" defaultValue={today} className="mt-1" />
                  </div>
                  <div>
                    <Label htmlFor="dueDate">{tr("Due date")}</Label>
                    <Input id="dueDate" name="dueDate" type="date" defaultValue={today} className="mt-1" />
                  </div>
                </div>

                <div>
                  <Label htmlFor="amount">{tr("Amount")}</Label>
                  <Input id="amount" name="amount" inputMode="decimal" placeholder="12500" required className="mt-1" />
                </div>

                <div>
                  <Label htmlFor="notes">{tr("Notes")}</Label>
                  <Input id="notes" name="notes" maxLength={300} className="mt-1" />
                </div>

                <Button type="submit" className="min-h-[44px]">
                  {tr("Bill save karein")}
                </Button>
              </form>
            )}
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="flex flex-wrap items-center justify-between gap-2 text-sm font-medium">
            <span>{tr("Bills")}</span>
            <span className="flex gap-2 text-xs font-normal">
              <a
                href={BASE}
                className={`rounded-md border border-input px-2 py-1 ${!supplierFilter ? "bg-secondary" : "hover:bg-muted"}`}
              >
                {tr("Sab")}
              </a>
              <a
                href={`${BASE}?supplier=all`}
                className={`rounded-md border border-input px-2 py-1 ${supplierFilter ? "hover:bg-muted" : ""}`}
              >
                {tr("Filter hatao")}
              </a>
            </span>
          </CardTitle>
        </CardHeader>
        <CardContent>
          {openBills.length === 0 ? (
            <p className="text-sm text-muted-foreground">{tr("Abhi koi supplier bill nahi.")}</p>
          ) : (
            <ul className="flex flex-col gap-2">
              {openBills.map((bill) => {
                const status = billStatus(bill);
                const late = daysLate(bill, today);
                const due = remainingMinor(bill);
                const payCheck = canPay(bill, due);
                return (
                  <li key={bill.id} className="rounded-md border p-3">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <p className="flex flex-wrap items-center gap-2 text-sm font-medium">
                          {bill.billNumber}
                          <Badge variant={status === "paid" ? "secondary" : status === "partial" ? "outline" : "destructive"}>
                            {tr(statusLabelKey(status))}
                          </Badge>
                          <span className="text-xs font-normal text-muted-foreground">{bill.supplierName}</span>
                        </p>
                        <p className="mt-1 text-xs text-muted-foreground">
                          {tr("Bill date")} {bill.billDate} · {tr("Due date")} {bill.dueDate} ·{" "}
                          <span className={late > 0 && status !== "paid" ? "text-destructive" : ""}>
                            {late === 0
                              ? tr("Aaj due hai")
                              : late > 0
                                ? `${late} ${tr("din late")}`
                                : `${-late} ${tr("din baqi")}`}
                          </span>
                        </p>
                      </div>
                      <div className="text-end text-sm">
                        <p className="tabular-nums">{formatMoney(bill.amountMinor)}</p>
                        <p className="text-xs text-muted-foreground">
                          {tr("Baqi")} <span className="tabular-nums">{formatMoney(due)}</span>
                        </p>
                      </div>
                    </div>

                    {status !== "paid" && (
                      <details className="mt-2">
                        <summary className="cursor-pointer text-sm font-medium">
                          {tr("Adaigi darj karein")}
                        </summary>
                        <form action={payBillAction} className="mt-2 flex flex-wrap items-end gap-2">
                          <input type="hidden" name="billId" value={bill.id} />
                          <input type="hidden" name="clientPaymentId" value={crypto.randomUUID()} />
                          <div>
                            <Label htmlFor={`amount-${bill.id}`}>{tr("Amount")}</Label>
                            <Input
                              id={`amount-${bill.id}`}
                              name="amount"
                              inputMode="decimal"
                              defaultValue={(due / 100).toFixed(2).replace(/\.00$/, "")}
                              className="mt-1 w-32"
                            />
                          </div>
                          <div>
                            <Label htmlFor={`method-${bill.id}`}>{tr("Method")}</Label>
                            <select
                              id={`method-${bill.id}`}
                              name="method"
                              aria-label={tr("Method")}
                              className="mt-1 h-11 rounded-md border bg-card px-2 text-sm"
                            >
                              {METHODS.map((method) => (
                                <option key={method.code} value={method.code}>
                                  {tr(method.label)}
                                </option>
                              ))}
                            </select>
                          </div>
                          <div>
                            <Label htmlFor={`reference-${bill.id}`}>{tr("Reference")}</Label>
                            <Input id={`reference-${bill.id}`} name="reference" maxLength={80} className="mt-1 w-40" />
                          </div>
                          <Button type="submit" className="min-h-[44px]" disabled={!payCheck.ok}>
                            {tr("Ada karein")}
                          </Button>
                        </form>
                      </details>
                    )}

                    {canVoid(bill) && (
                      <details className="mt-2">
                        <summary className="cursor-pointer text-xs text-muted-foreground">{tr("Bill void karein")}</summary>
                        <form action={voidBillAction} className="mt-2 flex flex-wrap items-end gap-2">
                          <input type="hidden" name="billId" value={bill.id} />
                          <div>
                            <Label htmlFor={`reason-${bill.id}`}>{tr("Wajah")}</Label>
                            <Input id={`reason-${bill.id}`} name="reason" maxLength={200} required className="mt-1 w-56" />
                          </div>
                          <Button type="submit" variant="outline" className="min-h-[44px]">
                            {tr("Void")}
                          </Button>
                        </form>
                      </details>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
