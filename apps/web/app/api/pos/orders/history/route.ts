import { NextResponse, type NextRequest } from "next/server";
import { cookies } from "next/headers";
import { PIN_SESSION_COOKIE, verifyPinSession } from "@/lib/session";
import { loadPosSettings } from "@/lib/pos/settings";
import { searchOrders } from "@/lib/pos/history";
import { DraftRuleError } from "@/lib/pos/draft-state";
import { parseHistoryFilters } from "@/lib/pos/send-rules";

/** Phase 52 — order history search. Server har filter khud validate karta hai. */
export async function GET(request: NextRequest): Promise<NextResponse> {
  const cookieStore = await cookies();
  const token = cookieStore.get(PIN_SESSION_COOKIE)?.value;
  const session = token ? await verifyPinSession(token) : null;
  if (!session?.tenantId || !session.branchId) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const settings = await loadPosSettings(session.tenantId, session.branchId);
  const today = new Intl.DateTimeFormat("en-CA", {
    timeZone: settings.timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());

  try {
    const filters = parseHistoryFilters(request.nextUrl.searchParams, today);
    const rows = await searchOrders({ tenantId: session.tenantId, filters });
    return NextResponse.json({ rows, today, filters });
  } catch (cause) {
    if (cause instanceof DraftRuleError) {
      return NextResponse.json({ error: "invalid_filters", message: cause.message }, { status: 400 });
    }
    return NextResponse.json({ error: "search_failed" }, { status: 500 });
  }
}
