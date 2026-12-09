import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { PIN_SESSION_COOKIE, verifyPinSession } from "@/lib/session";
import { getActor } from "@/lib/auth/actor";
import { resolveAdminScope } from "@/lib/reports/access";
import { loadOrderDocument } from "@/lib/print/load";
import { buildInvoiceLayout, moneyText, pageLabel, qtyText } from "@/lib/print/pdf-layout";
import { invoiceNumberFor } from "@/lib/print/invoice-number";

export const dynamic = "force-dynamic";

/**
 * Phase 59 — A4 invoice ka print page.
 *
 * Kyun PDF ke saath ye bhi: (1) Urdu browser font se theek chhapti hai (PDF ke
 * built-in font mein nahi), (2) printer driver ke margin/page size owner ke
 * control mein rehte hain, (3) Ctrl+P se turant kaam — file download ki zaroorat
 * nahi.
 *
 * Print CSS `globals.css` mein `.print-sheet` / `@media print` ke saath hai.
 */
export default async function InvoicePrintPage({ params }: { params: Promise<{ orderId: string }> }) {
  const cookieStore = await cookies();
  const token = cookieStore.get(PIN_SESSION_COOKIE)?.value;
  const session = token ? await verifyPinSession(token) : null;

  let tenantId: string | null = session?.tenantId ?? null;
  if (!tenantId) {
    const actor = await getActor();
    tenantId = actor?.tenantId ?? null;
  }
  if (!tenantId) {
    const scope = await resolveAdminScope();
    tenantId = scope?.tenantId ?? null;
  }
  if (!tenantId) redirect("/pin?error=session-required");

  const { orderId } = await params;
  const document = await loadOrderDocument(tenantId, orderId);
  if (!document) notFound();

  const { order, branding } = document;
  const invoiceNumber = invoiceNumberFor(order.businessDate, order.orderNumber);

  const layout = buildInvoiceLayout({
    tenantName: branding.tenantName,
    branchName: branding.branchName,
    invoiceNumber,
    issuedAt: order.createdAt,
    orderNumber: order.orderNumber,
    tableLabel: order.tableLabel,
    customerName: order.customerName,
    currencySymbol: order.currency.symbol,
    currencyExponent: order.currencyExponent,
    lines: order.lines.map((line) => ({
      name: line.name,
      quantityMilli: line.quantityMilli,
      unitPriceMinor: line.unitPriceMinor,
      totalMinor: line.totalMinor,
      note: line.modifiers.length > 0 ? line.modifiers.join(", ") : null,
    })),
    subtotalMinor: order.subtotalMinor,
    discountMinor: order.discountMinor,
    serviceChargeMinor: order.serviceChargeMinor,
    taxMinor: order.taxMinor,
    tipMinor: order.tipMinor,
    totalMinor: order.totalMinor,
    paidMinor: order.paidMinor ?? 0,
    footer: branding.footer || null,
  });

  return (
    <main className="print-sheet mx-auto max-w-3xl p-6 text-black">
      <div className="no-print mb-4 flex flex-wrap gap-2 text-sm">
        <a href={`/api/invoices/${orderId}`} className="rounded-md border px-3 py-2 min-h-[44px]">
          Download PDF
        </a>
        <a href={`/api/invoices/${orderId}?size=A5`} className="rounded-md border px-3 py-2 min-h-[44px]">
          Download A5
        </a>
        <a href="/pos" className="rounded-md border px-3 py-2 min-h-[44px]">
          Back to POS
        </a>
      </div>

      <header className="flex flex-wrap items-start justify-between gap-4 border-b pb-3">
        <div>
          <h1 className="text-2xl font-bold tracking-wide">{layout.meta.title}</h1>
          <p className="mt-1 text-base font-semibold">{layout.meta.tenantName}</p>
          <p className="text-sm">{layout.meta.branchName}</p>
          {layout.meta.addressLine && <p className="text-xs text-neutral-700">{layout.meta.addressLine}</p>}
          {layout.meta.phoneLine && <p className="text-xs text-neutral-700">{layout.meta.phoneLine}</p>}
        </div>
        <div className="text-right text-sm">
          <p className="font-mono text-base font-semibold">{layout.meta.invoiceNumber}</p>
          <p>{layout.meta.issuedAt}</p>
          <p className="text-xs text-neutral-700">{layout.meta.orderLine}</p>
          {layout.meta.customerLine && <p className="text-xs">{layout.meta.customerLine}</p>}
        </div>
      </header>

      {layout.pages.map((page) => (
        <section key={page.pageNo} className="mt-4">
          <table className="w-full border-collapse text-sm">
            <thead>
              <tr className="border-b text-left">
                <th className="py-1">{layout.headerRow.name}</th>
                <th className="w-16 py-1 text-right">{layout.headerRow.qty}</th>
                <th className="w-24 py-1 text-right">{layout.headerRow.amount}</th>
              </tr>
            </thead>
            <tbody>
              {page.lines.map((line, index) => (
                <tr key={`${page.pageNo}-${index}`} className="align-top">
                  <td className={line.isContinuation ? "py-0.5 pl-4 text-xs text-neutral-700" : "py-1"}>
                    {line.isContinuation ? line.text.trim() : line.text}
                  </td>
                  <td className="py-1 text-right tabular-nums" />
                  <td className="py-1 text-right tabular-nums">{line.amount}</td>
                </tr>
              ))}
            </tbody>
          </table>

          {page.showTotals && (
            <div className="mt-4 flex justify-end">
              <table className="w-72 text-sm">
                <tbody>
                  {layout.totals.rows.map((row) => (
                    <tr key={row.label}>
                      <td className="py-0.5">{row.label}</td>
                      <td className="py-0.5 text-right tabular-nums">{row.amount}</td>
                    </tr>
                  ))}
                  <tr className="border-t font-semibold">
                    <td className="py-1">TOTAL</td>
                    <td className="py-1 text-right tabular-nums">{layout.totals.total}</td>
                  </tr>
                  <tr>
                    <td className="py-0.5 text-neutral-700">Paid</td>
                    <td className="py-0.5 text-right tabular-nums text-neutral-700">{layout.totals.paid}</td>
                  </tr>
                  <tr>
                    <td className="py-0.5 text-neutral-700">Balance</td>
                    <td className="py-0.5 text-right tabular-nums text-neutral-700">{layout.totals.balance}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          )}

          <p className="mt-3 text-xs text-neutral-600">{pageLabel(page)}</p>
        </section>
      ))}

      {layout.footer && <p className="mt-4 border-t pt-2 text-center text-xs">{layout.footer}</p>}

      <p className="mt-2 text-center text-[10px] text-neutral-500">
        {moneyText(order.totalMinor, order.currency.symbol, order.currencyExponent)} ·{" "}
        {order.lines.length} lines · qty {qtyText(order.lines.reduce((sum, line) => sum + line.quantityMilli, 0))}
      </p>
    </main>
  );
}
