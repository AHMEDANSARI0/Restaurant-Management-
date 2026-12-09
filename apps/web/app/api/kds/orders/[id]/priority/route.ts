import { NextResponse, type NextRequest } from "next/server";
import { cookies } from "next/headers";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/admin";
import { PIN_SESSION_COOKIE, verifyPinSession } from "@/lib/session";
import { originGuard } from "@/lib/http/origin";
import { writeAudit } from "@/lib/audit";

const bodySchema = z.object({ priority: z.boolean() });

/** Phase 53 — rush flag: KDS par sab se pehle. */
export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  const guard = originGuard(request);
  if (guard) return guard;

  const cookieStore = await cookies();
  const token = cookieStore.get(PIN_SESSION_COOKIE)?.value;
  const session = token ? await verifyPinSession(token) : null;
  if (!session?.tenantId) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const { id } = await context.params;
  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }

  const parsed = bodySchema.safeParse(raw);
  if (!parsed.success) return NextResponse.json({ error: "invalid_body" }, { status: 400 });

  const admin = createAdminClient();
  const { data, error } = await admin.rpc("kds_set_priority", {
    p_order: id,
    p_priority: parsed.data.priority,
    p_actor: session.profileId ?? null,
  });

  if (error) {
    const status = error.code === "23514" ? 409 : error.code === "P0002" ? 404 : 500;
    return NextResponse.json({ error: "priority_failed", message: error.message }, { status });
  }

  await writeAudit({
    tenantId: session.tenantId,
    actorId: session.profileId,
    action: parsed.data.priority ? "kds.rush_on" : "kds.rush_off",
    entityType: "order",
    entityId: id,
  });

  return NextResponse.json({ ok: true, priority: Boolean(data) });
}
