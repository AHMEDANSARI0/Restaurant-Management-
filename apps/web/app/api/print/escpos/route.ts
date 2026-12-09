import { NextResponse, type NextRequest } from "next/server";
import { cookies } from "next/headers";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/admin";
import { PIN_SESSION_COOKIE, verifyPinSession } from "@/lib/session";
import { error as logError, info } from "@/lib/logger";
import { buildKot, buildReceipt, toBase64 } from "@/lib/print/escpos";
import { loadOrderDocument } from "@/lib/print/load";
import { originGuard } from "@/lib/http/origin";
import { requireModule } from "@/lib/modules/guard";
import { decidePrintRoute } from "@/lib/print/routing-data";
import { charsetBytes, type PrinterCharset } from "@/lib/print/routing-core";

/**
 * Phase 36 — browser ke baghair printer (ESC/POS).
 *
 * Browser se printer tak seedha rasta nahi hota, is liye:
 *   browser → ye API → local agent (`npm run print:agent`) → printer (port 9100)
 *
 * Agent sirf localhost par sunti hai; printer ki setting server par rehti hai
 * (browser ko kuch pata nahi hota).
 */

const bodySchema = z.object({
  kind: z.enum(["receipt", "kot", "test"]),
  orderId: z.string().uuid().optional(),
  /** KOT sirf ek course ka (Fire course ke waqt). */
  courseOnly: z.number().int().min(1).max(9).optional(),
  /** Receipt ke saath cash drawer kholein. */
  openDrawer: z.boolean().optional(),
  /** Phase 58 — KOT kis station ka hai (kitchen, bar, grill…). */
  station: z.string().min(1).max(30).optional(),
  /** Phase 58 — receipt ki zubaan (Urdu sirf pc864 printer par asal mein chhapti hai). */
  language: z.enum(["en", "ur"]).optional(),
  /** Agent ka pata (default: env ya 127.0.0.1:17777). */
  agentUrl: z.string().url().optional(),
});

/** Printer ki test line (ASCII — yahi bytes /test par jate hain). */
const TEST_LINE = `${String.fromCharCode(27)}@${String.fromCharCode(27)}a${String.fromCharCode(1)}Test line\n\n\n${String.fromCharCode(29)}V${String.fromCharCode(65)}${String.fromCharCode(3)}`;

function agentBase(): string {
  return (process.env.PRINT_AGENT_URL ?? "http://127.0.0.1:17777").replace(/\/$/, "");
}

async function sendToAgent(
  bytesBase64: string,
  printerTarget?: string | null,
): Promise<{ ok: boolean; status: number; body: unknown }> {
  try {
    const response = await fetch(`${agentBase()}/print`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        bytesBase64,
        printer: printerTarget ?? process.env.PRINT_PRINTER ?? undefined,
      }),
      cache: "no-store",
    });

    return { ok: response.ok, status: response.status, body: await response.json().catch(() => ({})) };
  } catch (error) {
    return {
      ok: false,
      status: 0,
      body: {
        error: "agent_offline",
        message:
          "The print agent is not running. On the POS machine: npm run print:agent",
        detail: error instanceof Error ? error.message : String(error),
      },
    };
  }
}

