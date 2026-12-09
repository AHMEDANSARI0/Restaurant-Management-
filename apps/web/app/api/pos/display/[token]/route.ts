import { NextResponse, type NextRequest } from "next/server";
import { tenantByDisplayToken } from "@/lib/pos/display";
import { loadDisplayOrder } from "@/lib/pos/history";

/**
 * Public second display feed — sirf token wala tenant, sirf khula order, koi write nahi.
 * `Cache-Control: no-store` taake counter par purana total na chipka rahe.
 */
export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ token: string }> },
): Promise<NextResponse> {
  const { token } = await context.params;
  const tenantId = await tenantByDisplayToken(token);
  if (!tenantId) return NextResponse.json({ error: "not_found" }, { status: 404 });

  const state = await loadDisplayOrder(tenantId);
  return NextResponse.json(state, { headers: { "cache-control": "no-store" } });
}
