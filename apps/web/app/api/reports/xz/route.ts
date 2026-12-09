import { NextResponse, type NextRequest } from "next/server";
import { cookies } from "next/headers";
import { PIN_SESSION_COOKIE, verifyPinSession } from "@/lib/session";
import { resolveBranchForSession } from "@/lib/reports/scope";
import { loadXz } from "@/lib/reports/data";
import { xzCsv, xzFilename } from "@/lib/reports/xz";

/**
 * Phase 55 — X / Z report.
 *
 *   GET /api/reports/xz?date=2026-12-01&kind=x
 *   GET /api/reports/xz?date=2026-12-01&kind=z&format=csv
 */
export async function GET(request: NextRequest): Promise<NextResponse> {
  const cookieStore = await cookies();
  const token = cookieStore.get(PIN_SESSION_COOKIE)?.value;
  const session = token ? await verifyPinSession(token) : null;
  if (!session?.tenantId) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const params = request.nextUrl.searchParams;
  const kind = params.get("kind") === "z" ? "z" : "x";
  const date = params.get("date") ?? new Date().toISOString().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return NextResponse.json({ error: "bad_date" }, { status: 400 });
  }

  const scope = await resolveBranchForSession(
    session.tenantId,
    params.get("branch"),
    cookieStore.get("branch")?.value ?? null,
  );
  if (!scope) return NextResponse.json({ error: "branch_not_found" }, { status: 400 });

  const report = await loadXz({ tenantId: session.tenantId, branchId: scope.branchId, date, kind });

  if (params.get("format") === "csv") {
    return new NextResponse(xzCsv(report), {
      status: 200,
      headers: {
        "content-type": "text/csv; charset=utf-8",
        "content-disposition": `attachment; filename="${xzFilename(report)}"`,
        "cache-control": "no-store",
      },
    });
  }

  return NextResponse.json({ ...report, branchName: scope.branchName });
}
