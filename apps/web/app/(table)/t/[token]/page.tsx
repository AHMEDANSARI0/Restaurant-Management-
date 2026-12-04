import Link from "next/link";
import { getTr } from "@/lib/i18n/server";
import { loadPublicBranch } from "@/lib/public/menu";
import { loadPublicSite } from "@/lib/website/data";
import { loadOrderAgainItems, loadTableContext, loadTableRounds } from "@/lib/qr/data";
import { ServiceChips } from "@/components/public/service-chips";
import { TableJoin } from "@/components/public/table-join";
import { MenuOrdering } from "@/components/public/menu-ordering";
import { LanguageSwitcher } from "@/components/language-switcher";
import { getLocale } from "next-intl/server";
import { formatMoney } from "@/lib/inventory/format";

export const dynamic = "force-dynamic";

/**
 * Phase 46.5 — QR table ka asli page: `/t/<signed-token>`.
 *
 * Marketing home kabhi nahi khulta — seedha us table ka menu. Token ghalat/purana
 * ho to friendly page (koi data leak nahi).
 */
export default async function TablePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const tr = await getTr();
  const locale = await getLocale();

  const context = await loadTableContext(token);

  if (!context) {
    return (
      <main className="mx-auto flex min-h-dvh max-w-md flex-col items-center justify-center gap-3 p-6 text-center">
        <h1 className="font-heading text-xl font-semibold">{tr("This QR link is not valid")}</h1>
        <p className="text-sm text-muted-foreground">
          {tr("It may be an old card or a link that was copied wrongly. Ask the waiter for a new QR card.")}
        </p>
        <Link href="/" className="mt-2 min-h-[44px] rounded-md border px-4 py-2 text-sm">
          {tr("Home")}
        </Link>
      </main>
    );
  }

  const [branch, site, rounds, again] = await Promise.all([
    context.onlineOrdering ? loadPublicBranch(context.branchPublicToken) : Promise.resolve(null),
    loadPublicSite(context.tenantSlug),
    loadTableRounds(context),
    loadOrderAgainItems(context),
  ]);

  const tableLabel = context.tableName ? `${context.tableCode} · ${context.tableName}` : context.tableCode;

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-lg flex-col gap-4 p-4">
      <header className="sticky top-0 z-10 -mx-4 flex items-center justify-between gap-2 border-b bg-background/95 px-4 py-2 backdrop-blur">
        <div>
          <p className="text-xs text-muted-foreground">{context.tenantName}</p>
          <h1 className="font-heading text-base font-semibold">
            {tr("Table {table}", { table: tableLabel })}
          </h1>
        </div>
        <LanguageSwitcher current={locale} />
      </header>

      {!context.onlineOrdering ? (
        <section className="rounded-lg border p-3 text-sm">
          <p className="font-medium">{tr("Online ordering is off right now")}</p>
          <p className="mt-1 text-muted-foreground">
            {tr("You can still look at the menu — please order with the waiter.")}
          </p>
          {site ? (
            <Link href={`/site/${site.tenant.slug}`} className="mt-2 inline-block underline">
              {tr("See the menu")}
            </Link>
          ) : null}
        </section>
      ) : (
        <>
          <TableJoin token={token} tableLabel={tableLabel} />

          {!rounds.canOrder ? (
            <p className="rounded-lg border border-amber-500/50 bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-100">
              {tr("Bohat rounds ho gaye ({count}/{limit}) — thori dair baad try karein ya waiter ko bulayein.", {
                count: rounds.roundsLastHour,
                limit: rounds.roundsLimit,
              })}
            </p>
          ) : null}

          <ServiceChips />

          <section className="rounded-lg border p-3">
            <h2 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
              {tr("Rounds at this table")}
            </h2>
            {rounds.rounds.length === 0 ? (
              <p className="mt-2 text-sm text-muted-foreground">{tr("Abhi koi round nahi — pehla order karein.")}</p>
            ) : (
              <ul className="mt-2 space-y-1 text-sm">
                {rounds.rounds.map((round) => (
                  <li key={round.orderId} className="flex items-center justify-between gap-2 border-b pb-1 last:border-0">
                    <span>
                      #{round.orderNumber} · {tr(round.status)}
                      {round.paidMinor >= round.totalMinor && round.totalMinor > 0 ? ` · ${tr("Paid")}` : ""}
                    </span>
                    <span className="flex items-center gap-2">
                      <span className="tabular-nums">{formatMoney(round.totalMinor, 0)}</span>
                      {round.publicToken ? (
                        <Link href={`/t/${token}/order/${round.publicToken}`} className="text-xs underline">
                          {tr("View")}
                        </Link>
                      ) : null}
                    </span>
                  </li>
                ))}
              </ul>
            )}

            {again.length > 0 ? (
              <p className="mt-2 text-xs text-muted-foreground">
                {tr("Order again: {items}", {
                  items: again
                    .slice(0, 3)
                    .map((item) => item.name)
                    .join(", "),
                })}
              </p>
            ) : null}
          </section>

          {branch ? (
            <MenuOrdering
              branch={branch}
              publicToken={context.branchPublicToken}
              signedTableLabel={tableLabel}
              initialLines={again
                .filter((item) => item.quantityMilli > 0)
                .map((item) => ({
                  itemId: item.itemId,
                  name: item.name,
                  priceMinor: item.priceMinor,
                  quantityMilli: item.quantityMilli,
                }))}
            />
          ) : null}
        </>
      )}

      <footer className="mt-auto pt-4 text-center text-xs text-muted-foreground">
        {context.branchName} · {tr("Scanning again opens this table")}
      </footer>
    </main>
  );
}
