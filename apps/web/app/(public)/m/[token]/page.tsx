import { getTr } from "@/lib/i18n/server";
import { notFound } from "next/navigation";
import { loadPublicBranch } from "@/lib/public/menu";
import { loadTableByQrToken } from "@/lib/tables/data";
import { loadOpenSession } from "@/lib/tables/sessions-data";
import { isSessionUsable } from "@/lib/tables/sessions";
import { ServiceChips } from "@/components/public/service-chips";
import { GroupCartPanel } from "@/components/public/group-cart";
import { tableLabel } from "@/lib/tables/board";
import { MenuOrdering } from "@/components/public/menu-ordering";
import { LanguageSwitcher } from "@/components/language-switcher";
import { getLocale } from "next-intl/server";
import { loadOrderSlots, loadOrderingStatus } from "@/lib/website/ordering";

export const dynamic = "force-dynamic";

export default async function PublicMenuPage({
  params,
  searchParams,
}: {
  params: Promise<{ token: string }>;
  searchParams: Promise<{ table?: string }>;
}) {
  const tr = await getTr();
  const locale = await getLocale();
  const { token } = await params;
  const { table: tableToken } = await searchParams;
  const branch = await loadPublicBranch(token);

  if (!branch) notFound();

  // Phase 46.5: table ka purana printed card (`/m/...?table=`) band ho gaya —
  // naya QR `/t/<signed>` hai. Guest ko saaf batate hain, 404 nahi.
  if (tableToken) {
    return (
      <main className="mx-auto flex min-h-dvh max-w-md flex-col items-center justify-center gap-3 p-6 text-center">
        <h1 className="font-heading text-xl font-semibold">{tr("That table card is old")}</h1>
        <p className="text-sm text-muted-foreground">
          {tr("Please ask the waiter for a new QR card, or order takeaway from the menu.")}
        </p>
        <a
          href={`/m/${token}`}
          className="mt-2 flex min-h-[44px] items-center justify-center rounded-md border px-4 text-sm"
        >
          {tr("See the menu")}
        </a>
      </main>
    );
  }

  // Phase 22: table ke QR se aaya ho to table pehle se maloom — customer ko likhna nahi parta
  const scanned = tableToken ? await loadTableByQrToken(tableToken) : null;
  const table =
    scanned && scanned.tenantId === branch.tenantId && scanned.branchId === branch.branchId
      ? { token: tableToken as string, label: tableLabel(scanned) }
      : null;

  // Phase 46.4: kitchen busy hai? kaun se slots khaali hain?
  const tenantSlugRow = await loadOrderingStatus(branch.tenantSlug);
  const slotInfo = branch.onlineOrderingEnabled
    ? await loadOrderSlots(branch.tenantSlug, 1)
    : { slots: [], busy: false, note: null };

  const session =
    scanned && table ? await loadOpenSession(scanned.tenantId, scanned.id) : null;
  const tableLive = Boolean(session && isSessionUsable(session));

  if (table && !tableLive) {
    return (
      <main className="mx-auto flex min-h-screen max-w-lg flex-col items-center justify-center gap-4 p-6 text-center">
        <h1 className="font-heading text-xl font-semibold">{tr("This table link has ended")}</h1>
        <p className="text-sm text-muted-foreground">
          {tr("Scan the QR on your table again, or order takeaway from the menu.")}
        </p>
        <a
          href={`/m/${token}`}
          className="flex min-h-[52px] items-center justify-center rounded-md bg-primary px-6 text-base text-primary-foreground"
        >
          {tr("See the menu")}
        </a>
      </main>
    );
  }

  return (
    <main className="mx-auto flex min-h-screen max-w-lg flex-col gap-4 p-4">
      <header className="border-b pb-3">
        <div className="flex items-start justify-between gap-2">
          <h1 className="font-heading text-xl font-semibold">{branch.branchName}</h1>
          <LanguageSwitcher current={locale} />
        </div>
        <p className="text-sm text-muted-foreground">{branch.tenantName}</p>
        {branch.welcome && <p className="mt-2 text-sm">{branch.welcome}</p>}
      </header>

      {!branch.onlineOrderingEnabled ? (
        <div className="rounded-lg border p-4 text-sm">
          <p className="font-medium">{tr("Online ordering abhi band hai")}</p>
          <p className="mt-1 text-muted-foreground">
            {tr("Menu dekh sakte hain — order ke liye counter par tashreefat layein.")}
          </p>
          <ul className="mt-3 flex flex-col gap-2">
            {branch.categories.flatMap((category) =>
              category.items.map((item) => (
                <li key={item.id} className="flex justify-between border-b pb-1 last:border-0">
                  <span>{item.name}</span>
                  <span className="tabular-nums text-muted-foreground">
                    {item.priceMinor % 100 === 0 ? `Rs ${item.priceMinor / 100}` : `Rs ${(item.priceMinor / 100).toFixed(2)}`}
                  </span>
                </li>
              )),
            )}
          </ul>
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          {slotInfo.busy || tenantSlugRow?.busy ? (
            <div className="rounded-lg border border-amber-500/50 bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-100">
              <p className="font-medium">{tr("Abhi kitchen bhar gaya hai")}</p>
              <p className="mt-1">
                {slotInfo.note ??
                  tenantSlugRow?.note ??
                  tr("Aap order de sakte hain — tayyar hone mein thora waqt lagega.")}
              </p>
            </div>
          ) : null}
          {tableLive ? <ServiceChips /> : null}
          {tableLive && table ? (
            <GroupCartPanel
              publicToken={token}
              tableToken={table.token}
              itemNames={branch.categories
                .flatMap((category) => category.items)
                .filter((item) => item.isAvailable)
                .slice(0, 40)
                .map((item) => `${item.id}::${item.name}`)}
            />
          ) : null}
          <MenuOrdering branch={branch} publicToken={token} table={table} slots={slotInfo.slots} />
        </div>
      )}

      <footer className="mt-auto pt-4 text-center text-xs text-muted-foreground">
        Powered by Restaurant SaaS · QR menu
      </footer>
    </main>
  );
}
