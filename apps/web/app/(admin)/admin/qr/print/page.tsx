import QRCode from "qrcode";
import { redirect } from "next/navigation";
import { getTr } from "@/lib/i18n/server";
import { resolveAdminScope } from "@/lib/reports/access";

export const dynamic = "force-dynamic";

export default async function QrPrintPage({
  searchParams,
}: {
  searchParams: Promise<{ url?: string }>;
}) {
  const params = await searchParams;
  const tr = await getTr();
  const scope = await resolveAdminScope();
  if (!scope) redirect("/admin/qr?error=no-tenant");

  const url = params.url ?? "";
  if (!/^https?:\/\//.test(url)) redirect("/admin/qr");

  const qrDataUrl = await QRCode.toDataURL(url, { width: 640, margin: 1, errorCorrectionLevel: "M" });

  return (
    <main className="mx-auto max-w-sm p-6 text-center">
      <style>{`
        @media print {
          .no-print { display: none !important; }
          @page { margin: 8mm; }
          body { background: #fff; }
        }
      `}</style>

      <div className="rounded-xl border-2 border-black/80 p-6">
        <h1 className="text-xl font-bold">{scope.branchName}</h1>
        <p className="mt-1 text-sm">{scope.tenantName}</p>

        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={qrDataUrl} alt="QR code" width={260} height={260} className="mx-auto mt-4" />

        <p className="mt-4 text-base font-semibold">{tr("Scan karein aur order karein")}</p>
        <p className="mt-1 text-xs break-all text-black/60">{url}</p>
      </div>

      <p className="no-print mt-4 text-xs text-muted-foreground">
        {tr("Ctrl+P se print karein — card table par rakhne ke liye tayyar hai.")}
      </p>
    </main>
  );
}
