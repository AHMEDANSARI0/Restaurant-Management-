import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { PIN_SESSION_COOKIE, verifyPinSession } from "@/lib/session";
import { loadKitchenTickets } from "@/lib/kds/data";

export const dynamic = "force-dynamic";

export async function GET(): Promise<NextResponse> {
  const cookieStore = await cookies();
  const token = cookieStore.get(PIN_SESSION_COOKIE)?.value;
  const session = token ? await verifyPinSession(token) : null;

  if (!session || !session.tenantId || !session.branchId) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  try {
    const tickets = await loadKitchenTickets(session.tenantId, session.branchId);
    return NextResponse.json({ tickets });
  } catch {
    return NextResponse.json({ error: "tickets_unavailable" }, { status: 503 });
  }
}
