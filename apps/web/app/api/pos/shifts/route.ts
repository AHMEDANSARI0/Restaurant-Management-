import { NextResponse, type NextRequest } from "next/server";
import { cookies } from "next/headers";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/admin";
import { PIN_SESSION_COOKIE, verifyPinSession } from "@/lib/session";
import { loadShiftSummary } from "@/lib/payments/shift";
import { writeAudit } from "@/lib/audit";
import { error as logError } from "@/lib/logger";
import { originGuard } from "@/lib/http/origin";

const openSchema = z.object({
  action: z.literal("open"),
  openingFloatMinor: z.number().int().min(0).max(100_000_000),
});

const closeSchema = z.object({
  action: z.literal("close"),
  shiftId: z.string().uuid(),
  countedMinor: z.number().int().min(0).max(100_000_000),
  notes: z.string().max(300).optional(),
});

const bodySchema = z.union([openSchema, closeSchema]);

async function currentSession() {
  const cookieStore = await cookies();
  const token = cookieStore.get(PIN_SESSION_COOKIE)?.value;
  return token ? verifyPinSession(token) : null;
}

export async function GET(request: NextRequest): Promise<NextResponse> {
  const session = await currentSession();
  if (!session || !session.tenantId || !session.branchId) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const wantsSummary = request.nextUrl.searchParams.get("summary") === "1";
  const shiftId = request.nextUrl.searchParams.get("shiftId") ?? undefined;
  const summary = await loadShiftSummary(session.tenantId, session.branchId, shiftId);

  if (!wantsSummary) {
    return NextResponse.json({ shift: summary && summary.status === "open" ? summary : null });
  }

  return NextResponse.json({ summary });
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const csrf = originGuard(request);
  if (csrf) return csrf;

  const session = await currentSession();
  if (!session || !session.tenantId || !session.branchId) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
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

  const supabase = createAdminClient();

  if (parsed.data.action === "open") {
    const { data, error } = await supabase.rpc("open_cash_shift", {
      p_tenant: session.tenantId,
      p_branch: session.branchId,
      p_device: null,
      p_float_minor: parsed.data.openingFloatMinor,
      p_by: session.profileId,
    });

    if (error) {
      const conflict = error.message.includes("already open");
      return NextResponse.json(
        { error: conflict ? "shift_already_open" : "shift_open_failed" },
        { status: conflict ? 409 : 500 },
      );
    }

    await writeAudit({
      tenantId: session.tenantId,
      actorId: session.profileId,
      action: "shift.opened",
      entityType: "cash_shift",
      entityId: String(data),
      after: { openingFloatMinor: parsed.data.openingFloatMinor },
    });

    return NextResponse.json({ shiftId: data });
  }

  const { data, error } = await supabase.rpc("close_cash_shift", {
    p_shift: parsed.data.shiftId,
    p_counted_minor: parsed.data.countedMinor,
    p_by: session.profileId,
    p_notes: parsed.data.notes ?? null,
  });

  if (error) {
    logError("pos.shift.close_failed", { error: error.message });
    const conflict = error.message.includes("already closed");
    return NextResponse.json(
      { error: conflict ? "shift_already_closed" : "shift_close_failed" },
      { status: conflict ? 409 : 500 },
    );
  }

  const row = (Array.isArray(data) ? data[0] : data) as {
    shift_id: string;
    expected_minor: number;
    counted_minor: number;
    variance_minor: number;
  };

  await writeAudit({
    tenantId: session.tenantId,
    actorId: session.profileId,
    action: "shift.closed",
    entityType: "cash_shift",
    entityId: parsed.data.shiftId,
    after: {
      expectedMinor: Number(row.expected_minor),
      countedMinor: Number(row.counted_minor),
      varianceMinor: Number(row.variance_minor),
    },
  });

  return NextResponse.json({
    shiftId: row.shift_id,
    expectedMinor: Number(row.expected_minor),
    countedMinor: Number(row.counted_minor),
    varianceMinor: Number(row.variance_minor),
  });
}
