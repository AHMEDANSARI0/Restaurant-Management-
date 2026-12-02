import { NextResponse, type NextRequest } from "next/server";
import { enforceLimit, limitHeaders } from "@/lib/api/limit";
import { createServerClient_ } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { resolveAdminScope } from "@/lib/reports/access";
import { toCsv } from "@/lib/import/csv";
import { error as logError } from "@/lib/logger";

const EXPORTS: Record<string, { table: string; columns: string[]; order?: string }> = {
  customers: {
    table: "customers",
    columns: ["phone", "name", "email", "points", "orders_count", "lifetime_spend_minor", "is_opted_in", "tags", "last_order_at"],
    order: "created_at",
  },
  items: {
    table: "menu_items",
    columns: ["name", "name_ur", "sku", "base_price_minor", "is_weighed", "is_available", "is_active"],
    order: "sort_order",
  },
  ingredients: {
    table: "ingredients",
    columns: ["name", "unit", "cost_per_1000_minor", "reorder_level_milli", "is_active"],
    order: "name",
  },
  stock_movements: {
    table: "stock_movements",
    columns: ["created_at", "kind", "quantity_delta_milli", "unit_cost_minor", "value_minor", "note"],
    order: "created_at",
  },
  orders: {
    table: "orders",
    columns: ["business_date", "order_number", "status", "source", "order_type", "subtotal_minor", "discount_minor", "tax_minor", "total_minor", "customer_phone", "created_at"],
    order: "created_at",
  },
  expenses: {
    table: "expenses",
    columns: ["spent_on", "category", "amount_minor", "paid_via", "vendor", "note", "status", "void_reason", "created_at"],
    order: "spent_on",
  },
  discounts: {
    table: "discounts",
    columns: ["code", "name", "kind", "value_bps", "value_minor", "max_uses", "uses_count", "is_active", "ends_at"],
    order: "created_at",
  },
};

export async function GET(request: NextRequest): Promise<NextResponse> {
  const supabase = await createServerClient_();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  // Phase 21: poora data nikalna bhaari kaam hai — 5 dafa per minute kaafi hai.
  const limited = await enforceLimit(`export:${auth.user.id}`, 5, 60);
  if (!limited.ok) {
    return NextResponse.json(
      { error: "too_many_exports", retryAfter: limited.retryAfterSeconds },
      { status: 429, headers: limitHeaders(limited.retryAfterSeconds) },
    );
  }

  const scope = await resolveAdminScope();
  if (!scope) return NextResponse.json({ error: "no_tenant" }, { status: 400 });

  const entity = request.nextUrl.searchParams.get("entity") ?? "";
  const format = (request.nextUrl.searchParams.get("format") ?? "csv").toLowerCase();
  const admin = createAdminClient();

  try {
    if (entity === "full") {
      const { data, error } = await admin.rpc("export_tenant_data", { p_tenant: scope.tenantId });
      if (error) throw new Error(error.message);

      return new NextResponse(JSON.stringify(data, null, 2), {
        status: 200,
        headers: {
          "content-type": "application/json; charset=utf-8",
          "content-disposition": `attachment; filename="tenant-export-${new Date().toISOString().slice(0, 10)}.json"`,
          "cache-control": "no-store",
        },
      });
    }

    const spec = EXPORTS[entity];
    if (!spec) return NextResponse.json({ error: "unknown_entity" }, { status: 400 });

    const { data, error } = await admin
      .from(spec.table)
      .select(spec.columns.join(", "))
      .eq("tenant_id", scope.tenantId)
      .order(spec.order ?? spec.columns[0], { ascending: false })
      .limit(20000);

    if (error) throw new Error(error.message);

    const rows = (data ?? []) as unknown as Array<Record<string, unknown>>;

    if (format === "json") {
      return new NextResponse(JSON.stringify(rows, null, 2), {
        status: 200,
        headers: {
          "content-type": "application/json; charset=utf-8",
          "content-disposition": `attachment; filename="${entity}.json"`,
          "cache-control": "no-store",
        },
      });
    }

    return new NextResponse(toCsv(rows, spec.columns), {
      status: 200,
      headers: {
        "content-type": "text/csv; charset=utf-8",
        "content-disposition": `attachment; filename="${entity}.csv"`,
        "cache-control": "no-store",
      },
    });
  } catch (error) {
    logError("export failed", { entity, message: error instanceof Error ? error.message : String(error) });
    return NextResponse.json({ error: "export_failed" }, { status: 500 });
  }
}
