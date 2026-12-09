import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { PIN_SESSION_COOKIE, verifyPinSession } from "@/lib/session";
import { loadKitchenTickets } from "@/lib/kds/data";
import { loadPosSettings } from "@/lib/pos/settings";
import { getLocale } from "next-intl/server";
import { getTr } from "@/lib/i18n/server";
import { LanguageSwitcher } from "@/components/language-switcher";
import { KdsBoard } from "@/components/kds/kds-board";

export const dynamic = "force-dynamic";

export default async function KdsPage() {
  const cookieStore = await cookies();
  const token = cookieStore.get(PIN_SESSION_COOKIE)?.value;
  const session = token ? await verifyPinSession(token) : null;

  if (!session || !session.tenantId || !session.branchId) {
    redirect("/pin?error=session-required");
  }

  const [tickets, settings] = await Promise.all([
    loadKitchenTickets(session.tenantId, session.branchId),
    loadPosSettings(session.tenantId, session.branchId),
  ]);

  const locale = await getLocale();
  const tr = await getTr();

  return (
    <main className="surface-pos flex h-screen flex-col">
      <header className="flex items-center justify-between border-b px-4 py-2">
        <h1 className="font-heading text-lg font-semibold">{tr("Kitchen display")}</h1>
        <nav className="flex items-center gap-3 text-sm">
          <a href="/pos" className="underline">
            {tr("POS")}
          </a>
          <LanguageSwitcher current={locale} />
          <form action="/api/auth/logout" method="post">
            <button type="submit" className="min-h-[44px] px-2 underline">
              {tr("End shift")}
            </button>
          </form>
        </nav>
      </header>
      <KdsBoard
        initialTickets={tickets}
        lateAfterMinutes={settings.lateAlertMinutes}
        branchId={session.branchId}
      />
    </main>
  );
}
