import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { PIN_SESSION_COOKIE, verifyPinSession } from "@/lib/session";
import { loadPosSettings } from "@/lib/pos/settings";
import { searchOrders } from "@/lib/pos/history";
import { parseHistoryFilters, orderNumberFromQuery } from "@/lib/pos/send-rules";
import { DraftRuleError } from "@/lib/pos/draft-state";
import { formatMoney, CURRENCIES, type CurrencyCode } from "@restaurant/money";
import { getTr } from "@/lib/i18n/server";
import { Icon } from "@/components/icons";

export const dynamic = "force-dynamic";

const TYPE_LABELS: Record<string, string> = {
  dine_in: "Dine-in",
  takeaway: "Takeaway",
  delivery: "Delivery",
  pickup: "Pickup",
};

const STATUS_LABELS: Record<string, string> = {
  open: "Open",
  sent_to_kitchen: "In kitchen",
  ready: "Ready",
  served: "Served",
  completed: "Paid",
  voided: "Voided",
};

export default async function HistoryPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const cookieStore = await cookies();
  const token = cookieStore.get(PIN_SESSION_COOKIE)?.value;
  const session = token ? await verifyPinSession(token) : null;
  if (!session?.tenantId || !session.branchId) redirect("/pin?error=session-required");

  const tr = await getTr();
  const settings = await loadPosSettings(session.tenantId, session.branchId);
  const currency = CURRENCIES[settings.currency.code as CurrencyCode] ?? settings.currency;
  const today = new Intl.DateTimeFormat("en-CA", {
    timeZone: settings.timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());

  const raw = await searchParams;
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(raw)) {
    if (typeof value === "string") params.set(key, value);
  }

  let filters;
  let rows: Awaited<ReturnType<typeof searchOrders>> = [];
  let errorText: string | null = null;

  try {
    filters = parseHistoryFilters(params, today);
    rows = await searchOrders({ tenantId: session.tenantId, filters });
  } catch (cause) {
    if (cause instanceof DraftRuleError) {
      errorText = tr("Filters theek nahi hain.");
      filters = parseHistoryFilters(new URLSearchParams(), today);
    } else {
      throw cause;
    }
  }

  const money = (value: number) =>
    formatMoney(value, { currency, displayDecimals: settings.displayDecimals, showSymbol: true });

  const numberHit = filters.query ? orderNumberFromQuery(filters.query) : null;

  return (
    <main className="surface-pos mx-auto flex min-h-screen max-w-3xl flex-col gap-4 p-3 sm:p-4">
      <header className="flex items-center justify-between gap-2">
        <div>
          <h1 className="font-heading text-lg font-semibold">{tr("Order history")}</h1>
          <p className="text-xs text-muted-foreground">
            {tr("Number, table, customer, phone, amount ya tareekh se dhoondein.")}
          </p>
        </div>
        <a
          href="/pos"
          className="flex min-h-[44px] items-center gap-1 rounded-md border px-3 text-sm"
          title={tr("Back to POS")}
        >
          <Icon name="arrow-left" className="size-4" />
          <span>{tr("POS")}</span>
        </a>
      </header>

      <form action="/pos/history" method="get" className="flex flex-col gap-2 rounded-lg border p-3">
        <input
          type="search"
          name="q"
          defaultValue={filters.query}
          placeholder={tr("Order #104, table 5, Ali, 0300…, 1200")}
          aria-label={tr("Search orders")}
          className="min-h-[44px] rounded-md border px-3 text-sm"
        />
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <input
            type="date"
            name="from"
            defaultValue={filters.from ?? ""}
            aria-label={tr("From date")}
            className="min-h-[44px] rounded-md border px-2 text-sm"
          />
          <input
            type="date"
            name="to"
            defaultValue={filters.to ?? ""}
            aria-label={tr("To date")}
            className="min-h-[44px] rounded-md border px-2 text-sm"
          />
          <select name="type" defaultValue={filters.orderType} aria-label={tr("Order type")} className="min-h-[44px] rounded-md border px-2 text-sm">
            <option value="all">{tr("All types")}</option>
            <option value="dine_in">{tr("Dine-in")}</option>
            <option value="takeaway">{tr("Takeaway")}</option>
            <option value="delivery">{tr("Delivery")}</option>
            <option value="pickup">{tr("Pickup")}</option>
          </select>
          <select name="status" defaultValue={filters.status} aria-label={tr("Status")} className="min-h-[44px] rounded-md border px-2 text-sm">
            <option value="all">{tr("All status")}</option>
            <option value="open">{tr("Open")}</option>
            <option value="sent_to_kitchen">{tr("In kitchen")}</option>
            <option value="ready">{tr("Ready")}</option>
            <option value="served">{tr("Served")}</option>
            <option value="completed">{tr("Paid")}</option>
            <option value="voided">{tr("Voided")}</option>
          </select>
        </div>
        <div className="flex items-center justify-between gap-2">
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" name="training" value="1" defaultChecked={filters.includeTraining} />
            {tr("Training orders bhi dikhayein")}
          </label>
          <button type="submit" className="min-h-[44px] rounded-md bg-primary px-4 text-sm text-primary-foreground">
            {tr("Dhoondein")}
          </button>
        </div>
      </form>

      {errorText && <p className="rounded-md bg-destructive/10 p-2 text-sm text-destructive">{errorText}</p>}

      <p className="text-xs text-muted-foreground">
        {numberHit !== null
          ? tr("Order number {n} dhoonda ja raha hai.", { n: numberHit ?? 0 })
          : tr("{count} order mile.").replace("{count}", String(rows.length))}
      </p>

      {rows.length === 0 ? (
        <p className="rounded-lg border p-6 text-center text-sm text-muted-foreground">
          {tr("Is dhoond par koi order nahi mila.")}
        </p>
      ) : (
        <ul className="flex flex-col gap-2">
          {rows.map((row) => (
            <li key={row.id} className="rounded-lg border p-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="font-medium">
                    #{row.orderNumber} · {TYPE_LABELS[row.orderType] ?? row.orderType}
                    {row.tableLabel ? ` · ${row.tableLabel}` : ""}
                  </p>
                  <p className="truncate text-xs text-muted-foreground">
                    {row.customerName ?? tr("Walk-in customer")}
                    {row.customerPhone ? ` · ${row.customerPhone}` : ""} · {STATUS_LABELS[row.status] ?? row.status}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {new Date(row.createdAt).toLocaleString("en-PK", { timeZone: settings.timezone })}
                  </p>
                </div>
                <div className="text-right">
                  <p className="tabular-nums text-sm font-semibold">{money(row.totalMinor)}</p>
                  <p className="text-xs text-muted-foreground">
                    {tr("Paid")}: {money(row.paidMinor)}
                    {row.refundedMinor > 0 ? ` · ${tr("Refund")}: ${money(row.refundedMinor)}` : ""}
                  </p>
                  {row.isTraining && (
                    <span className="mt-1 inline-block rounded bg-amber-500/15 px-2 py-0.5 text-xs text-amber-700">
                      {tr("Training")}
                    </span>
                  )}
                </div>
              </div>
              <div className="mt-2 flex flex-wrap gap-2">
                <a
                  href={`/print/receipt/${row.id}`}
                  className="min-h-[40px] rounded-md border px-3 py-2 text-xs"
                  title={tr("Receipt print karein")}
                >
                  {tr("Receipt")}
                </a>
                <a
                  href={`/print/kot/${row.id}`}
                  className="min-h-[40px] rounded-md border px-3 py-2 text-xs"
                  title={tr("Kitchen ticket print karein")}
                >
                  {tr("Kitchen ticket")}
                </a>
              </div>
            </li>
          ))}
        </ul>
      )}

      <a href="/pos" className="text-center text-sm underline">
        {tr("POS par wapas")}
      </a>
    </main>
  );
}
