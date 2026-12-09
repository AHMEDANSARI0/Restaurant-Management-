import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { LanguageSwitcher } from "@/components/language-switcher";
import { Icon } from "@/components/icons";
import { getTr } from "@/lib/i18n/server";
import { PIN_SESSION_COOKIE, verifyPinSession } from "@/lib/session";
import { loadPosMenu } from "@/lib/pos/menu";
import { loadPosSettings } from "@/lib/pos/settings";
import { loadPaymentMethods } from "@/lib/payments/methods";
import { loadTableBoard } from "@/lib/tables/data";
import { tableLabel } from "@/lib/tables/board";
import { PosTerminal } from "@/components/pos/pos-terminal";

export const dynamic = "force-dynamic";

export default async function PosPage() {
  const cookieStore = await cookies();
  const token = cookieStore.get(PIN_SESSION_COOKIE)?.value;
  const session = token ? await verifyPinSession(token) : null;

  if (!session || !session.tenantId || !session.branchId) {
    redirect("/pin?error=session-required");
  }

  const [menu, settings, paymentMethods, board] = await Promise.all([
    loadPosMenu(session.tenantId, session.branchId),
    loadPosSettings(session.tenantId, session.branchId),
    loadPaymentMethods(session.tenantId),
    // Phase 22: dine-in tables (kaunsi khali, kis par kitna baqi)
    loadTableBoard(session.tenantId, session.branchId),
  ]);

  // Phase 23: apni tables pehle, phir baqi (waiter ko apni table foran mile)
  const tables = board.tables
    .map((card) => ({
      id: card.id,
      label: tableLabel(card),
      code: card.code,
      seats: card.seats,
      busy: card.busy,
      dueMinor: card.dueMinor,
      waiterName: card.waiterName ?? null,
      mine: Boolean(card.waiterId && card.waiterId === session.profileId),
    }))
    .sort((a, b) => Number(b.mine) - Number(a.mine));

  const t = await getTranslations("pos");
  const locale = await getLocale();
  const tr = await getTr();

  return (
    <main className="surface-pos flex h-screen flex-col">
      <header className="flex items-center gap-2 border-b px-3 py-2">
        <div className="min-w-0">
          <h1 className="flex items-center gap-2 font-heading text-base font-semibold">
            <Icon name="plus-circle" className="size-4 text-muted-foreground" />
            {t("title")}
          </h1>
          {/* Phone par jagah bachane ke liye line sirf bare screen par */}
          <p className="hidden text-xs text-muted-foreground sm:block">
            {tr("Item tap karein, phir Send to kitchen")}
          </p>
        </div>
        <div className="ms-auto flex items-center gap-1.5">
          <a
            href="/waiter"
            title={tr("Waiter")}
            aria-label={tr("Waiter")}
            className="flex h-9 items-center gap-1 rounded-md border px-2 text-xs"
          >
            <Icon name="id-badge" className="size-4 text-muted-foreground" />
            <span className="hidden sm:inline">{tr("Waiter")}</span>
          </a>
          <a
            href="/kds"
            title={tr("Kitchen screen")}
            aria-label={tr("Kitchen screen")}
            className="flex h-9 items-center gap-1 rounded-md border px-2 text-xs"
          >
            <Icon name="flame" className="size-4 text-muted-foreground" />
            <span className="hidden sm:inline">{tr("Kitchen screen")}</span>
          </a>
          <a
            href="/shift"
            title={tr("Cash shift")}
            aria-label={tr("Cash shift")}
            className="flex h-9 items-center gap-1 rounded-md border px-2 text-xs"
          >
            <Icon name="banknote" className="size-4 text-muted-foreground" />
            <span className="hidden sm:inline">{tr("Cash shift")}</span>
          </a>
          <LanguageSwitcher current={locale} />
          <form action="/api/auth/logout" method="post">
            <button
              type="submit"
              aria-label={tr("End shift")}
              title={tr("End shift")}
              className="flex size-9 items-center justify-center rounded-md border text-muted-foreground hover:bg-muted"
            >
              <Icon name="log-out" className="size-4" />
            </button>
          </form>
        </div>
      </header>
      <PosTerminal
        menu={menu}
        settings={{
          currencyCode: settings.currency.code,
          currencySymbol: settings.currency.symbol,
          currencyExponent: settings.currency.exponent,
          displayDecimals: settings.displayDecimals,
          roundingUnitMinor: settings.roundingUnitMinor,
          serviceChargePercentBps: settings.serviceChargePercentBps,
          taxMode: settings.taxMode,
        }}
        tenantId={session.tenantId}
        profileRole={session.role}
        paymentMethods={paymentMethods}
        tables={tables}
      />
    </main>
  );
}
