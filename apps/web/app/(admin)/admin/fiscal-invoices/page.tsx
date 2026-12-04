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
import { loadFiscalConfig, loadFiscalInvoices } from "@/lib/accounting/extra-data";
import { fiscalTotals, fiscalYearFor, fbrStatusLabelKey } from "@/lib/accounting/fiscal";
import { issueInvoiceAction, markSubmittedAction, saveFiscalConfigAction } from "./actions";

export const dynamic = "force-dynamic";

const BASE = "/admin/fiscal-invoices";

const ERRORS: Record<string, string> = {
  prefix: "Prefix 1–8 harf (A–Z, 0–9) ka ho.",
  month: "Fiscal year ka shuru mahina 1–12.",
  ntn: "NTN / STRN 20 harf se zyada nahi.",
  order: "Order ID theek nahi.",
  void_order: "Void order par invoice nahi banti.",
  not_found: "Order ya invoice nahi mili.",
  status: "Status ghalat hai.",
  missing: "Invoice nahi mili.",
  failed: "Kaam nahi hua — dobara koshish karein.",
};

export default async function FiscalInvoicesPage({
  searchParams,
}: {
  searchParams: Promise<{ ok?: string; error?: string; number?: string }>;
}) {
  const params = await searchParams;
  const tr = await getTr();
  const scope = await resolveAdminScope();
  if (!scope) redirect(`/login?next=${BASE}`);

  const [config, invoices] = await Promise.all([
    loadFiscalConfig(scope.tenantId),
    loadFiscalInvoices(scope.tenantId, scope.branchId),
  ]);

  const today = todayISO();
  const year = fiscalYearFor(today, config.yearStartMonth);
  const totals = fiscalTotals(invoices);
  const nextNumber = `${config.prefix}-${year}-${String((invoices.filter((row) => row.fiscalYear === year).length ?? 0) + 1).padStart(6, "0")}`;

  const messages: Record<string, string> = {
    config_saved: "Fiscal setting save ho gayi.",
    issued: `Invoice issued: ${params.number ?? ""}`,
    already: `Is order par pehle se invoice hai: ${params.number ?? ""}`,
    fbr_saved: "FBR status record ho gaya.",
  };

  return (
    <div className="flex flex-col gap-4">
      <PageIntro icon="file-check" title={tr("Fiscal invoices")} hint={tr("Gapless invoice number + FBR stub")} />

      {params.ok && messages[params.ok] && (
        <p role="status" className="rounded-md bg-secondary p-3 text-sm">
          {tr(messages[params.ok])}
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
            <CardTitle className="text-sm font-medium text-muted-foreground">{tr("Is saal ki invoices")}</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="font-heading text-2xl font-semibold tabular-nums">{totals.count}</p>
            <p className="text-xs text-muted-foreground">{formatMoney(totals.totalMinor, 0)}</p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="text-sm font-medium text-muted-foreground">{tr("Agla number")}</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="font-heading text-lg font-semibold tabular-nums">{nextNumber}</p>
            <p className="text-xs text-muted-foreground">
              {tr("fiscal year")} {year} · {tr("prefix")} {config.prefix}
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="text-sm font-medium text-muted-foreground">{tr("FBR")}</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="font-heading text-2xl font-semibold tabular-nums">{totals.submitted}</p>
            <p className="text-xs text-muted-foreground">
              {tr("bheji gayi")} · {totals.pending} {tr("baqi")}
            </p>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-sm font-medium">{tr("Fiscal setting")}</CardTitle>
        </CardHeader>
        <CardContent>
          <form action={saveFiscalConfigAction} className="grid gap-3 sm:grid-cols-2">
            <div>
              <Label htmlFor="prefix">{tr("Prefix")}</Label>
              <Input id="prefix" name="prefix" defaultValue={config.prefix} maxLength={8} className="mt-1" />
            </div>
            <div>
              <Label htmlFor="yearStartMonth">{tr("Fiscal year ka shuru mahina")}</Label>
              <Input
                id="yearStartMonth"
                name="yearStartMonth"
                type="number"
                min="1"
                max="12"
                defaultValue={String(config.yearStartMonth)}
                className="mt-1"
              />
            </div>
            <div>
              <Label htmlFor="sellerNtn">{tr("Seller NTN / CNIC")}</Label>
              <Input id="sellerNtn" name="sellerNtn" defaultValue={config.sellerNtn} maxLength={20} className="mt-1" />
            </div>
            <div>
              <Label htmlFor="sellerStrn">{tr("Seller STRN")}</Label>
              <Input id="sellerStrn" name="sellerStrn" defaultValue={config.sellerStrn} maxLength={20} className="mt-1" />
            </div>
            <label className="flex items-center gap-2 text-sm sm:col-span-2">
              <input type="checkbox" name="enabled" defaultChecked={config.enabled} className="size-4" />
              {tr("Har sale par fiscal invoice khud banayein")}
            </label>
            <div className="sm:col-span-2">
              <Button type="submit" className="min-h-[44px]">
                {tr("Setting save karein")}
              </Button>
              <p className="mt-1 text-xs text-muted-foreground">
                {tr("FBR adapter abhi stub hai — payload banta hai, bhejna baad mein.")}
              </p>
            </div>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-sm font-medium">{tr("Invoice banayein")}</CardTitle>
        </CardHeader>
        <CardContent>
          <form action={issueInvoiceAction} className="flex flex-wrap items-end gap-2">
            <div className="min-w-[280px] flex-1">
              <Label htmlFor="orderId">{tr("Order ID")}</Label>
              <Input id="orderId" name="orderId" required placeholder="00000000-0000-0000-0000-000000000000" className="mt-1" />
            </div>
            <Button type="submit" className="min-h-[44px]">
              {tr("Invoice issue karein")}
            </Button>
          </form>
          <p className="mt-1 text-xs text-muted-foreground">
            {tr("Aik order par aik hi invoice — dobara dabane se wahi number wapas milta hai (serial khaali nahi jata).")}
          </p>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-sm font-medium">{tr("Invoices")}</CardTitle>
        </CardHeader>
        <CardContent>
          {invoices.length === 0 ? (
            <p className="text-sm text-muted-foreground">{tr("Abhi koi invoice nahi.")}</p>
          ) : (
            <ul className="flex flex-col gap-2">
              {invoices.map((invoice) => (
                <li key={invoice.id} className="rounded-md border p-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="flex flex-wrap items-center gap-2 text-sm font-medium">
                        {invoice.invoiceNumber}
                        <Badge variant={invoice.fbrStatus === "submitted" ? "secondary" : "outline"}>
                          {tr(fbrStatusLabelKey(invoice.fbrStatus))}
                        </Badge>
                        <span className="tabular-nums">{formatMoney(invoice.totalMinor, 0)}</span>
                      </p>
                      <p className="text-xs text-muted-foreground">
                        #{invoice.orderNumber}
                        {invoice.tableLabel ? ` · ${tr("Table")} ${invoice.tableLabel}` : ""} · {invoice.issuedOn}
                        {invoice.fbrReference ? ` · ${invoice.fbrReference}` : ""}
                      </p>
                    </div>

                    <form action={markSubmittedAction} className="flex items-end gap-1.5">
                      <input type="hidden" name="invoiceId" value={invoice.id} />
                      <input type="hidden" name="status" value="submitted" />
                      <div>
                        <Label htmlFor={`fbr-${invoice.id}`} className="text-[11px]">
                          {tr("FBR reference")}
                        </Label>
                        <Input id={`fbr-${invoice.id}`} name="reference" maxLength={60} className="mt-0.5 h-9 w-40" />
                      </div>
                      <Button type="submit" variant="outline" className="min-h-[36px]">
                        {tr("FBR bheji")}
                      </Button>
                    </form>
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
