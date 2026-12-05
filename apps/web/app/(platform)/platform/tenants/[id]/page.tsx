import Link from "next/link";
import { notFound } from "next/navigation";
import { cookies } from "next/headers";
import { AppShell } from "@/components/app-shell";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { getTr } from "@/lib/i18n/server";
import { loadPlatformTenant } from "@/lib/platform/data";
import { loadPlans, limitLabel, priceLabel, usageTone, type PlanLimits } from "@/lib/billing/plan";
import { dueLabel, invoiceTone, loadInvoices, PAYMENT_METHODS } from "@/lib/billing/invoices";
import { creditNoteAction, offboardTenantAction, setPlanAction, setTenantStatusAction, generateInvoiceAction, payInvoiceAction } from "../../actions";
import { creditTotal, loadCreditNotes, OFFBOARD_MODES, CREDIT_KINDS } from "@/lib/platform/offboarding";

export const dynamic = "force-dynamic";

const LIMIT_KEYS: (keyof PlanLimits)[] = ["branches", "staff", "tables", "menu_items", "orders_per_month"];
const STATUSES = ["trial", "active", "past_due", "suspended", "cancelled"] as const;

const PLATFORM_NAV = [
  { href: "/platform", label: "Tenants" },
  { href: "/platform/plans", label: "Plans" },
  { href: "/platform/tickets", label: "Support" },
];

