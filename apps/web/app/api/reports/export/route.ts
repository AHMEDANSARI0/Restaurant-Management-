import { NextResponse, type NextRequest } from "next/server";
import { cookies } from "next/headers";
import { PIN_SESSION_COOKIE, verifyPinSession } from "@/lib/session";
import { resolveBranchForSession } from "@/lib/reports/scope";
import { clampReportRange } from "@/lib/reports/range";
import { loadReportRows } from "@/lib/reports/data";
import { isReportKind, reportCsv, reportDefinition, reportFilename, REPORTS } from "@/lib/reports/kinds";

/**
 * Phase 55 — kisi bhi report ka CSV (11 kinds).
 *
 *   GET /api/reports/export?kind=items&from=2026-11-01&to=2026-11-30
 *
 * CSV Excel mein khulta hai: money major units mein, totals row ke sath.
 * `kind=list` ho to saari kinds ki list milti hai (library page isi se banti hai).
 */
export async function GET(request: NextRequest): Promise<NextResponse> {
  const cookieStore = await cookies();
  const token = cookieStore.get(PIN_SESSION_COOKIE)?.value;
  const session = token ? await verifyPinSession(token) : null;
  if (!session?.tenantId) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const params = request.nextUrl.searchParams;
  const kind = params.get("kind") ?? "";

  if (kind === "list") {
    return NextResponse.json({
      kinds: REPORTS.map((report) => ({ kind: report.kind, title: report.title, hint: report.hint })),
    });
  }

  if (!isReportKind(kind)) {
    return NextResponse.json({ error: "unknown_report_kind" }, { status: 400 });
  }
  const definition = reportDefinition(kind);
  if (!definition) return NextResponse.json({ error: "unknown_report_kind" }, { status: 400 });

  const scope = await resolveBranchForSession(
    session.tenantId,
    params.get("branch"),
    cookieStore.get("branch")?.value ?? null,
  );
  if (!scope) return NextResponse.json({ error: "branch_not_found" }, { status: 400 });

  const range = clampReportRange(params.get("from"), params.get("to"));
  const rows = await loadReportRows(
    { tenantId: session.tenantId, branchId: scope.branchId, from: range.from, to: range.to },
    kind,
  );

  const csv = reportCsv(definition, rows);

  return new NextResponse(csv, {
    status: 200,
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="${reportFilename(kind, range.from, range.to)}"`,
      "cache-control": "no-store",
    },
  });
}
