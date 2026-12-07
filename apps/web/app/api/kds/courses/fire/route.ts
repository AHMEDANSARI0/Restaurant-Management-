import { NextResponse, type NextRequest } from "next/server";
import { cookies } from "next/headers";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/admin";
import { PIN_SESSION_COOKIE, verifyPinSession } from "@/lib/session";
import { writeAudit } from "@/lib/audit";
import { error as logError } from "@/lib/logger";
import { parseCourse } from "@/lib/pos/courses";
import { originGuard } from "@/lib/http/origin";

/**
 * Phase 30 — kitchen "Fire course" dabata hai.
 *
 * Course 1 khud chalta hai; 2, 3, 4 hold rehte hain. Jab pehla course nikal jaye
 * to kitchen agla fire karta hai — us waqt lines par `fired_at` lag jata hai.
 */

const bodySchema = z.object({
  orderId: z.string().uuid(),
  courseNo: z.number().int().min(1).max(9),
});

export async function POST(request: NextRequest): Promise<NextResponse> {
  const csrf = originGuard(request);
  if (csrf) return csrf;

  const cookieStore = await cookies();
  const token = cookieStore.get(PIN_SESSION_COOKIE)?.value;
  const session = token ? await verifyPinSession(token) : null;

  if (!session || !session.tenantId) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }

  const parsed = bodySchema.safeParse(raw);
  if (!parsed.success) return NextResponse.json({ error: "validation_failed" }, { status: 400 });

  const courseNo = parseCourse(parsed.data.courseNo);
  const supabase = createAdminClient();

  const { data, error } = await supabase.rpc("fire_course", {
    p_payload: {
      tenant_id: session.tenantId,
      order_id: parsed.data.orderId,
      course_no: courseNo,
      actor_id: session.profileId,
    },
  });

  if (error) {
    logError("kds.fire_course.failed", { error: error.message });
    return NextResponse.json({ error: "fire_failed", message: error.message }, { status: 409 });
  }

  const fired = Number(data ?? 0);

  await writeAudit({
    tenantId: session.tenantId,
    actorId: session.profileId,
    action: "kds.course_fired",
    entityType: "order",
    entityId: parsed.data.orderId,
    after: { course: courseNo, lines: fired },
    correlationId: request.headers.get("x-correlation-id"),
  });

  return NextResponse.json({ fired, courseNo });
}
