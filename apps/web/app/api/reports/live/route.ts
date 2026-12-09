import { NextResponse, type NextRequest } from "next/server";
import { cookies } from "next/headers";
import { PIN_SESSION_COOKIE, verifyPinSession } from "@/lib/session";
import { resolveBranchForSession } from "@/lib/reports/scope";
import { clampReportRange } from "@/lib/reports/range";
import { loadLiveBoard } from "@/lib/reports/data";

/**
 * Phase 55 — live board ka data (polling every 15s).
 * Sirf padhne ka route: tenant session se, branch cookie/param se.
 */
export async function GET(request: NextRequest): Promise<NextResponse> {
  const cookieStore = await cookies();
  const token = cookieStore.get(PIN_SESSION_COOKIE)?.value;
  const session = token ? await verifyPinSession(token) : null;
  if (!session?.tenantId) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const params = request.nextUrl.searchParams;
  const scope = await resolveBranchForSession(session.tenantId, params.get("branch"), cookieStore.get("branch")?.value ?? null);
  if (!scope) return NextResponse.json({ error: "branch_not_found" }, { status: 400 });

  const range = clampReportRange(params.get("from"), params.get("to"));

  const board = await loadLiveBoard({
    tenantId: session.tenantId,
    branchId: scope.branchId,
    from: range.from,
    to: range.to,
  });

  return NextResponse.json({ ...board, branchName: scope.branchName });
}
