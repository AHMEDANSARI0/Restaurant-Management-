import { NextResponse, type NextRequest } from "next/server";
import { enforceLimit, limitHeaders } from "@/lib/api/limit";
import { createAdminClient } from "@/lib/supabase/admin";
import { createServerClient_ } from "@/lib/supabase/server";
import { resolveAdminScope, todayISO } from "@/lib/reports/access";
import { clampRange, majorUnits, toCsv } from "@/lib/reports/format";
import { error as logError } from "@/lib/logger";

type Report = {
  daily: {
    business_date: string;
    order_count: number;
    gross_minor: number;
    discount_minor: number;
    tax_minor: number;
    net_minor: number;
    collected_minor: number;
    refund_minor: number;
  }[];
  payment_mix: { method_code: string; method_name: string; amount_minor: number; count: number }[];
  top_items: { name: string; quantity_milli: number; gross_minor: number }[];
};

export async function GET(request: NextRequest): Promise<NextResponse> {
  const supabase = await createServerClient_();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  // Phase 21: report export 10 dafa per minute.
  const limited = await enforceLimit(`reports-export:${auth.user.id}`, 10, 60);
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

  const admin = createAdminClient();
  const { data, error } = await admin.rpc("sales_report", {
    p_tenant: scope.tenantId,
    p_branch: scope.branchId,
    p_from: range.from,
    p_to: range.to,
  });

  if (error) {
    logError("admin.report.export_failed", { error: error.message });
    return NextResponse.json({ error: "report_failed" }, { status: 500 });
  }

  const report = data as Report;
  const rows: (string | number)[][] = [];

  rows.push(["DAILY SALES"]);
  rows.push(["business_date", "orders", "gross", "discount", "tax", "net", "collected", "refunds"]);
  for (const day of report.daily ?? []) {
    rows.push([
      day.business_date,
      day.order_count,
      majorUnits(day.gross_minor),
      majorUnits(day.discount_minor),
      majorUnits(day.tax_minor),
      majorUnits(day.net_minor),
      majorUnits(day.collected_minor),
      majorUnits(day.refund_minor),
    ]);
  }

  rows.push([]);
  rows.push(["PAYMENT MIX"]);
  rows.push(["method", "name", "amount", "count"]);
  for (const row of report.payment_mix ?? []) {
    rows.push([row.method_code, row.method_name, majorUnits(row.amount_minor), row.count]);
  }

  rows.push([]);
  rows.push(["TOP ITEMS"]);
  rows.push(["item", "quantity_milli", "gross"]);
  for (const row of report.top_items ?? []) {
    rows.push([row.name, row.quantity_milli, majorUnits(row.gross_minor)]);
  }

  const csv = toCsv([`Sales report ${range.from} to ${range.to}`], rows);

  return new NextResponse(csv, {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="sales-${range.from}-${range.to}.csv"`,
    },
  });
}
