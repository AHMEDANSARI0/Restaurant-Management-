import { NextResponse, type NextRequest } from "next/server";
import { enforceLimit, limitHeaders } from "@/lib/api/limit";
import { timingSafeEqual } from "node:crypto";
import { queueDueCampaigns } from "@/lib/campaigns/queue";
import { dispatchPending } from "@/lib/notifications/send";
import { cookies } from "next/headers";
import { PIN_SESSION_COOKIE, verifyPinSession } from "@/lib/session";
import { error as logError } from "@/lib/logger";

export const dynamic = "force-dynamic";

function secretMatches(header: string | null): boolean {
  const expected = process.env.CRON_SECRET?.trim();
  if (!expected || !header) return false;

  const given = header.startsWith("Bearer ") ? header.slice(7) : header;
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

/**
 * Phase 15 — campaigns ka cron entry point.
 *
 *   POST /api/campaigns/dispatch
 *   x-cron-secret: <CRON_SECRET>   (ya Authorization: Bearer <CRON_SECRET>)
 *
 * Kaam: (1) jinka waqt aa gaya hai wo campaigns queue karo, (2) outbox bhejo.
 * Session (owner/manager) se bhi chalta hai — cron ke baghair test karne ke liye.
 */
async function handle(request: NextRequest) {
  const cronOk = secretMatches(request.headers.get("x-cron-secret")) ||
    secretMatches(request.headers.get("authorization"));

  let actor: "cron" | "session" = "cron";
  if (!cronOk) {
    const cookieStore = await cookies();
    const token = cookieStore.get(PIN_SESSION_COOKIE)?.value;
    const session = token ? await verifyPinSession(token) : null;
    if (!session || !["owner", "manager"].includes(session.role)) {
      return NextResponse.json({ error: "unauthorized" }, { status: 401 });
    }
    actor = "session";

    // Phase 21: cron ke ilawa (session se) bar bar chalane par limit.
    const limited = await enforceLimit(`dispatch:${session.profileId}`, 10, 60);
    if (!limited.ok) {
      return NextResponse.json(
        { error: "too_many_dispatches", retryAfter: limited.retryAfterSeconds },
        { status: 429, headers: limitHeaders(limited.retryAfterSeconds) },
      );
    }
  }

  const limitParam = Number(request.nextUrl.searchParams.get("limit") ?? "50");
  const limit = Number.isFinite(limitParam) ? Math.max(1, Math.min(limitParam, 100)) : 50;

  try {
    const due = await queueDueCampaigns(5);
    const dispatch = await dispatchPending({ limit });

    return NextResponse.json({
      ok: true,
      actor,
      campaignsQueued: due.length,
      campaigns: due,
      dispatch,
    });
  } catch (error) {
    logError("campaigns.dispatch_failed", {
      error: error instanceof Error ? error.message : "unknown",
    });
    return NextResponse.json({ error: "dispatch_failed" }, { status: 500 });
  }
}

export async function GET(request: NextRequest) {
  return handle(request);
}

export async function POST(request: NextRequest) {
  return handle(request);
}
