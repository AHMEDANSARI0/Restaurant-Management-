import { NextResponse, type NextRequest } from "next/server";
import { cookies } from "next/headers";
import { PIN_SESSION_COOKIE, verifyPinSession } from "@/lib/session";
import { resolveBranchForSession } from "@/lib/reports/scope";
import { clampReportRange } from "@/lib/reports/range";
import { loadTipPoolRows } from "@/lib/reports/data";
import { distributePool, poolBalances } from "@/lib/reports/tip-pool";

/**
 * Phase 55 — tip pool.
 *
 *   GET /api/reports/tips?from=…&to=…&mode=earned   (jis ne li, uski)
 *   GET /api/reports/tips?from=…&to=…&mode=pool     (role weight se pool)
 *
 * Pool bantne ke baad `balanced` true hota hai — ek paisa bhi gum nahi hota.
 */
export async function GET(request: NextRequest): Promise<NextResponse> {
  const cookieStore = await cookies();
  const token = cookieStore.get(PIN_SESSION_COOKIE)?.value;
  const session = token ? await verifyPinSession(token) : null;
  if (!session?.tenantId) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const params = request.nextUrl.searchParams;
  const scope = await resolveBranchForSession(
    session.tenantId,
    params.get("branch"),
    cookieStore.get("branch")?.value ?? null,
  );
  if (!scope) return NextResponse.json({ error: "branch_not_found" }, { status: 400 });

  const range = clampReportRange(params.get("from"), params.get("to"));
  const rows = await loadTipPoolRows({
    tenantId: session.tenantId,
    branchId: scope.branchId,
    from: range.from,
    to: range.to,
  });

  const totalMinor = rows.reduce((sum, row) => sum + row.tipMinor, 0);
  const shares = distributePool(
    rows.map((row) => ({ id: row.staffId || row.staffName, name: row.staffName, role: row.role, tipMinor: row.tipMinor })),
    totalMinor,
  );

  return NextResponse.json({
    from: range.from,
    to: range.to,
    branchName: scope.branchName,
    totalMinor,
    rows,
    pool: shares,
    balanced: poolBalances(shares, totalMinor),
  });
}
