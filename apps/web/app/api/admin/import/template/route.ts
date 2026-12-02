import { NextResponse, type NextRequest } from "next/server";
import { createServerClient_ } from "@/lib/supabase/server";
import { templateCsv, entitySpec } from "@/lib/import/entities";

export async function GET(request: NextRequest): Promise<NextResponse> {
  const supabase = await createServerClient_();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const entity = request.nextUrl.searchParams.get("entity") ?? "";
  const spec = entitySpec(entity);
  if (!spec) return NextResponse.json({ error: "unknown_entity" }, { status: 400 });

  return new NextResponse(templateCsv(entity), {
    status: 200,
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="${entity}-template.csv"`,
      "cache-control": "no-store",
    },
  });
}
