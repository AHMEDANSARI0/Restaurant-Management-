import { getTr } from "@/lib/i18n/server";
import { notFound } from "next/navigation";
import { loadPublicBranch } from "@/lib/public/menu";
import { loadTableByQrToken } from "@/lib/tables/data";
import { tableLabel } from "@/lib/tables/board";
import { MenuOrdering } from "@/components/public/menu-ordering";
import { LanguageSwitcher } from "@/components/language-switcher";
import { getLocale } from "next-intl/server";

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

  // Phase 22: table ke QR se aaya ho to table pehle se maloom — customer ko likhna nahi parta
  const scanned = tableToken ? await loadTableByQrToken(tableToken) : null;
  const table =
    scanned && scanned.tenantId === branch.tenantId && scanned.branchId === branch.branchId
      ? { token: tableToken as string, label: tableLabel(scanned) }
      : null;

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
        <MenuOrdering branch={branch} publicToken={token} table={table} />
      )}

      <footer className="mt-auto pt-4 text-center text-xs text-muted-foreground">
        Powered by Restaurant SaaS · QR menu
      </footer>
    </main>
  );
}
