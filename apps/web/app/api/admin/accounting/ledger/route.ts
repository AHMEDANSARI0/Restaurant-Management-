import { NextResponse, type NextRequest } from "next/server";
import { enforceLimit, limitHeaders } from "@/lib/api/limit";
import { createServerClient_ } from "@/lib/supabase/server";
import { resolveAdminScope, todayISO } from "@/lib/reports/access";
import { clampRange, toCsv } from "@/lib/reports/format";
import { loadLedger } from "@/lib/accounting/data";
import { LEDGER_CSV_HEADER, ledgerCsvRows } from "@/lib/accounting/ledger";
import { error as logError } from "@/lib/logger";

export async function GET(request: NextRequest): Promise<NextResponse> {
  const supabase = await createServerClient_();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const limited = await enforceLimit(`ledger-export:${auth.user.id}`, 10, 60);
  if (!limited.ok) {
    return NextResponse.json(
      { error: "too_many_exports", retryAfter: limited.retryAfterSeconds },
      { status: 429, headers: limitHeaders(limited.retryAfterSeconds) },
    );
  }

  const scope = await resolveAdminScope();
  if (!scope) return NextResponse.json({ error: "no_tenant" }, { status: 400 });

  const params = request.nextUrl.searchParams;
  const today = todayISO();
  const range = clampRange(
    { from: params.get("from") ?? today, to: params.get("to") ?? today },
    today,
  );

  const rows = await loadLedger(scope.tenantId, scope.branchId, range.from, range.to);
  if (rows.length === 0 && params.get("from") && params.get("to")) {
    logError("admin.ledger.empty", { from: range.from, to: range.to });
  }

  const csv = toCsv([...LEDGER_CSV_HEADER], ledgerCsvRows(rows));

  return new NextResponse(csv, {
    status: 200,
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="ledger-${range.from}-to-${range.to}.csv"`,
      "cache-control": "no-store",
    },
  });
}
