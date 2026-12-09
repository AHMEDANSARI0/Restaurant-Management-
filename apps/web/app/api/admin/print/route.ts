import { NextResponse, type NextRequest } from "next/server";
import { cookies } from "next/headers";
import { z } from "zod";
import { PIN_SESSION_COOKIE, verifyPinSession } from "@/lib/session";
import { originGuard } from "@/lib/http/origin";
import { apiTr } from "@/lib/i18n/api";
import { resolveAdminScope } from "@/lib/reports/access";
import { getActor } from "@/lib/auth/actor";
import { canDo } from "@/lib/auth/permission-service";
import { loadPrintSetup, savePrintSetup } from "@/lib/print/routing-data";
import { writeAudit } from "@/lib/audit";
import { ipFromHeaders } from "@/lib/security/events";

/**
 * Phase 58 — printer routing settings (admin).
 *
 * `settings.edit` chahiye. Save ke baad `/api/print/escpos` naya route use karta
 * hai — koi deploy/reload nahi (settings DB se aati hain).
 */

const bodySchema = z.object({
  printers: z
    .array(
      z.object({
        id: z.string().uuid().nullish(),
        name: z.string().min(1).max(40),
        kind: z.enum(["escpos", "label", "browser"]).default("escpos"),
        target: z.string().min(1).max(200),
        paper: z.enum(["58mm", "80mm", "label40x30"]).default("80mm"),
        charset: z.enum(["pc437", "pc864"]).default("pc437"),
        isActive: z.boolean().default(true),
      }),
    )
    .max(20),
  routes: z
    .array(
      z.object({
        station: z.string().min(1).max(30),
        printerId: z.string().uuid(),
        fallbackPrinterId: z.string().uuid().nullish(),
        printWhenKdsDown: z.boolean().default(false),
        priority: z.number().int().min(1).max(999).default(100),
      }),
    )
    .max(40),
  kdsDownAuto: z.boolean().default(false),
});

export async function GET(request: NextRequest): Promise<NextResponse> {
  const cookieStore = await cookies();
  const token = cookieStore.get(PIN_SESSION_COOKIE)?.value;
  const session = token ? await verifyPinSession(token) : null;
  const scope = await resolveAdminScope();
  const tenantId = session?.tenantId ?? scope?.tenantId ?? null;

  if (!tenantId) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const setup = await loadPrintSetup(tenantId, session?.branchId ?? scope?.branchId ?? null);
  return NextResponse.json(setup);
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const csrf = originGuard(request);
  if (csrf) return csrf;

  const tr = apiTr(request);
  const cookieStore = await cookies();
  const token = cookieStore.get(PIN_SESSION_COOKIE)?.value;
  const pinSession = token ? await verifyPinSession(token) : null;
  const actor = await getActor();
  const scope = await resolveAdminScope();

  const tenantId = pinSession?.tenantId ?? actor?.tenantId ?? scope?.tenantId ?? null;
  const role = pinSession?.role ?? actor?.role ?? "";

  if (!tenantId) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  if (!(await canDo(tenantId, role, "settings.edit"))) {
    return NextResponse.json(
      { error: "forbidden", message: tr("Only an owner or manager can change printing.") },
      { status: 403 },
    );
  }

  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }

  const parsed = bodySchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json({ error: "validation_failed" }, { status: 400 });
  }

  // Duplicate station: ek station ka ek hi route (aakhri jeetta hai).
  const seen = new Set<string>();
  for (const route of parsed.data.routes) {
    const key = route.station.toLowerCase();
    if (seen.has(key)) {
      return NextResponse.json(
        { error: "duplicate_station", message: tr("Each station can have only one printer.") },
        { status: 400 },
      );
    }
    seen.add(key);
  }

  const result = await savePrintSetup({
    tenantId,
    branchId: pinSession?.branchId ?? scope?.branchId ?? null,
    printers: parsed.data.printers,
    routes: parsed.data.routes.map((route) => ({
      station: route.station,
      printerId: route.printerId,
      fallbackPrinterId: route.fallbackPrinterId ?? null,
      printWhenKdsDown: route.printWhenKdsDown,
      priority: route.priority,
    })),
    kdsDownAuto: parsed.data.kdsDownAuto,
  });

  if (!result.ok) {
    return NextResponse.json(
      { error: "save_failed", message: tr("The printer settings could not be saved."), detail: result.error },
      { status: 500 },
    );
  }

  await writeAudit({
    tenantId,
    actorId: actor?.profileId ?? pinSession?.profileId ?? null,
    action: "settings.draft",
    entityType: "print_routes",
    entityId: null,
    after: { printers: parsed.data.printers.length, routes: parsed.data.routes.length },
    ip: ipFromHeaders(request.headers),
  });

  return NextResponse.json({ ok: true });
}
