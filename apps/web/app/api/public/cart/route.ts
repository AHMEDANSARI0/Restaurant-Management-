import { NextResponse, type NextRequest } from "next/server";
import { cookies } from "next/headers";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/admin";
import { checkGuestToken } from "@/lib/tables/sessions-data";
import { GUEST_COOKIE } from "@/lib/tables/guest-cookie";
import { mergeLines, type SharedLine } from "@/lib/tables/group-cart";
import { rateLimit } from "@/lib/ratelimit";

const actionSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("add"),
    itemId: z.string().uuid(),
    quantityMilli: z.number().int().min(250).max(10_000).default(1000),
    courseNo: z.number().int().min(1).max(9).optional(),
    note: z.string().trim().max(120).optional(),
  }),
  z.object({ action: z.literal("remove"), lineId: z.string().uuid().optional(), itemId: z.string().uuid().optional() }),
  z.object({ action: z.literal("clear") }),
]);

export type SharedCartResponse = {
  lines: SharedLine[];
  label: string;
};

async function currentGuest() {
  const token = (await cookies()).get(GUEST_COOKIE)?.value;
  if (!token) return null;
  const session = await checkGuestToken(token);
  if (!session || !session.usable) return null;
  return session;
}

export async function GET(): Promise<NextResponse> {
  const guest = await currentGuest();
  if (!guest) return NextResponse.json({ error: "session_required" }, { status: 409 });

  const admin = createAdminClient();
  const { data } = await admin.rpc("cart_list", { p: { table_session_id: guest.tableSessionId } });
  const rows = Array.isArray(data) ? data : [];

  const lines: SharedLine[] = rows.map((row: Record<string, unknown>) => ({
    id: String(row.id),
    guestLabel: String(row.guest_label),
    menuItemId: String(row.menu_item_id),
    name: String(row.name),
    unitPriceMinor: Number(row.unit_price_minor),
    quantityMilli: Number(row.quantity_milli),
    note: (row.note as string | null) ?? null,
    courseNo: Number(row.course_no ?? 1),
  }));

  return NextResponse.json({ lines: mergeLines(lines), label: guest.label });
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const guest = await currentGuest();
  if (!guest) return NextResponse.json({ error: "session_required" }, { status: 409 });

  const limited = await rateLimit(`cart:${guest.guestSessionId}`, 60, 60);
  if (!limited.allowed) return NextResponse.json({ error: "too_many" }, { status: 429 });

  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }

  const parsed = actionSchema.safeParse(raw);
  if (!parsed.success) return NextResponse.json({ error: "validation_failed" }, { status: 400 });

  const admin = createAdminClient();
  const shared = { table_session_id: guest.tableSessionId, guest_session_id: guest.guestSessionId };

  if (parsed.data.action === "add") {
    const { error } = await admin.rpc("cart_add", {
      p: {
        ...shared,
        menu_item_id: parsed.data.itemId,
        quantity_milli: parsed.data.quantityMilli,
        course_no: parsed.data.courseNo ?? 1,
        note: parsed.data.note ?? null,
      },
    });

    return NextResponse.json({ ok: !error }, { status: error ? 400 : 200 });
  }

  if (parsed.data.action === "remove") {
    const { error } = await admin.rpc("cart_remove", {
      p: { ...shared, line_id: parsed.data.lineId ?? null, menu_item_id: parsed.data.itemId ?? null },
    });
    return NextResponse.json({ ok: !error }, { status: error ? 400 : 200 });
  }

  const { error } = await admin.rpc("cart_clear", { p: shared });
  return NextResponse.json({ ok: !error }, { status: error ? 400 : 200 });
}