export async function GET(): Promise<NextResponse> {
  // Settings screen ke liye: agent chalu hai ya nahi
  try {
    const response = await fetch(`${agentBase()}/health`, { cache: "no-store" });
    const body = await response.json().catch(() => ({}));
    return NextResponse.json({ agent: agentBase(), reachable: response.ok, ...body });
  } catch {
    return NextResponse.json({
      agent: agentBase(),
      reachable: false,
      message: "The print agent is not running — npm run print:agent",
    });
  }
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const csrf = originGuard(request);
  if (csrf) return csrf;

  const cookieStore = await cookies();
  const token = cookieStore.get(PIN_SESSION_COOKIE)?.value;
  const session = token ? await verifyPinSession(token) : null;

  if (!session || !session.tenantId) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  // Phase 58 — printing plan ka hissa hai ya nahi (API par bhi gate).
  const blocked = await requireModule(session.tenantId, "printing");
  if (blocked) return blocked;

  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }

  const parsed = bodySchema.safeParse(raw);
  if (!parsed.success) return NextResponse.json({ error: "validation_failed" }, { status: 400 });

  const { kind, orderId } = parsed.data;

  if (kind === "test") {
    const { decision: testRoute } = await decidePrintRoute({
      tenantId: session.tenantId,
      branchId: session.branchId,
      kind: "receipt",
    });
    const result = await sendToAgent(toBase64(TEST_LINE), testRoute.printer?.target ?? null);
    return NextResponse.json({ ok: result.ok, agent: result.body }, { status: result.ok ? 200 : 502 });
  }

  if (!orderId) return NextResponse.json({ error: "order_required" }, { status: 400 });

  const admin = createAdminClient();

  const { data: order, error: orderError } = await admin
    .from("orders")
    .select("id, order_number, table_label, created_at, currency, order_type")
    .eq("tenant_id", session.tenantId)
    .eq("id", orderId)
    .maybeSingle();

  if (orderError) {
    logError("print.escpos.order_failed", { error: orderError.message });
    return NextResponse.json({ error: "order_failed" }, { status: 500 });
  }
  if (!order) return NextResponse.json({ error: "not_found" }, { status: 404 });

  const { data: items } = await admin
    .from("order_items")
    .select("id, name, name_ur, quantity_milli, total_minor, notes, course_no, fired_at")
    .eq("tenant_id", session.tenantId)
    .eq("order_id", orderId)
    .order("line_no");

  const { data: modifiers } = await admin
    .from("order_item_modifiers")
    .select("order_item_id, name")
    .eq("tenant_id", session.tenantId)
    .in("order_item_id", (items ?? []).map((item) => item.id));

  const modifiersByLine = new Map<string, string[]>();
  for (const modifier of modifiers ?? []) {
    const list = modifiersByLine.get(modifier.order_item_id as string) ?? [];
    list.push(modifier.name as string);
    modifiersByLine.set(modifier.order_item_id as string, list);
  }

  // Phase 58 — printer routing: station ka printer (fallback ke sath).
  // Phase 60 — ye faisla **bytes banane se pehle** hota hai, kyunki printer ka
  // charset hi batata hai Urdu (pc864) bhejni hai ya roman (pc437) mein.
  const { decision } = await decidePrintRoute({
    tenantId: session.tenantId,
    branchId: session.branchId,
    kind: kind === "kot" ? "kot" : "receipt",
    station: kind === "kot" ? (parsed.data.station ?? "kitchen") : "receipt",
  });
  const routeCharset: PrinterCharset = decision.printer?.charset ?? "pc437";

  let bytesBase64: string;

  if (kind === "kot") {
    const [{ data: settings }, { data: branch }] = await Promise.all([
      admin.from("tenant_settings").select("key, value").eq("tenant_id", session.tenantId),
      session.branchId
        ? admin.from("branches").select("name").eq("tenant_id", session.tenantId).eq("id", session.branchId).maybeSingle()
        : Promise.resolve({ data: null }),
    ]);

    const settingsMap = new Map<string, unknown>(
      (settings ?? []).map((row) => [String(row.key), row.value]),
    );
    const restaurantName = String(settingsMap.get("receipt_header") ?? "") || "Restaurant";

    bytesBase64 = toBase64(
      buildKot({
        restaurantName,
        orderNumber: Number(order.order_number),
        tableLabel: order.table_label as string | null,
        createdAt: String(order.created_at),
        notes: null,
        courseOnly: parsed.data.courseOnly ?? null,
        // Phase 60 — kitchen printer Urdu janta ho to item ka Urdu naam chhapega.
        language: (parsed.data.language ?? "en") as "en" | "ur",
        support: routeCharset === "pc864" ? "pc864" : "pc437",
        lines: (items ?? []).map((item) => ({
          name: item.name as string,
          nameUr: (item.name_ur as string | null) ?? null,
          quantityMilli: Number(item.quantity_milli),
          notes: (item.notes as string | null) ?? null,
          course: Number(item.course_no ?? 1),
          held: (item.course_no ?? 1) > 1 && !item.fired_at,
          modifiers: modifiersByLine.get(item.id as string) ?? [],
        })),
      }),
    );

    void branch;
  } else {
    // Receipt: HTML receipt wala hi data (branding, settings, payments)
    const document = await loadOrderDocument(session.tenantId, orderId);

    if (!document) return NextResponse.json({ error: "not_found" }, { status: 404 });

    bytesBase64 = toBase64(
      buildReceipt({
        restaurantName: document.branding.tenantName,
        branchName: document.branding.branchName,
        orderNumber: document.order.orderNumber,
        tableLabel: document.order.tableLabel,
        createdAt: document.order.createdAt,
        currencySymbol: document.order.currency.symbol,
        lines: document.order.lines.map((line) => ({
          name: line.name,
          // Phase 60 — Urdu naam ka snapshot (agar us waqt menu par tha).
          nameUr: line.nameUr ?? null,
          quantityMilli: line.quantityMilli,
          totalMinor: line.totalMinor,
        })),
        subtotalMinor: document.order.subtotalMinor,
        discountMinor: document.order.discountMinor,
        serviceChargeMinor: document.order.serviceChargeMinor,
        taxMinor: document.order.taxMinor,
        totalMinor: document.order.totalMinor,
        paidMinor: document.order.paidMinor ?? 0,
        footer: document.branding.footer || null,
        openDrawer: parsed.data.openDrawer ?? false,
        language: parsed.data.language ?? "en",
        // Phase 58 ka route-decided printer charset: pc864 ho to Urdu asal mein chhapti hai.
        support: routeCharset === "pc864" ? "pc864" : "pc437",
      }),
    );
  }

  const printerTarget = decision.printer?.target ?? null;
  const charset: PrinterCharset = routeCharset;

  // Urdu codepage: printer profile pc864 ho to pehle codepage byte bhejein.
  if (charset === "pc864") {
    const prefix = Buffer.from(charsetBytes("pc864"));
    bytesBase64 = Buffer.concat([prefix, Buffer.from(bytesBase64, "base64")]).toString("base64");
  }

  const result = await sendToAgent(bytesBase64, printerTarget);
  if (!result.ok) {
    logError("print.escpos.agent_failed", { status: result.status });
    return NextResponse.json({ ok: false, agent: result.body }, { status: 502 });
  }

  info("print.escpos.sent", {
    kind,
    orderNumber: order.order_number,
    station: decision.station,
    printer: decision.printer?.name ?? null,
    routed: decision.reason,
  });

  return NextResponse.json({
    ok: true,
    kind,
    station: decision.station,
    printer: decision.printer?.name ?? null,
    routeReason: decision.reason,
    agent: result.body,
  });
}
