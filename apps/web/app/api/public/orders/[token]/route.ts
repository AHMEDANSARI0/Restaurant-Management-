import { NextResponse } from "next/server";
import { loadPublicOrderStatus } from "@/lib/public/menu";

export const dynamic = "force-dynamic";

export async function GET(
  _request: Request,
  context: { params: Promise<{ token: string }> },
): Promise<NextResponse> {
  const { token } = await context.params;
  const status = await loadPublicOrderStatus(token);

  if (!status) return NextResponse.json({ error: "not_found" }, { status: 404 });

  return NextResponse.json(status, { headers: { "cache-control": "no-store" } });
}
