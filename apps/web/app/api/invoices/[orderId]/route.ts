import { NextResponse, type NextRequest } from "next/server";
import { cookies } from "next/headers";
import { PIN_SESSION_COOKIE, verifyPinSession } from "@/lib/session";
import { getActor } from "@/lib/auth/actor";
import { resolveAdminScope } from "@/lib/reports/access";
import { loadOrderDocument } from "@/lib/print/load";
import { buildInvoiceLayout } from "@/lib/print/pdf-layout";
import { invoiceFileName, renderInvoicePdf } from "@/lib/print/pdf-writer";
import { invoiceNumberFor } from "@/lib/print/invoice-number";

/**
 * Phase 59 — invoice PDF (asal file, browser ke print dialog par bharosa nahi).
 *
 * Kaun: PIN session (POS/cashier) ya admin user (owner/manager) — dono apne tenant
 * tak mehdood. Filename `invoice-<number>.pdf`; browser usi naam se save karta hai.
 *
 * Urdu note: PDF ka built-in Helvetica Urdu nahi likhta, is liye PDF mein item
 * names Roman/English hain. Urdu receipt ka raasta ESC/POS pc864 hai (Phase 58),
 * aur A4 ka Urdu version print page (`/print/invoice/<id>`) par browser se.
 */

export const dynamic = "force-dynamic";

async function tenantFor(): Promise<{ tenantId: string; branchId: string | null } | null> {
  const cookieStore = await cookies();
  const token = cookieStore.get(PIN_SESSION_COOKIE)?.value;
  const pinSession = token ? await verifyPinSession(token) : null;
  if (pinSession?.tenantId) {
    return { tenantId: pinSession.tenantId, branchId: pinSession.branchId ?? null };
  }

  const actor = await getActor();
  if (actor?.tenantId) return { tenantId: actor.tenantId, branchId: actor.branchId ?? null };

  const scope = await resolveAdminScope();
  if (scope?.tenantId) return { tenantId: scope.tenantId, branchId: scope.branchId };

  return null;
}

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ orderId: string }> },
): Promise<Response> {
  const tenant = await tenantFor();
  if (!tenant) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const { orderId } = await context.params;
  if (!/^[0-9a-f-]{36}$/i.test(orderId)) {
    return NextResponse.json({ error: "invalid_order" }, { status: 400 });
  }

  const document = await loadOrderDocument(tenant.tenantId, orderId);
  if (!document) return NextResponse.json({ error: "not_found" }, { status: 404 });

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
      unitPriceMinor: line.totalMinor,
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
    pageSize: new URL(request.url).searchParams.get("size") === "A5" ? "A5" : "A4",
  });

  const pdf = renderInvoicePdf(layout);

  return new Response(Buffer.from(pdf.text, "latin1"), {
    headers: {
      "content-type": "application/pdf",
      "content-disposition": `attachment; filename="${invoiceFileName(invoiceNumber)}"`,
      "content-length": String(pdf.bytes),
      "cache-control": "no-store",
    },
  });
}
