import { NextResponse, type NextRequest } from "next/server";
import { cookies } from "next/headers";
import { z } from "zod";
import { loadTableByQrToken } from "@/lib/tables/data";
import {
  checkGuestToken,
  createServiceRequest,
  joinGuest,
  loadOpenSession,
  openSession,
} from "@/lib/tables/sessions-data";
import { loadTableContext, logQrAttempt } from "@/lib/qr/data";
import { isSessionUsable, SERVICE_KINDS } from "@/lib/tables/sessions";
import { rateLimit } from "@/lib/ratelimit";
import { createHash } from "node:crypto";
import { error as logError } from "@/lib/logger";

import { DEVICE_COOKIE, GUEST_COOKIE, GUEST_COOKIE_OPTIONS as cookieOptions } from "@/lib/tables/guest-cookie";

const bodySchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("join"), tableToken: z.string().min(8).max(40) }),
  /** Phase 46.5: naya signed QR — token server par verify hota hai, qr_token browser ko nahi jata. */
  z.object({ action: z.literal("join-signed"), token: z.string().min(20).max(800) }),
  z.object({
    action: z.literal("service"),
    kind: z.enum(SERVICE_KINDS),
    note: z.string().trim().max(200).optional(),
  }),
  z.object({ action: z.literal("leave") }),
]);

function fingerprint(request: NextRequest): string {
  const forwarded = request.headers.get("x-forwarded-for") ?? "";
  const ip = forwarded.split(",")[0]?.trim() || request.headers.get("x-real-ip") || "unknown";
  const agent = request.headers.get("user-agent") ?? "";
  return createHash("sha256").update(`${ip}|${agent}`).digest("hex").slice(0, 32);
}

export async function GET(): Promise<NextResponse> {
  const cookieStore = await cookies();
  const token = cookieStore.get(GUEST_COOKIE)?.value;
  if (!token) return NextResponse.json({ active: false });

  const session = await checkGuestToken(token);
  if (!session || !session.usable) return NextResponse.json({ active: false });

  return NextResponse.json({
    active: true,
    label: session.label,
    tableId: session.tableId,
    tableSessionId: session.tableSessionId,
  });
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }

  const parsed = bodySchema.safeParse(raw);
  if (!parsed.success) return NextResponse.json({ error: "validation_failed" }, { status: 400 });

  const cookieStore = await cookies();
  const limited = await rateLimit(`guest:${fingerprint(request)}`, 20, 60);
  if (!limited.allowed) return NextResponse.json({ error: "too_many" }, { status: 429 });

  if (parsed.data.action === "leave") {
    cookieStore.delete(GUEST_COOKIE);
    return NextResponse.json({ ok: true });
  }

  if (parsed.data.action === "join-signed") {
    const context = await loadTableContext(parsed.data.token);
    if (!context) return NextResponse.json({ error: "invalid_token" }, { status: 404 });
    if (!context.onlineOrdering) return NextResponse.json({ error: "ordering_disabled" }, { status: 403 });

    let sessionId = context.sessionId;
    if (!sessionId) {
      const opened = await openSession({
        tenantId: context.tenantId,
        branchId: context.branchId,
        tableId: context.tableId,
        guestCount: 1,
        idleMinutes: 180,
        profileId: null,
      });
      if (!opened.ok) return NextResponse.json({ error: "session_failed" }, { status: 409 });
      sessionId = opened.sessionId;
    }

    const joined = await joinGuest({
      tableSessionId: sessionId,
      deviceRaw: request.headers.get("user-agent"),
    });

    if (!joined.ok) return NextResponse.json({ error: joined.error }, { status: 409 });

    cookieStore.set(GUEST_COOKIE, joined.token, cookieOptions);
    await logQrAttempt({
      tenantId: context.tenantId,
      branchId: context.branchId,
      tableId: context.tableId,
      outcome: "opened",
      reason: joined.label,
      ipHash: fingerprint(request),
    });

    return NextResponse.json({ ok: true, label: joined.label, tableId: context.tableId });
  }

  if (parsed.data.action === "service") {
    const token = cookieStore.get(GUEST_COOKIE)?.value;
    const session = token ? await checkGuestToken(token) : null;
    if (!session || !session.usable) {
      return NextResponse.json({ error: "session_required" }, { status: 409 });
    }

    const result = await createServiceRequest({
      tenantId: session.tenantId,
      tableId: session.tableId,
      sessionId: session.tableSessionId,
      guestSessionId: session.guestSessionId,
      kind: parsed.data.kind,
      note: parsed.data.note ?? null,
    });

    return NextResponse.json({ ok: result.ok, duplicate: result.duplicate }, { status: result.ok ? 200 : 500 });
  }

  const table = await loadTableByQrToken(parsed.data.tableToken);
  if (!table) return NextResponse.json({ error: "unknown_table" }, { status: 404 });

  const session = await loadOpenSession(table.tenantId, table.id);
  if (!session || !isSessionUsable(session)) {
    return NextResponse.json({ error: "session_closed" }, { status: 409 });
  }

  const device = cookieStore.get(DEVICE_COOKIE)?.value ?? fingerprint(request);
  const joined = await joinGuest({ tableSessionId: session.id, deviceRaw: device });

  if (!joined.ok) {
    logError("guest.join_failed", { error: joined.error });
    return NextResponse.json({ error: joined.error }, { status: 409 });
  }

  cookieStore.set(GUEST_COOKIE, joined.token, { ...cookieOptions, maxAge: 60 * 60 * 6 });
  cookieStore.set(DEVICE_COOKIE, device, { ...cookieOptions, maxAge: 60 * 60 * 24 * 30 });

  return NextResponse.json({ ok: true, label: joined.label, tableCode: session.tableCode });
}
