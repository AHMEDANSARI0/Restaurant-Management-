import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { PIN_SESSION_COOKIE, verifyPinSession } from "@/lib/session";
import { loadOrderDocument } from "@/lib/print/load";
import { buildKot } from "@/lib/print/documents";
import { AutoPrint } from "@/components/print/auto-print";

export const dynamic = "force-dynamic";

export default async function KotPage({ params }: { params: Promise<{ orderId: string }> }) {
  const cookieStore = await cookies();
  const token = cookieStore.get(PIN_SESSION_COOKIE)?.value;
  const session = token ? await verifyPinSession(token) : null;

  if (!session || !session.tenantId) {
    redirect("/pin?error=session-required");
  }

  const { orderId } = await params;
  const document = await loadOrderDocument(session.tenantId, orderId);
  if (!document) notFound();

  const kot = buildKot(document.order, document.branding);

  return (
    <main className="mx-auto max-w-sm p-4 font-mono text-sm text-black">
      <style>{`
        @media print {
          .no-print { display: none !important; }
          @page { margin: 6mm; }
          body { background: #fff; }
        }
      `}</style>
      <AutoPrint />
      <header className="border-b border-dashed pb-2 text-center">
        <h1 className="text-base font-bold">{kot.title}</h1>
      </header>
      <section className="flex justify-between border-b border-dashed py-2 text-xs">
        {kot.meta.map((item) => (
          <span key={item}>{item}</span>
        ))}
      </section>
      <ul className="divide-y divide-dashed py-2">
        {kot.lines.map((line, index) => (
          <li key={`${line.name}-${index}`} className="py-2">
            <div className="flex justify-between text-base font-bold">
              <span>{line.name}</span>
              <span>×{line.quantity}</span>
            </div>
            {line.modifiers.length > 0 && (
              <p className="text-xs">+ {line.modifiers.join(", ")}</p>
            )}
            {line.notes && <p className="text-xs italic">Note: {line.notes}</p>}
          </li>
        ))}
      </ul>
      {kot.footerNote && (
        <p className="border-t border-dashed pt-2 text-sm font-bold">NOTE: {kot.footerNote}</p>
      )}
      <footer className="pt-2 text-center text-xs">
        {document.order.businessDate} · {document.order.status.replace("_", " ")}
      </footer>
    </main>
  );
}
