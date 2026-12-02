import { NextResponse, type NextRequest } from "next/server";
import { enforceLimit, limitHeaders } from "@/lib/api/limit";
import { createServerClient_ } from "@/lib/supabase/server";
import { MAX_XLSX_BYTES, XlsxError, xlsxToCsv } from "@/lib/import/xlsx";
import { apiTr } from "@/lib/i18n/api";

export const runtime = "nodejs";

/**
 * POST /api/admin/import/parse
 * multipart/form-data: file=<xlsx>
 * → { csv, sheet, rowCount }
 *
 * Excel file ko browser mein parse karne ki bajaye yahan server par parse karte hain
 * (zlib Node mein mojood hai, browser mein nahi) — client ko sirf CSV wapas milti hai.
 */
export async function POST(request: NextRequest): Promise<NextResponse> {
  const tr = apiTr(request);
  const supabase = await createServerClient_();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  // Phase 21: file parse CPU leta hai — 20 dafa per minute.
  const limited = await enforceLimit(`import-parse:${auth.user.id}`, 20, 60);
  if (!limited.ok) {
    return NextResponse.json(
      { error: "too_many_uploads", retryAfter: limited.retryAfterSeconds },
      { status: 429, headers: limitHeaders(limited.retryAfterSeconds) },
    );
  }

  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return NextResponse.json({ error: "expected multipart/form-data with a `file` field" }, { status: 400 });
  }

  const file = formData.get("file");
  if (!(file instanceof File)) return NextResponse.json({ error: tr("file nahi mili") }, { status: 400 });

  if (file.size === 0) return NextResponse.json({ error: tr("file khali hai") }, { status: 400 });
  if (file.size > MAX_XLSX_BYTES) {
    return NextResponse.json(
      { error: tr("file bohot bari hai ({mb} MB) — 5 MB tak chalti hai", { mb: (file.size / 1024 / 1024).toFixed(1) }) },
      { status: 413 },
    );
  }

  const name = file.name.toLowerCase();
  if (name.endsWith(".csv") || name.endsWith(".txt")) {
    return NextResponse.json({ error: tr("ye CSV hai — CSV seedha paste/upload karein, parse ki zaroorat nahi") }, { status: 400 });
  }
  if (name.endsWith(".xls")) {
    return NextResponse.json(
      { error: tr("purani .xls support nahi — Excel mein 'Save as → Excel Workbook (.xlsx)' karein") },
      { status: 400 },
    );
  }

  try {
    const buffer = new Uint8Array(await file.arrayBuffer());
    const result = xlsxToCsv(buffer);
    return NextResponse.json(result, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    if (error instanceof XlsxError) {
      return NextResponse.json({ error: tr(error.key, error.params) }, { status: 400 });
    }
    const message = error instanceof Error ? error.message : tr("Excel file padhi nahi ja saki");
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