/** 47.1 — ek tenant ka plan, usage aur plan badalne ka form. */
export default async function PlatformTenantPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ saved?: string; error?: string }>;
}) {
  const { id } = await params;
  const query = await searchParams;
  const tr = await getTr();
  const locale = (await cookies()).get("locale")?.value ?? "en";

  const tenant = await loadPlatformTenant(id);
  if (!tenant) notFound();

  const plans = await loadPlans();
  const invoices = await loadInvoices(id);
  const notes = await loadCreditNotes(id);
  const back = `/platform/tenants/${id}`;

  return (
    <AppShell title="Platform Admin" locale={locale} nav={PLATFORM_NAV}>
      <div className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center gap-2">
          <Link href="/platform" className="text-sm underline">
            ← {tr("Tenants")}
          </Link>
          <h1 className="text-2xl font-bold">{tenant.name}</h1>
          <Badge variant="outline">{tenant.slug}</Badge>
          <Badge variant={tenant.status === "active" ? "default" : "destructive"}>{tenant.status}</Badge>
          {tenant.isDemo ? <Badge variant="secondary">demo</Badge> : null}
        </div>

        {query.saved ? (
          <p className="rounded-md bg-muted p-3 text-sm" role="status">
            {tr("Save ho gaya")}: {query.saved}
          </p>
        ) : null}
        {query.error ? (
          <p className="rounded-md bg-destructive/10 p-3 text-sm text-destructive" role="alert">
            {tr("Nahi hua")}: {query.error}
          </p>
        ) : null}

        <Card>
          <CardHeader>
            <CardTitle>{tr("Plan")}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-medium">{tenant.plan.planName ?? tr("plan nahi")}</span>
              <Badge variant="secondary">{tenant.plan.status}</Badge>
              {tenant.plan.daysLeft !== null ? (
                <span className="text-muted-foreground">
                  {tenant.plan.daysLeft} {tr("din")}
                </span>
              ) : null}
              {tenant.plan.readOnly ? <Badge variant="destructive">{tr("read-only")}</Badge> : null}
              {tenant.plan.reason ? <span className="text-xs text-muted-foreground">{tenant.plan.reason}</span> : null}
            </div>

            <form action={setPlanAction} className="flex flex-wrap items-end gap-2">
              <input type="hidden" name="tenantId" value={tenant.id} />
              <input type="hidden" name="back" value={back} />
              <label className="text-xs">
                <span className="text-muted-foreground">{tr("Plan")}</span>
                <select
                  name="planCode"
                  defaultValue={tenant.plan.planCode ?? plans[0]?.code ?? ""}
                  className="mt-1 block min-h-[40px] rounded-md border bg-background px-2"
                >
                  {plans.map((plan) => (
                    <option key={plan.id} value={plan.code ?? plan.name}>
                      {plan.name} — {priceLabel(plan.priceMinor, plan.currency)}
                    </option>
                  ))}
                </select>
              </label>
              <label className="text-xs">
                <span className="text-muted-foreground">{tr("Status")}</span>
                <select
                  name="status"
                  defaultValue={tenant.plan.status === "none" ? "trial" : tenant.plan.status}
                  className="mt-1 block min-h-[40px] rounded-md border bg-background px-2"
                >
                  {STATUSES.map((status) => (
                    <option key={status} value={status}>
                      {status}
                    </option>
                  ))}
                </select>
              </label>
              <label className="text-xs">
                <span className="text-muted-foreground">{tr("Note (audit mein jata hai)")}</span>
                <input
                  name="note"
                  maxLength={200}
                  className="mt-1 block min-h-[40px] w-56 rounded-md border bg-background px-2"
                />
              </label>
              <Button type="submit" className="min-h-[40px]">
                {tr("Plan lagayein")}
              </Button>
            </form>

            <p className="text-xs text-muted-foreground">
              {tr("Trial dobara shuru karna ho to status trial chunein — din plan ke trial_days se aate hain.")}
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>{tr("Invoices")}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            <form action={generateInvoiceAction} className="flex flex-wrap items-end gap-2">
              <input type="hidden" name="tenantId" value={tenant.id} />
              <input type="hidden" name="back" value={back} />
              <label className="text-xs">
                <span className="text-muted-foreground">{tr("Mahina (khaali = is mahine)")}</span>
                <input type="date" name="periodStart" className="mt-1 block min-h-[40px] rounded-md border bg-background px-2" />
              </label>
              <label className="text-xs">
                <span className="text-muted-foreground">{tr("Kitne din mein due")}</span>
                <input
                  type="number"
                  name="dueDays"
                  min={0}
                  max={60}
                  defaultValue={7}
                  className="mt-1 block min-h-[40px] w-24 rounded-md border bg-background px-2"
                />
              </label>
              <Button type="submit" variant="outline" className="min-h-[40px]">
                {tr("Invoice banayein")}
              </Button>
            </form>

            {invoices.length === 0 ? (
              <p className="text-muted-foreground">{tr("Abhi koi invoice nahi.")}</p>
            ) : (
              <ul className="space-y-2">
                {invoices.map((invoice) => {
                  const tone = invoiceTone(invoice.status, invoice.daysOverdue);
                  return (
                    <li key={invoice.id} className="rounded-md border p-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span>{new Date(invoice.periodStart).toLocaleDateString("en-PK")}</span>
                        <span className="font-medium">{priceLabel(invoice.amountMinor, invoice.currency)}</span>
                        <Badge variant={tone === "paid" ? "default" : tone === "overdue" ? "destructive" : "secondary"}>
                          {invoice.status}
                        </Badge>
                        {invoice.daysOverdue > 0 ? (
                          <span className="text-xs text-destructive">{dueLabel(invoice.daysOverdue, invoice.status)}</span>
                        ) : null}
                        {invoice.dunning > 0 ? (
                          <span className="text-xs text-muted-foreground">
                            {invoice.dunning} {tr("dunning")}
                          </span>
                        ) : null}
                        {invoice.method ? <span className="text-xs text-muted-foreground">{invoice.method}</span> : null}
                      </div>

                      {invoice.status !== "paid" && invoice.status !== "void" && invoice.status !== "waived" ? (
                        <div className="mt-2 flex flex-wrap items-end gap-2">
                          <form action={payInvoiceAction} className="flex flex-wrap items-end gap-2">
                            <input type="hidden" name="tenantId" value={tenant.id} />
                            <input type="hidden" name="invoiceId" value={invoice.id} />
                            <input type="hidden" name="back" value={back} />
                            <select
                              name="method"
                              defaultValue="cash"
                              className="min-h-[36px] rounded-md border bg-background px-2 text-xs"
                            >
                              {PAYMENT_METHODS.map((method) => (
                                <option key={method} value={method}>
                                  {method}
                                </option>
                              ))}
                            </select>
                            <input
                              name="reference"
                              placeholder={tr("reference (TID/cheque)")}
                              maxLength={80}
                              className="min-h-[36px] w-40 rounded-md border bg-background px-2 text-xs"
                            />
                            <Button type="submit" size="sm" className="min-h-[36px] text-xs">
                              {tr("Paid mark karein")}
                            </Button>
                          </form>
                        </div>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            )}
            <p className="text-xs text-muted-foreground">
              {tr("Paid mark karne se plan ki tareekh aage badh jati hai aur past_due khatam ho jata hai.")}
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>
              {tr("Maaf / wapas")} ({notes.length})
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            {notes.length === 0 ? <p className="text-muted-foreground">{tr("Koi credit note nahi.")}</p> : null}
            {notes.length > 0 ? (
              <p>
                {tr("Total")}: <span className="font-medium">{priceLabel(creditTotal(notes))}</span>
              </p>
            ) : null}
            {notes.map((note) => (
              <div key={note.id} className="flex flex-wrap items-center gap-2 border-b pb-1 last:border-0">
                <Badge variant="secondary">{note.kind}</Badge>
                <span className="font-medium">{priceLabel(note.amountMinor)}</span>
                <span className="text-xs text-muted-foreground">{note.reason}</span>
                <span className="text-xs text-muted-foreground">
                  {new Date(note.createdAt).toLocaleDateString("en-PK")}
                </span>
              </div>
            ))}

            <form action={creditNoteAction} className="flex flex-wrap items-end gap-2 border-t pt-2">
              <input type="hidden" name="tenantId" value={tenant.id} />
              <input type="hidden" name="back" value={back} />
              <label className="text-xs">
                <span className="text-muted-foreground">{tr("Invoice")}</span>
                <select name="invoiceId" defaultValue="" className="mt-1 block min-h-[36px] rounded-md border bg-background px-2">
                  <option value="">{tr("bina invoice")}</option>
                  {invoices.map((invoice) => (
                    <option key={invoice.id} value={invoice.id}>
                      {new Date(invoice.periodStart).toLocaleDateString("en-PK")} · {priceLabel(invoice.amountMinor, invoice.currency)}
                    </option>
                  ))}
                </select>
              </label>
              <label className="text-xs">
                <span className="text-muted-foreground">{tr("Qism")}</span>
                <select name="kind" defaultValue="refund" className="mt-1 block min-h-[36px] rounded-md border bg-background px-2">
                  {CREDIT_KINDS.map((kind) => (
                    <option key={kind} value={kind}>
                      {kind}
                    </option>
                  ))}
                </select>
              </label>
              <label className="text-xs">
                <span className="text-muted-foreground">{tr("Raqam (Rs)")}</span>
                <input
                  name="amount"
                  type="number"
                  min={1}
                  step="1"
                  required
                  className="mt-1 block min-h-[36px] w-28 rounded-md border bg-background px-2"
                />
              </label>
              <label className="text-xs">
                <span className="text-muted-foreground">{tr("Wajah")}</span>
                <input
                  name="reason"
                  required
                  maxLength={300}
                  className="mt-1 block min-h-[36px] w-48 rounded-md border bg-background px-2"
                />
              </label>
              <Button type="submit" variant="outline" className="min-h-[36px]">
                {tr("Credit note banayein")}
              </Button>
            </form>
            <p className="text-xs text-muted-foreground">
              {tr("Ye sirf record hai — paisa wapas bank/JazzCash se aap khud bhejte hain.")}
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>{tr("Account band karna")}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-sm">
            <div className="flex flex-wrap gap-2">
              <a href={`/platform/tenants/${tenant.id}/export`} className="text-xs underline">
                {tr("Data export (JSON)")}
              </a>
            </div>
            <form action={offboardTenantAction} className="flex flex-wrap items-end gap-2">
              <input type="hidden" name="tenantId" value={tenant.id} />
              <label className="text-xs">
                <span className="text-muted-foreground">{tr("Qism")}</span>
                <select name="mode" defaultValue="anonymise" className="mt-1 block min-h-[36px] rounded-md border bg-background px-2">
                  {OFFBOARD_MODES.map((option) => (
                    <option key={option.mode} value={option.mode}>
                      {tr(option.label)}
                    </option>
                  ))}
                </select>
              </label>
              <label className="text-xs">
                <span className="text-muted-foreground">{tr("Wajah")}</span>
                <input
                  name="reason"
                  required
                  maxLength={300}
                  className="mt-1 block min-h-[36px] w-48 rounded-md border bg-background px-2"
                />
              </label>
              <label className="text-xs">
                <span className="text-muted-foreground">{tr("Slug confirm karein (wipe ke liye)")}</span>
                <input
                  name="confirmSlug"
                  className="mt-1 block min-h-[36px] w-40 rounded-md border bg-background px-2"
                />
              </label>
              <Button type="submit" variant="destructive" className="min-h-[36px]">
                {tr("Band karein")}
              </Button>
            </form>
            <ul className="text-xs text-muted-foreground">
              {OFFBOARD_MODES.map((option) => (
                <li key={option.mode}>
                  {tr(option.label)}: {tr(option.hint)}
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>{tr("Usage vs limits")}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-sm">
            {LIMIT_KEYS.map((key) => {
              const used = tenant.plan.usage[key];
              const limit = tenant.plan.limits[key];
              const tone = usageTone(used, limit);
              return (
                <div key={key} className="flex items-center justify-between gap-3 border-b pb-1 last:border-0">
                  <span>{tr(limitLabel(key))}</span>
                  <span className={tone === "full" ? "text-destructive" : "text-muted-foreground"}>
                    {used} / {limit ?? "∞"}
                  </span>
                </div>
              );
            })}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>{tr("Tenant ka status")}</CardTitle>
          </CardHeader>
          <CardContent>
            <form action={setTenantStatusAction} className="flex flex-wrap items-center gap-2">
              <input type="hidden" name="tenantId" value={tenant.id} />
              <input type="hidden" name="status" value={tenant.status === "suspended" ? "active" : "suspended"} />
              <Button
                type="submit"
                variant={tenant.status === "suspended" ? "default" : "destructive"}
                className="min-h-[40px]"
              >
                {tenant.status === "suspended" ? tr("Activate") : tr("Suspend")}
              </Button>
              <span className="text-xs text-muted-foreground">
                {tr("Suspend karne par app band (login rukta hai), data mehfooz rehta hai.")}
              </span>
            </form>
          </CardContent>
        </Card>
      </div>
    </AppShell>
  );
}
