import { NextResponse, type NextRequest } from "next/server";
import { cookies } from "next/headers";
import { PIN_SESSION_COOKIE, verifyPinSession } from "@/lib/session";
import { loadDaybook, loadTrialBalance } from "@/lib/ledger/data";

/** Phase 54 — daybook + trial balance (read-only, tenant scoped). */
export async function GET(request: NextRequest): Promise<NextResponse> {
  const cookieStore = await cookies();
  const token = cookieStore.get(PIN_SESSION_COOKIE)?.value;
  const session = token ? await verifyPinSession(token) : null;
  if (!session?.tenantId) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const params = request.nextUrl.searchParams;
  const date = (value: string | null, fallback: string) =>
    value && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : fallback;

  const today = new Date().toISOString().slice(0, 10);
  const from = date(params.get("from"), `${today.slice(0, 7)}-01`);
  const to = date(params.get("to"), today);

  const [entries, trial] = await Promise.all([
    loadDaybook({ tenantId: session.tenantId, from, to, limit: Number(params.get("limit") ?? 100) }),
    loadTrialBalance({ tenantId: session.tenantId, from, to }),
  ]);

  return NextResponse.json({ from, to, entries, trial });
}
