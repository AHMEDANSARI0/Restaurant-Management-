import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { loadRunByToken, setRunStatus } from "@/lib/delivery/data";
import { canTransition, isToken, isRunStatus } from "@/lib/delivery/runs";
import { rateLimit } from "@/lib/ratelimit";
import { error as logError } from "@/lib/logger";

/**
 * Phase 37 — rider ka endpoint (token hi chabi hai, session nahi).
 *
 *   GET  /api/rider/<token>          → halat, pata, order
 *   POST /api/rider/<token>          → { status, note? }
 *
 * Token 32 hex hai — guess namumkin. Rate limit take-link kisi ko na de.
 */

const postSchema = z.object({
  status: z.enum(["assigned", "picked", "on_way", "delivered", "failed"]),
  note: z.string().trim().max(200).optional(),
});

export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ token: string }> },
): Promise<NextResponse> {
  const { token } = await context.params;
  if (!isToken(token)) return NextResponse.json({ error: "not_found" }, { status: 404 });

  const run = await loadRunByToken(token);
  if (!run) return NextResponse.json({ error: "not_found" }, { status: 404 });

  return NextResponse.json({
    orderNumber: run.orderNumber,
    status: run.status,
    address: run.address,
    landmark: run.landmark,
    etaMinutes: run.etaMinutes,
  });
}

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ token: string }> },
): Promise<NextResponse> {
  const { token } = await context.params;
  if (!isToken(token)) return NextResponse.json({ error: "not_found" }, { status: 404 });

  const limited = await rateLimit(`rider:${token.slice(0, 12)}`, 30, 60);
  if (!limited.allowed) return NextResponse.json({ error: "too_many" }, { status: 429 });

  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }

  const parsed = postSchema.safeParse(raw);
  if (!parsed.success) return NextResponse.json({ error: "validation_failed" }, { status: 400 });

  const run = await loadRunByToken(token);
  if (!run) return NextResponse.json({ error: "not_found" }, { status: 404 });

  if (run.status !== parsed.data.status && !canTransition(run.status, parsed.data.status)) {
    return NextResponse.json({ error: "invalid_transition", from: run.status }, { status: 409 });
  }

  if (!isRunStatus(parsed.data.status)) return NextResponse.json({ error: "invalid_status" }, { status: 400 });

  const result = await setRunStatus(token, parsed.data.status, parsed.data.note ?? null);
  if (!result.ok) {
    logError("rider.status_failed", { error: result.error });
    return NextResponse.json({ error: "update_failed" }, { status: 500 });
  }

  return NextResponse.json({ ok: true, status: result.status });
}
