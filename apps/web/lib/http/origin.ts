import { NextResponse } from "next/server";

/**
 * CSRF guard for cookie-authenticated JSON APIs.
 *
 * POS/KDS APIs session cookie se chalti hain. Browser har cross-site POST par `Origin` bhejta hai,
 * is liye sab se seedha aur mazboot tareeqa: **origin request ke apne host se match kare**.
 * Same-site browsers ye header bhejte hain (Sec-Fetch-Site bhi), non-browser clients nahi —
 * aur naye clients ko hum jaan boojh kar allow nahi karte (yeh APIs browser ke liye hain).
 *
 * Note: Next.js server actions ka apna origin check hota hai; yeh guard sirf `app/api/**` route
 * handlers ke liye hai, jo wo check nahi karte.
 */

export type OriginCheck =
  | { ok: true }
  | { ok: false; status: 403; reason: "missing_origin" | "origin_mismatch" };

function firstHeader(headers: Headers, name: string): string | null {
  const raw = headers.get(name);
  if (!raw) return null;
  return raw.split(",")[0]?.trim() ?? null;
}

function normalise(value: string): string {
  try {
    return new URL(value).origin.toLowerCase();
  } catch {
    return value.trim().toLowerCase().replace(/\/$/, "");
  }
}

export function checkSameOrigin(request: {
  headers: Headers;
  url: string;
}): OriginCheck {
  const origin = firstHeader(request.headers, "origin");
  const fetchSite = firstHeader(request.headers, "sec-fetch-site");
  const forwardedHost = firstHeader(request.headers, "x-forwarded-host");
  const host = forwardedHost ?? firstHeader(request.headers, "host");

  const expected = new URL(request.url).origin.toLowerCase();

  if (!origin) {
    // Browser ke baghair (curl, print agent, load test): sirf tab allow jab Sec-Fetch-Site
    // same-origin/none bata raha ho — warna 403.
    if (fetchSite === "same-origin" || fetchSite === "none") return { ok: true };
    return { ok: false, status: 403, reason: "missing_origin" };
  }

  const claimed = normalise(origin);
  if (claimed === expected) return { ok: true };

  // LAN par app http://192.168.x.x:3000 se khulti hai — proxy ke peeche origin aur host alag ho sakte hain.
  if (host) {
    const hostOrigin = normalise(`http://${host}`);
    if (claimed === hostOrigin) return { ok: true };
    const forwardedProto = firstHeader(request.headers, "x-forwarded-proto") ?? "https";
    if (claimed === normalise(`${forwardedProto}://${host}`)) return { ok: true };
  }

  return { ok: false, status: 403, reason: "origin_mismatch" };
}

/** Route handler ke shuru mein: `const blocked = originGuard(request); if (blocked) return blocked;` */
export function originGuard(request: Request): NextResponse | null {
  const verdict = checkSameOrigin({ headers: request.headers, url: request.url });
  if (verdict.ok) return null;
  return NextResponse.json({ error: "csrf_blocked", reason: verdict.reason }, { status: verdict.status });
}
