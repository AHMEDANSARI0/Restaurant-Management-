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
import { loadBills } from "@/lib/payables/data";
import { remainingMinor } from "@/lib/payables/payables";
import { creditTotals, nextNoteNumber, statusLabelKey } from "@/lib/payables/credit-notes";
import { loadCreditNotes } from "@/lib/accounting/credits-data";
import { saveCreditNoteAction, voidCreditNoteAction } from "./actions";

export const dynamic = "force-dynamic";

const BASE = "/admin/credit-notes";

const ERRORS: Record<string, string> = {
  amount: "Raqam zero se zyada likhein.",
  too_much: "Bill ke baqi se zyada credit note nahi ban sakta.",
  number: "Note number likhein (1–60 harf).",
  number_used: "Ye note number pehle istemaal ho chuka hai.",
  date: "Tareekh theek likhein.",
  future: "Aane wali tareekh ka note nahi banta.",
  already_paid: "Ye bill poora ada hai.",
  bill_void: "Void bill par note nahi lagta.",
  bill: "Choose a bill.",
  reason: "Wajah likhein (3 harf se zyada).",
  period_locked: "Ye tareekh band period mein hai.",
  not_found: "Note nahi mila.",
  failed: "Kaam nahi hua — dobara koshish karein.",
};

const MESSAGES: Record<string, string> = {
  saved: "Credit note ban gaya — supplier ka baqi kam ho gaya.",
  voided: "Credit note void ho gaya — baqi wapas barh gaya.",
};

export default async function CreditNotesPage({
  searchParams,
}: {
  searchParams: Promise<{ ok?: string; error?: string }>;
}) {
  const params = await searchParams;
  const tr = await getTr();
  const scope = await resolveAdminScope();
  if (!scope) redirect(`/login?next=${BASE}`);

  const today = todayISO();
  const [notes, bills] = await Promise.all([
    loadCreditNotes(scope.tenantId, scope.branchId),
    loadBills(scope.tenantId, scope.branchId, { limit: 200 }),
  ]);

  const openBills = bills.filter((bill) => bill.status !== "void" && remainingMinor(bill) > 0);
  const totals = creditTotals(notes);
  const nextNumber = nextNoteNumber(notes, Number(today.slice(0, 4)));

  return (
    <div className="flex flex-col gap-4">
      <PageIntro icon="file-minus" title={tr("Credit notes")} hint={tr("Supplier ka bill kam karein")} />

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
            <CardTitle className="text-sm font-medium text-muted-foreground">{tr("Open credit")}</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="font-heading text-2xl font-semibold tabular-nums">{formatMoney(totals.openMinor, 0)}</p>
            <p className="text-xs text-muted-foreground">{totals.open} {tr("notes")}</p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="text-sm font-medium text-muted-foreground">{tr("Void")}</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="font-heading text-2xl font-semibold tabular-nums">{totals.voided}</p>
            <p className="text-xs text-muted-foreground">{formatMoney(totals.voidMinor, 0)}</p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="text-sm font-medium text-muted-foreground">{tr("Khule bills")}</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="font-heading text-2xl font-semibold tabular-nums">{openBills.length}</p>
            <p className="text-xs text-muted-foreground">{tr("jin par note lag sakta hai")}</p>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-sm font-medium">{tr("Naya credit note")}</CardTitle>
        </CardHeader>
        <CardContent>
          {openBills.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              {tr("Koi khula supplier bill nahi — pehle Payables mein bill banayein.")}
            </p>
          ) : (
            <form action={saveCreditNoteAction} className="grid gap-3 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <Label htmlFor="billId">{tr("Bill")}</Label>
                <select
                  id="billId"
                  name="billId"
                  required
                  className="mt-1 h-11 w-full rounded-md border bg-background px-3 text-sm"
                >
                  <option value="">{tr("Bill chunein")}</option>
                  {openBills.map((bill) => (
                    <option key={bill.id} value={bill.id}>
                      {bill.supplierName} · {bill.billNumber} · {tr("baqi")} {formatMoney(remainingMinor(bill), 0)}
                    </option>
                  ))}
                </select>
                <p className="mt-1 text-xs text-muted-foreground">
                  {tr("Baqi raqam se zyada note nahi lagta — server khud rokta hai.")}
                </p>
              </div>

              <div>
                <Label htmlFor="noteNumber">{tr("Note number")}</Label>
                <Input id="noteNumber" name="noteNumber" defaultValue={nextNumber} maxLength={60} required className="mt-1" />
              </div>

              <div>
                <Label htmlFor="noteDate">{tr("Tareekh")}</Label>
                <Input id="noteDate" name="noteDate" type="date" defaultValue={today} className="mt-1" />
              </div>

              <div>
                <Label htmlFor="amount">{tr("Raqam")}</Label>
                <Input id="amount" name="amount" type="number" min="1" step="0.01" required className="mt-1" />
              </div>

              <div>
                <Label htmlFor="reason">{tr("Wajah")}</Label>
                <Input id="reason" name="reason" maxLength={300} placeholder={tr("kharab maal wapas")} className="mt-1" />
              </div>

              <div className="sm:col-span-2">
                <Button type="submit" className="min-h-[44px]">
                  {tr("Credit note save karein")}
                </Button>
              </div>
            </form>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-sm font-medium">{tr("Credit notes")}</CardTitle>
        </CardHeader>
        <CardContent>
          {notes.length === 0 ? (
            <p className="text-sm text-muted-foreground">{tr("Abhi koi credit note nahi.")}</p>
          ) : (
            <ul className="flex flex-col gap-2">
              {notes.map((note) => (
                <li key={note.id} className="rounded-md border p-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="flex items-center gap-2 text-sm font-medium">
                        {note.noteNumber}
                        <Badge variant={note.status === "void" ? "outline" : "secondary"}>
                          {tr(statusLabelKey(note.status))}
                        </Badge>
                        <span className="tabular-nums">{formatMoney(note.amountMinor, 0)}</span>
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {note.supplierName} · {note.billNumber} · {note.noteDate}
                        {note.reason ? ` · ${note.reason}` : ""}
                        {note.voidReason ? ` · ${tr("void")}: ${note.voidReason}` : ""}
                      </p>
                    </div>

                    {note.status === "open" && (
                      <form action={voidCreditNoteAction} className="flex items-end gap-1.5">
                        <input type="hidden" name="noteId" value={note.id} />
                        <div>
                          <Label htmlFor={`reason-${note.id}`} className="text-[11px]">
                            {tr("Wajah")}
                          </Label>
                          <Input
                            id={`reason-${note.id}`}
                            name="reason"
                            required
                            maxLength={200}
                            className="mt-0.5 h-9 w-40"
                          />
                        </div>
                        <Button type="submit" variant="outline" className="min-h-[36px]">
                          {tr("Void")}
                        </Button>
                      </form>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
