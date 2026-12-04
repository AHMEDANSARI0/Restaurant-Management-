import { NextResponse, type NextRequest } from "next/server";
import { cookies } from "next/headers";
import { createHash } from "node:crypto";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/admin";
import { loadPublicBranch } from "@/lib/public/menu";
import { placePublicOrder } from "@/lib/public/place-order";
import { checkGuestToken } from "@/lib/tables/sessions-data";
import { GUEST_COOKIE } from "@/lib/tables/guest-cookie";
import { rateLimit } from "@/lib/ratelimit";
import { info } from "@/lib/logger";

const bodySchema = z.object({
  publicToken: z.string().uuid(),
  tableToken: z.string().min(8).max(40),
  customerName: z.string().min(2).max(80),
  customerPhone: z.string().min(7).max(20),
  notes: z.string().max(200).optional(),
});

export async function POST(request: NextRequest): Promise<NextResponse> {
  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }

  const parsed = bodySchema.safeParse(raw);
  if (!parsed.success) return NextResponse.json({ error: "validation_failed" }, { status: 400 });

  const guestToken = (await cookies()).get(GUEST_COOKIE)?.value;
  const guest = guestToken ? await checkGuestToken(guestToken) : null;
  if (!guest || !guest.usable) return NextResponse.json({ error: "session_required" }, { status: 409 });

  const branch = await loadPublicBranch(parsed.data.publicToken);
  if (!branch) return NextResponse.json({ error: "invalid_link" }, { status: 404 });
  if (!branch.onlineOrderingEnabled) {
    return NextResponse.json({ error: "ordering_disabled" }, { status: 403 });
  }

  const forwarded = request.headers.get("x-forwarded-for") ?? "";
  const ip = forwarded.split(",")[0]?.trim() || request.headers.get("x-real-ip") || "unknown";
  const ipHash = createHash("sha256").update(ip).digest("hex").slice(0, 32);

  const limited = await rateLimit(`cart-send:${guest.guestSessionId}`, 6, 300);
  if (!limited.allowed) return NextResponse.json({ error: "rate_limited" }, { status: 429 });

  const admin = createAdminClient();
  const { data } = await admin.rpc("cart_list", { p: { table_session_id: guest.tableSessionId } });
  const rows = (Array.isArray(data) ? data : []) as Record<string, unknown>[];

  if (rows.length === 0) return NextResponse.json({ error: "cart_empty" }, { status: 409 });

  const result = await placePublicOrder({
    branch,
    publicToken: parsed.data.publicToken,
    clientOrderId: crypto.randomUUID(),
    orderType: "dine_in",
    tableToken: parsed.data.tableToken,
    customerName: parsed.data.customerName,
    customerPhone: parsed.data.customerPhone,
    notes: parsed.data.notes ?? null,
    lines: rows.map((row) => ({
      itemId: String(row.menu_item_id),
      quantityMilli: Number(row.quantity_milli),
      guestLabel: String(row.guest_label),
    })),
    guestSessionToken: guestToken ?? null,
    ipHash,
  });

  if (!result.ok) {
    const status = result.error === "session_required" ? 409 : result.error === "unknown_items" ? 400 : 500;
    return NextResponse.json({ error: result.error }, { status });
  }

  await admin.rpc("cart_clear", { p: { table_session_id: guest.tableSessionId } });

  info("public.cart.sent", { orderNumber: result.orderNumber, lines: rows.length });

  return NextResponse.json({
    orderNumber: result.orderNumber,
    orderToken: result.orderToken,
    totalMinor: result.totalMinor,
    statusUrl: `/m/${parsed.data.publicToken}/order/${result.orderToken}`,
  });
}
