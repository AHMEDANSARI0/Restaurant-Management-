import QRCode from "qrcode";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { getTr } from "@/lib/i18n/server";
import { PageIntro } from "@/components/page-intro";
import { resolveAdminScope } from "@/lib/reports/access";
import { loadBranchPublicToken, loadTables } from "@/lib/tables/data";
import { tableQrUrl } from "@/lib/tables/board";
import { AutoPrint } from "@/components/print/auto-print";

export const dynamic = "force-dynamic";

/**
 * Phase 22 — har table ka QR, print ke liye tayyar.
 * Table par chipkane wala sticker: bare code + QR + "Scan to order".
 */
export default async function TableQrSheet({
  searchParams,
}: {
  searchParams: Promise<{ only?: string }>;
}) {
  const { only } = await searchParams;
  const tr = await getTr();
  const scope = await resolveAdminScope();
  if (!scope) redirect("/login?next=/admin/tables/qr");

  const [tables, publicToken, headerList] = await Promise.all([
    loadTables(scope.tenantId, scope.branchId),
    loadBranchPublicToken(scope.tenantId, scope.branchId),
    headers(),
  ]);

  const host = headerList.get("host") ?? "localhost:3000";
  const protocol = host.includes("localhost") || host.startsWith("127.") ? "http" : "https";
  const origin = `${protocol}://${host}`;

  const selected = only ? tables.filter((table) => table.id === only) : tables;

  const cards = await Promise.all(
    selected.map(async (table) => {
      const url = publicToken
        ? tableQrUrl(origin, publicToken, table.qrToken)
        : `${origin}/m`;
      const dataUrl = await QRCode.toDataURL(url, { width: 420, margin: 1, errorCorrectionLevel: "M" });
      return { table, url, dataUrl };
    }),
  );

  return (
    <div className="flex flex-col gap-3">
      <div className="no-print flex flex-wrap items-center justify-between gap-2">
        <PageIntro icon="qr" title={tr("Table QR codes")} hint={tr("Har table ka apna QR — customer scan kar ke order kare")} />
        <a href="/admin/tables" className="text-sm underline">
          {tr("Back to tables")}
        </a>
      </div>

      {!publicToken && (
        <p className="rounded-md bg-destructive/10 p-3 text-sm text-destructive">
          {tr("This branch has no public link yet — open the QR menu page once.")}
        </p>
      )}

      {selected.length === 0 && (
        <p className="text-sm text-muted-foreground">{tr("No tables to print — add a table first.")}</p>
      )}

      <AutoPrint enabled={false} />

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        {cards.map(({ table, dataUrl, url }) => (
          <div
            key={table.id}
            className="flex break-inside-avoid flex-col items-center gap-1 rounded-lg border p-3 text-center"
          >
            <p className="font-heading text-lg font-semibold">{table.code}</p>
            {table.name && <p className="text-xs text-muted-foreground">{table.name}</p>}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={dataUrl} alt={`QR for ${table.code}`} width={180} height={180} className="size-[180px]" />
            <p className="text-xs">{tr("Scan to order")}</p>
            <p className="text-[10px] text-muted-foreground">{`${table.seats} ${tr("seats")}`}</p>
            <p className="hidden text-[9px] text-muted-foreground print:block">{url}</p>
          </div>
        ))}
      </div>
    </div>
  );
}
