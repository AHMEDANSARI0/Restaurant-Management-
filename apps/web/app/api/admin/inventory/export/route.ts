import { NextResponse, type NextRequest } from "next/server";
import { enforceLimit, limitHeaders } from "@/lib/api/limit";
import { getActor } from "@/lib/auth/actor";
import { resolveAdminScope, todayISO } from "@/lib/reports/access";
import { clampRange } from "@/lib/reports/format";
import { error as logError } from "@/lib/logger";
import {
  loadCosting,
  loadStock,
  loadSuggestions,
  loadVariance,
  loadWastage,
} from "@/lib/inventory/data";
import { costItems } from "@/lib/inventory/costing";
import { wastageReasonLabel } from "@/lib/inventory/wastage";
import {
  costingTable,
  isStockReportKind,
  stockCsvFileName,
  stockTable,
  suggestionsTable,
  tableToCsv,
  varianceTable,
  wastageTable,
  type StockReportTable,
} from "@/lib/inventory/stock-reports";

export const dynamic = "force-dynamic";

/**
 * Phase 60 — stock reports ka CSV.
 *
 *   GET /api/admin/inventory/export?report=stock
 *   GET /api/admin/inventory/export?report=variance&from=2026-11-01&to=2026-11-30
 *   GET /api/admin/inventory/export?report=wastage&from=…&to=…
 *   GET /api/admin/inventory/export?report=suggestions | costing
 *
 * CSV **wahi hisaab** deta hai jo screen par hai (dono `lib/inventory/stock-reports.ts`
 * se banate hain) — is liye "screen par kuch, file mein kuch" nahi hota.
 */
export async function GET(request: NextRequest): Promise<NextResponse> {
  const actor = await getActor();
  if (!actor) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  // Export mehnga hai (poori table) — 10 dafa per minute.
  const limited = await enforceLimit(`stock-export:${actor.profileId ?? actor.tenantId ?? "anon"}`, 10, 60);
  if (!limited.ok) {
    return NextResponse.json(
      { error: "too_many_exports", retryAfter: limited.retryAfterSeconds },
      { status: 429, headers: limitHeaders(limited.retryAfterSeconds) },
    );
  }

  const scope = await resolveAdminScope();
  if (!scope) return NextResponse.json({ error: "no_tenant" }, { status: 400 });

  const params = request.nextUrl.searchParams;
  const kind = (params.get("report") ?? "stock").toLowerCase();
  if (!isStockReportKind(kind)) {
    return NextResponse.json({ error: "unknown_report", report: kind }, { status: 400 });
  }

  const today = todayISO();
  const range = clampRange({ from: params.get("from") ?? today, to: params.get("to") ?? today }, today);

  try {
    let table: StockReportTable;

    if (kind === "stock") {
      const rows = await loadStock(scope.branchId);
      table = stockTable(rows.map((row) => ({ ...row, name: row.name })));
    } else if (kind === "suggestions") {
      table = suggestionsTable(await loadSuggestions(scope.branchId));
    } else if (kind === "variance") {
      table = varianceTable(await loadVariance(scope.branchId, range.from, range.to));
    } else if (kind === "wastage") {
      const rows = await loadWastage(scope.branchId, range.from, range.to);
      table = wastageTable(
        rows.map((row) => ({
          ingredientName: row.ingredientName,
          unit: row.unit,
          day: row.day,
          reasonCode: row.reasonCode,
          reasonLabel: wastageReasonLabel(row.reasonCode),
          wastageMilli: row.wastageMilli,
          wastageValueMinor: row.wastageValueMinor,
          entries: row.entries,
        })),
      );
    } else {
      const rows = await loadCosting(scope.tenantId);
      table = costingTable(
        costItems(
          rows.map((row) => ({
            menuItemId: row.menuItemId,
            itemName: row.itemName,
            categoryName: row.categoryName,
            priceMinor: row.priceMinor,
            costMinor: row.costMinor,
            hasRecipe: row.hasRecipe,
          })),
        ),
      );
    }

    const csv = tableToCsv(table);
    const fileName = stockCsvFileName(kind, today);

    return new NextResponse(csv, {
      status: 200,
      headers: {
        "content-type": "text/csv; charset=utf-8",
        "content-disposition": `attachment; filename="${fileName}"`,
        "cache-control": "no-store",
      },
    });
  } catch (cause) {
    logError("admin.inventory.export_failed", { error: String(cause), report: kind });
    return NextResponse.json({ error: "export_failed" }, { status: 500 });
  }
}
