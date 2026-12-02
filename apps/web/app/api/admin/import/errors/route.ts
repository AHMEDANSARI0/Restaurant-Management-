import { NextResponse, type NextRequest } from "next/server";
import { createServerClient_ } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { toCsv } from "@/lib/import/csv";
import { apiTr } from "@/lib/i18n/api";

export const dynamic = "force-dynamic";

type RowLog = {
  row_no: number;
  status: string;
  message: string | null;
  raw: Record<string, unknown> | null;
};

/**
 * GET /api/admin/import/errors?batch=<uuid>
 * → us batch ki ghalat (error) rows CSV mein, tarteeb se — taake Excel mein
 *   theek kar ke dobara import ki ja sakein.
 */
export async function GET(request: NextRequest): Promise<NextResponse> {
  const tr = apiTr(request);
  const supabase = await createServerClient_();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const batchId = request.nextUrl.searchParams.get("batch") ?? "";
  if (!/^[0-9a-f-]{36}$/i.test(batchId)) {
    return NextResponse.json({ error: "invalid batch id" }, { status: 400 });
  }

  const admin = createAdminClient();

  // Batch se tenant nikalta hai — is liye sirf apna hi batch mil sakta hai.
  const { data: batchData } = await admin
    .from("import_batches")
    .select("id, tenant_id, entity, file_name, error_count")
    .eq("id", batchId)
    .maybeSingle();

  const batch = batchData as
    | { id: string; tenant_id: string; entity: string; file_name: string | null; error_count: number }
    | null;

  if (!batch) return NextResponse.json({ error: tr("batch nahi mila") }, { status: 404 });

  const { data: rowData, error } = await admin
    .from("import_rows")
    .select("row_no, status, message, raw")
    .eq("tenant_id", batch.tenant_id)
    .eq("batch_id", batch.id)
    .eq("status", "error")
    .order("row_no")
    .limit(5000);

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  const rows = (rowData ?? []) as RowLog[];

  if (rows.length === 0) {
    return NextResponse.json({ error: tr("is batch mein koi error row nahi hai") }, { status: 404 });
  }

  // Columns: pehle row/message, phir jitne fields data mein aaye (tarteeb barqarar)
  const dataColumns: string[] = [];
  for (const row of rows) {
    for (const key of Object.keys(row.raw ?? {})) {
      if (!dataColumns.includes(key)) dataColumns.push(key);
    }
  }
  const columns = ["row", "error", ...dataColumns];

  const csv = toCsv(
    rows.map((row) => {
      const record: Record<string, unknown> = { row: row.row_no, error: row.message ?? "" };
      for (const column of dataColumns) {
        record[column] = (row.raw ?? {})[column] ?? "";
      }
      return record;
    }),
    columns,
  );

  const stamp = new Date().toISOString().slice(0, 10);
  return new NextResponse(csv, {
    status: 200,
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="import-errors-${batch.entity}-${stamp}.csv"`,
      "cache-control": "no-store",
    },
  });
}
