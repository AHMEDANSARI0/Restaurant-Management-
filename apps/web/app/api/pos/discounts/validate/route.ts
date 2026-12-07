import { NextResponse, type NextRequest } from "next/server";
import { cookies } from "next/headers";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/admin";
import { PIN_SESSION_COOKIE, verifyPinSession } from "@/lib/session";
import { normalizeCode } from "@/lib/discounts/math";
import { error as logError } from "@/lib/logger";
import { originGuard } from "@/lib/http/origin";

const bodySchema = z.object({
  code: z.string().min(2).max(32),
  subtotalMinor: z.number().int().min(0).max(1_000_000_000),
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
  if (!parsed.success) {
    return NextResponse.json({ error: "validation_failed" }, { status: 400 });
  }

  const supabase = createAdminClient();
  const { data, error } = await supabase.rpc("preview_discount", {
    p_tenant: session.tenantId,
    p_code: normalizeCode(parsed.data.code),
    p_subtotal_minor: parsed.data.subtotalMinor,
  });

  if (error) {
    logError("pos.discount.preview_failed", { error: error.message });
    return NextResponse.json({ error: "check_failed" }, { status: 500 });
  }

  return NextResponse.json(data ?? { ok: false, error: "unknown_code" });
}
