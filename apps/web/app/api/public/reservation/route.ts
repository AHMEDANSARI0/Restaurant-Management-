import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { cancelReservationByToken } from "@/lib/tables/reservations-data";
import { rateLimit } from "@/lib/ratelimit";

const bodySchema = z.object({ token: z.string().length(32) });

export async function POST(request: NextRequest): Promise<NextResponse> {
  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }

  const parsed = bodySchema.safeParse(raw);
  if (!parsed.success) return NextResponse.json({ error: "validation_failed" }, { status: 400 });

  const limited = await rateLimit(`res-cancel:${parsed.data.token.slice(0, 12)}`, 5, 300);
  if (!limited.allowed) return NextResponse.json({ error: "too_many" }, { status: 429 });

  const ok = await cancelReservationByToken(parsed.data.token);
  return NextResponse.json({ ok }, { status: ok ? 200 : 409 });
}
