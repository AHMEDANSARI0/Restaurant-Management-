import { NextResponse, type NextRequest } from "next/server";
import { cookies } from "next/headers";
import { PIN_SESSION_COOKIE, verifyPinSession } from "@/lib/session";
import { ensureDisplayToken } from "@/lib/pos/display";
import { originGuard } from "@/lib/http/origin";

/** Staff ke liye second display ka token + URL (POS settings sheet se). */
export async function GET(request: NextRequest): Promise<NextResponse> {
  const guard = originGuard(request);
  if (guard) return guard;

  const cookieStore = await cookies();
  const token = cookieStore.get(PIN_SESSION_COOKIE)?.value;
  const session = token ? await verifyPinSession(token) : null;
  if (!session?.tenantId) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const display = await ensureDisplayToken(session.tenantId);
  return NextResponse.json({ ...display, path: `/display/${display.token}` }, { status: 200 });
}
