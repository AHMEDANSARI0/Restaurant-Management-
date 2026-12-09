import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { PIN_SESSION_COOKIE, verifyPinSession } from "@/lib/session";
import { createAdminClient } from "@/lib/supabase/admin";
import { KITCHEN_STATUSES } from "@/lib/orders/status";

/**
 * Phase 53 — KDS zinda hai ya nahi. POS isi se downtime banner dikhata hai
 * (spec: KDS na chale to ticket printer par, POS par downtime ki halat).
 */
export async function GET(): Promise<NextResponse> {
  const cookieStore = await cookies();
  const token = cookieStore.get(PIN_SESSION_COOKIE)?.value;
  const session = token ? await verifyPinSession(token) : null;
  if (!session?.tenantId || !session.branchId) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const admin = createAdminClient();
  const { count, error } = await admin
    .from("orders")
    .select("id", { count: "exact", head: true })
    .eq("tenant_id", session.tenantId)
    .eq("branch_id", session.branchId)
    .in("status", KITCHEN_STATUSES);

  if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
  return NextResponse.json({ ok: true, openTickets: count ?? 0, at: new Date().toISOString() });
}
