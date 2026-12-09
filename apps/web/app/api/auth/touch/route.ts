import { NextResponse, type NextRequest } from "next/server";
import { cookies } from "next/headers";
import { PIN_SESSION_COOKIE, signPinSession, verifyPinSession } from "@/lib/session";
import { originGuard } from "@/lib/http/origin";
import { loadSecuritySettings } from "@/lib/auth/security-settings";
import { idleRemainingMs, nextLastActivity } from "@/lib/auth/idle";

/**
 * Phase 57 — "main zinda hoon" heartbeat.
 *
 * POS client har tap par ye call **nahi** karta: `IdleGuard` ye tab bhejta hai
 * jab 30 second ho chuke hon (see `TOUCH_INTERVAL_MS`). Server tab hi cookie
 * dobara sign karta hai aur `lastActivity` aage badhata hai.
 *
 * Agar idle timeout beet chuka hai to yahan 401 — client lock screen par jata hai.
 * (Sirf GET se state, POST se touch — dono ek route mein.)
 */

export async function GET(request: NextRequest): Promise<NextResponse> {
  const cookieStore = await cookies();
  const token = cookieStore.get(PIN_SESSION_COOKIE)?.value;
  const session = token ? await verifyPinSession(token) : null;

  if (!session?.tenantId) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const settings = await loadSecuritySettings(session.tenantId);
  const remaining = idleRemainingMs({
    lastActivity: session.lastActivity,
    now: Date.now(),
    idleMinutes: settings.idleMinutes,
  });

  return NextResponse.json({ remainingMs: remaining, idleMinutes: settings.idleMinutes });
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const csrf = originGuard(request);
  if (csrf) return csrf;

  const cookieStore = await cookies();
  const token = cookieStore.get(PIN_SESSION_COOKIE)?.value;
  const session = token ? await verifyPinSession(token) : null;

  if (!session?.tenantId) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const settings = await loadSecuritySettings(session.tenantId);
  const now = Date.now();

  const remaining = idleRemainingMs({
    lastActivity: session.lastActivity,
    now,
    idleMinutes: settings.idleMinutes,
  });

  if (remaining <= 0) {
    return NextResponse.json(
      { error: "idle_expired", redirect: "/lock" },
      { status: 401 },
    );
  }

  const nextActivity = nextLastActivity(session.lastActivity, now);

  // 30 second se kam hua to cookie chhedne ki zaroorat nahi.
  if (nextActivity !== session.lastActivity) {
    const refreshed = await signPinSession({ ...session, lastActivity: nextActivity });
    cookieStore.set(PIN_SESSION_COOKIE, refreshed, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
      maxAge: 60 * 60 * 12,
    });
  }

  return NextResponse.json({
    ok: true,
    remainingMs: idleRemainingMs({
      lastActivity: nextActivity,
      now,
      idleMinutes: settings.idleMinutes,
    }),
  });
}
