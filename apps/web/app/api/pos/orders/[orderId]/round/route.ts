import { NextResponse, type NextRequest } from "next/server";
import { cookies } from "next/headers";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/admin";
import { PIN_SESSION_COOKIE, verifyPinSession } from "@/lib/session";
import { originGuard } from "@/lib/http/origin";

/**
 * Phase 56 — order lines par round stamp karna.
 *
 * POS draft ke sath khud karta hai (`lib/pos/round-sync.ts`), magar waiter board
 * aur QR flow apna round alag se bhejte hain — dono isi route par aate hain.
 */
const bodySchema = z.object({
  lineIds: z.array(z.string().uuid()).min(1).max(200),
  round: z.number().int().min(1).max(99),
});

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ orderId: string }> },
): Promise<NextResponse> {
  const csrf = originGuard(request);
  if (csrf) return csrf;

  const cookieStore = await cookies();
  const token = cookieStore.get(PIN_SESSION_COOKIE)?.value;
  const session = token ? await verifyPinSession(token) : null;
  if (!session?.tenantId) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const { orderId } = await context.params;
  if (!/^[0-9a-f-]{36}$/.test(orderId)) {
    return NextResponse.json({ error: "bad_order_id" }, { status: 400 });
  }

  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }

  const parsed = bodySchema.safeParse(raw);
  if (!parsed.success) return NextResponse.json({ error: "validation_failed" }, { status: 400 });

  const admin = createAdminClient();
  const { data, error } = await admin.rpc("order_set_line_round", {
    p_tenant: session.tenantId,
    p_order: orderId,
    p_line_ids: parsed.data.lineIds,
    p_round: parsed.data.round,
  });

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 400 });
  }

  return NextResponse.json({ round: data ?? parsed.data.round });
}
