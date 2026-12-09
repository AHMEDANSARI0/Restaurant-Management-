import { NextResponse, type NextRequest } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { requestOrderOtp } from "@/lib/website/ordering";
import { rateLimit } from "@/lib/ratelimit";
import { info, warn } from "@/lib/logger";

/**
 * 48.6 — website order ka risk-based OTP.
 * Challenge sirf tab banta hai jab raqam threshold se barhi ho (ya bohat attempts hon);
 * code notification outbox se jata hai. Asli check phir `site_place_order` mein hota hai —
 * yani UI ko bypass kar ke bhi OTP ke baghair bara order nahi ban sakta.
 */
export async function POST(request: NextRequest): Promise<NextResponse> {
  const limit = await rateLimit(`site-otp:${request.headers.get("x-forwarded-for") ?? "unknown"}`, 8, 600);
  if (!limit.allowed) return NextResponse.json({ error: "too_many" }, { status: 429 });

  let body: { slug?: string; phone?: string; totalMinor?: number };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }

  const slug = String(body.slug ?? "").trim().toLowerCase();
  const phone = String(body.phone ?? "").trim();
  const totalMinor = Math.max(0, Math.round(Number(body.totalMinor ?? 0)));

  if (!slug || phone.replace(/\D/g, "").length < 7) {
    return NextResponse.json({ error: "phone" }, { status: 400 });
  }

  const admin = createAdminClient();
  const { data: tenant } = await admin
    .from("tenants")
    .select("id, name, status")
    .eq("slug", slug)
    .maybeSingle();

  if (!tenant || tenant.status === "suspended" || tenant.status === "cancelled") {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }

  const { data: branch } = await admin
    .from("branches")
    .select("id")
    .eq("tenant_id", tenant.id)
    .eq("is_active", true)
    .order("created_at")
    .limit(1)
    .maybeSingle();

  const since = new Date(Date.now() - 60 * 60 * 1000).toISOString();
  const { count } = await admin
    .from("orders")
    .select("id", { count: "exact", head: true })
    .eq("tenant_id", tenant.id)
    .eq("customer_phone", phone)
    .gte("created_at", since);

  const result = await requestOrderOtp({
    tenantId: String(tenant.id),
    branchId: branch ? String(branch.id) : null,
    restaurant: String(tenant.name ?? "Restaurant"),
    phone,
    totalMinor,
    recentAttempts: count ?? 0,
  });

  if (!result.ok) {
    warn("site.otp.failed", { error: result.error });
    return NextResponse.json({ error: result.error }, { status: 400 });
  }

  if (!result.required) return NextResponse.json({ required: false });

  info("site.otp.issued", { degraded: result.degraded });
  return NextResponse.json({ required: true, challengeId: result.challengeId, degraded: result.degraded });
}
