import { NextResponse, type NextRequest } from "next/server";
import { cookies } from "next/headers";
import { z } from "zod";
import { PIN_SESSION_COOKIE, verifyPinSession } from "@/lib/session";
import { closeSession, confirmOrder, resolveServiceRequest } from "@/lib/tables/sessions-data";
import { error as logError } from "@/lib/logger";
import { originGuard } from "@/lib/http/origin";

const bodySchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("confirm"), orderId: z.string().uuid() }),
  z.object({ action: z.literal("reject"), orderId: z.string().uuid() }),
  z.object({ action: z.literal("resolve"), requestId: z.string().uuid() }),
  z.object({ action: z.literal("close"), tableId: z.string().uuid() }),
]);

export async function POST(request: NextRequest): Promise<NextResponse> {
  const csrf = originGuard(request);
  if (csrf) return csrf;

  const token = (await cookies()).get(PIN_SESSION_COOKIE)?.value;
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

  const input = parsed.data;

  if (input.action === "confirm" || input.action === "reject") {
    const ok = await confirmOrder(session.tenantId, input.orderId, input.action === "confirm");
    if (!ok) logError("pos.confirm_failed", { orderId: input.orderId });
    return NextResponse.json({ ok }, { status: ok ? 200 : 500 });
  }

  if (input.action === "resolve") {
    const ok = await resolveServiceRequest(session.tenantId, input.requestId, session.profileId);
    return NextResponse.json({ ok }, { status: ok ? 200 : 500 });
  }

  const result = await closeSession({ tenantId: session.tenantId, tableId: input.tableId, reason: "staff" });
  return NextResponse.json({ ok: result.ok, closed: result.closed }, { status: result.ok ? 200 : 500 });
}
