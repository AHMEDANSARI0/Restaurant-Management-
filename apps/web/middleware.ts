import { NextResponse, type NextRequest } from "next/server";
import { createServerClient } from "@supabase/ssr";
import { jwtVerify } from "jose";
import { resolveTenantSlug } from "@/lib/tenant-slug";
import { checkEnv, setupPageHtml } from "@/lib/env-check";
import { homeForRole, staffCanOpen } from "@/lib/auth/roles";

const PUBLIC_PATHS = [
  "/login",
  "/pin",
  "/api/health",
  "/_next",
  "/favicon.ico",
  "/sw.js",
  // Phase 20 — offline fallback page (bina login).
  "/offline",
  "/manifest.webmanifest",
  // Guest QR menu — bina login khulna chahiye.
  "/m",
  "/site",
];

/** Phase 28 — icons/manifest jaise static files kabhi login par redirect na hon. */
const STATIC_FILE = /\.(png|jpg|jpeg|svg|ico|webp|gif|woff2?|ttf|otf|txt|xml|webmanifest|map|css|js)$/i;

function isStaticFile(pathname: string): boolean {
  return STATIC_FILE.test(pathname);
}

function isPublic(pathname: string): boolean {
  if (pathname === "/") return true;
  if (isStaticFile(pathname)) return true;
  if (pathname.startsWith("/api/")) return true;
  return PUBLIC_PATHS.some((p) => pathname === p || pathname.startsWith(p + "/"));
}

function makeNonce(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return btoa(String.fromCharCode(...bytes));
}

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;

  // Env missing ho to crash ki jagah saaf setup page dikhayein.
  const issues = checkEnv();
  if (issues.length > 0) {
    if (pathname.startsWith("/_next") || isStaticFile(pathname)) {
      return NextResponse.next();
    }

    if (pathname.startsWith("/api/")) {
      return NextResponse.json(
        { status: "setup_incomplete", issues: issues.map((issue) => ({ key: issue.key, problem: issue.problem })) },
        { status: 503 },
      );
    }

    return new NextResponse(setupPageHtml(issues, request.cookies.get("locale")?.value), {
      status: 503,
      headers: { "content-type": "text/html; charset=utf-8" },
    });
  }

  const correlationId = request.headers.get("x-correlation-id") ?? crypto.randomUUID();
  const nonce = makeNonce();
  const tenantSlug = resolveTenantSlug(
    request.headers.get("host") ?? "",
    process.env.DEV_TENANT_SLUG,
  );

  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-correlation-id", correlationId);
  requestHeaders.set("x-nonce", nonce);
  if (tenantSlug) requestHeaders.set("x-tenant-slug", tenantSlug);

  // Dev mein Next ka HMR/webpack runtime `eval` use karta hai. Agar usay rok dein to
  // React hydrate hi nahi hota — page dikhta hai magar har click bekar (POS par
  // "item add nahi hota" wali shikayat isi wajah se thi). Production bundle eval
  // nahi karta, is liye wahan CSP sakht hi rehti hai.
  const devEval = process.env.NODE_ENV === "production" ? "" : " 'unsafe-eval'";

  const csp = [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}'${devEval}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https:",
    "font-src 'self' data:",
    "connect-src 'self' https:",
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self'",
  ].join("; ");

  const response = NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set("Content-Security-Policy", csp);
  response.headers.set("x-correlation-id", correlationId);

  if (isPublic(pathname)) return response;

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll() {},
      },
    },
  );

  const {
    data: { user },
  } = await supabase.auth.getUser();

  let pinSessionValid = false;
  let pinRole: string | null = null;
  const pinToken = request.cookies.get("pos_session")?.value;
  if (pinToken && process.env.SESSION_SECRET) {
    try {
      const { payload } = await jwtVerify(
        pinToken,
        new TextEncoder().encode(process.env.SESSION_SECRET),
      );
      const lastActivity = payload.lastActivity as number;
      pinSessionValid = Date.now() - lastActivity < 15 * 60 * 1000;
      pinRole = (payload.role as string | undefined) ?? null;
    } catch {
      pinSessionValid = false;
    }
  }

  if (!user && !pinSessionValid) {
    const url = request.nextUrl.clone();
    // Phase 28: /waiter bhi staff ka area hai (warna waiter login par bheja jata)
    const isStaffArea = ["/pos", "/waiter", "/kds", "/shift", "/print"].some(
      (prefix) => pathname === prefix || pathname.startsWith(prefix + "/"),
    );
    url.pathname = isStaffArea ? "/pin" : "/login";
    if (url.pathname === "/login") url.searchParams.set("next", pathname);
    else url.searchParams.delete("next");
    return NextResponse.redirect(url);
  }

  // Phase 18 — PIN wala staff (waiter/kitchen) admin area nahi kholega.
  if (!user && pinSessionValid && !staffCanOpen(pinRole, pathname)) {
    const url = request.nextUrl.clone();
    url.pathname = homeForRole(pinRole);
    url.search = "";
    return NextResponse.redirect(url);
  }

  return response;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
