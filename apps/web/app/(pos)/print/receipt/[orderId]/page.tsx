import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { PIN_SESSION_COOKIE, verifyPinSession } from "@/lib/session";
import { loadOrderDocument } from "@/lib/print/load";
import { buildReceipt } from "@/lib/print/documents";
import { AutoPrint } from "@/components/print/auto-print";

export const dynamic = "force-dynamic";

export default async function ReceiptPage({ params }: { params: Promise<{ orderId: string }> }) {
  const cookieStore = await cookies();
  const token = cookieStore.get(PIN_SESSION_COOKIE)?.value;
  const session = token ? await verifyPinSession(token) : null;

  if (!session || !session.tenantId) {
    redirect("/pin?error=session-required");
  }

  const { orderId } = await params;
  const document = await loadOrderDocument(session.tenantId, orderId);
  if (!document) notFound();

  const receipt = buildReceipt(document.order, document.branding);

  return (
    <main className="mx-auto max-w-sm p-4 font-mono text-sm text-black">
      <style>{`
        @media print {
          .no-print { display: none !important; }
          @page { margin: 6mm; }
          body { background: #fff; }
        }
      `}</style>
      <AutoPrint enabled={false} />
      <header className="border-b border-dashed pb-2 text-center">
        <h1 className="text-base font-bold">{receipt.title}</h1>
        {receipt.header.map((line) => (
          <p key={line} className="text-xs">
            {line}
          </p>
        ))}
      </header>

      <ul className="divide-y divide-dashed py-2">
        {receipt.lines.map((line, index) => (
          <li key={`${line.name}-${index}`} className="py-2">
            <div className="flex justify-between gap-2">
              <span>
                {line.quantity} × {line.name}
              </span>
              <span>{line.amount}</span>
            </div>
            {line.modifiers.length > 0 && (
              <p className="text-xs text-neutral-600">{line.modifiers.join(", ")}</p>
            )}
          </li>
        ))}
      </ul>

      <dl className="border-t border-dashed py-2 text-sm">
        {receipt.totals.map((row) => (
          <div
            key={row.label}
            className={`flex justify-between ${row.emphasis ? "border-t border-dashed pt-1 text-base font-bold" : "text-xs"}`}
          >
            <dt>{row.label}</dt>
            <dd>{row.amount}</dd>
          </div>
        ))}
      </dl>

      {(receipt.payments.length > 0 || receipt.balance) && (
        <dl className="border-t border-dashed py-2 text-xs">
          {receipt.payments.map((row) => (
            <div key={row.label} className="flex justify-between">
              <dt>{row.label}</dt>
              <dd>{row.amount}</dd>
            </div>
          ))}
          {receipt.balance && (
            <div className="flex justify-between border-t border-dashed pt-1 text-sm font-bold">
              <dt>{receipt.balance.label}</dt>
              <dd>{receipt.balance.amount}</dd>
            </div>
          )}
        </dl>
      )}

      {receipt.taxLines.length > 0 && (
        <section className="border-t border-dashed py-2 text-xs">
          <p className="font-semibold">Tax breakdown</p>
          {receipt.taxLines.map((row) => (
            <div key={row.label} className="flex justify-between">
              <span>{row.label}</span>
              <span>{row.amount}</span>
            </div>
          ))}
        </section>
      )}

      {receipt.footer && (
        <footer className="whitespace-pre-line border-t border-dashed pt-2 text-center text-xs">
          {receipt.footer}
        </footer>
      )}
    </main>
  );
}
