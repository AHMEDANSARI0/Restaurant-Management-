import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { LanguageSwitcher } from "@/components/language-switcher";
import { Icon } from "@/components/icons";
import { getTr } from "@/lib/i18n/server";
import { PIN_SESSION_COOKIE, verifyPinSession } from "@/lib/session";
import { loadPosMenu } from "@/lib/pos/menu";
import { loadPosSettings } from "@/lib/pos/settings";
import { loadTableBoard } from "@/lib/tables/data";
import { loadPendingConfirmations, loadServiceRequests } from "@/lib/tables/sessions-data";
import { serviceKindLabelKey } from "@/lib/tables/sessions";
import { tableLabel } from "@/lib/tables/board";
import { splitTables, type WaiterTable } from "@/lib/pos/waiter";
import { WaiterBoard } from "@/components/pos/waiter-board";

export const dynamic = "force-dynamic";

/**
 * Phase 27 — waiter ka mobile view.
 *
 * Cashier ka POS bara screen maanta hai (menu + modifiers + discount + payment).
 * Waiter phone par mez ke paas khara hota hai — usay sirf: mez chuno, item tap karo,
 * kitchen bhejo. Is liye alag halka page, koi owner link nahi, sab kuch 44px se bara.
 */
export default async function WaiterPage() {
  const cookieStore = await cookies();
  const token = cookieStore.get(PIN_SESSION_COOKIE)?.value;
  const session = token ? await verifyPinSession(token) : null;

  if (!session || !session.tenantId || !session.branchId) {
    redirect("/pin?error=session-required");
  }

  const [menu, settings, board, confirmations, requests] = await Promise.all([
    loadPosMenu(session.tenantId, session.branchId),
    loadPosSettings(session.tenantId, session.branchId),
    loadTableBoard(session.tenantId, session.branchId),
    loadPendingConfirmations(session.tenantId, session.branchId),
    loadServiceRequests(session.tenantId, session.branchId),
  ]);

  const tables: WaiterTable[] = board.tables.map((card) => ({
    id: card.id,
    label: tableLabel(card),
    code: card.code,
    seats: card.seats,
    busy: card.busy,
    dueMinor: card.dueMinor,
    waiterName: card.waiterName ?? null,
    mine: Boolean(card.waiterId && card.waiterId === session.profileId),
  }));

  const { mine, others } = splitTables(tables);
  const t = await getTranslations("pos");
  const locale = await getLocale();
  const tr = await getTr();

  return (
    <main className="surface-pos flex min-h-dvh flex-col">
      <header className="flex items-center gap-2 border-b px-3 py-2">
        <div className="min-w-0">
          <h1 className="flex items-center gap-1.5 font-heading text-base font-semibold">
            <Icon name="id-badge" className="size-4 text-muted-foreground" />
            {tr("Waiter")}
          </h1>
          <p className="text-xs text-muted-foreground">
            {mine.length} {tr("My tables")} · {others.length} {tr("Tables")}
          </p>
        </div>
        <div className="ms-auto flex items-center gap-1.5">
          <a
            href="/pos"
            title={t("title")}
            aria-label={t("title")}
            className="flex h-11 items-center gap-1 rounded-md border px-2 text-xs"
          >
            <Icon name="utensils" className="size-4 text-muted-foreground" />
            <span className="hidden sm:inline">{t("title")}</span>
          </a>
          <LanguageSwitcher current={locale} />
          <form action="/api/auth/logout" method="post">
            <button
              type="submit"
              aria-label={tr("End shift")}
              title={tr("End shift")}
              className="flex size-11 items-center justify-center rounded-md border text-muted-foreground hover:bg-muted"
            >
              <Icon name="log-out" className="size-4" />
            </button>
          </form>
        </div>
      </header>

      <WaiterBoard
        tables={tables}
        confirmations={confirmations.map((row) => ({
          orderId: row.orderId,
          orderNumber: row.orderNumber,
          tableCode: row.tableCode,
          totalMinor: row.totalMinor,
          reason: "",
        }))}
        serviceRequests={requests.map((row) => ({
          id: row.id,
          tableCode: row.tableCode,
          kind: row.kind,
          label: tr(serviceKindLabelKey(row.kind)),
        }))}
        menu={menu}
        tenantId={session.tenantId}
        locale={locale}
        currencyCode={settings.currency.code}
        currencySymbol={settings.currency.symbol}
        currencyExponent={settings.currency.exponent}
        displayDecimals={settings.displayDecimals}
      />
    </main>
  );
}
