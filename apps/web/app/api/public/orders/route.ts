import { NextResponse, type NextRequest } from "next/server";
import { createHash } from "node:crypto";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/admin";
import { loadPublicBranch } from "@/lib/public/menu";
import { loadPosSettings } from "@/lib/pos/settings";
import { priceCart, type CartLine } from "@/lib/pos/pricing";
import { buildOrderPayload } from "@/lib/pos/payload";
import { businessDateFor } from "@/lib/pos/settings";
import { rateLimit } from "@/lib/ratelimit";
import { error as logError, info } from "@/lib/logger";
import { loadTableByQrToken } from "@/lib/tables/data";
import { tableLabel as labelForTable } from "@/lib/tables/board";

const bodySchema = z.object({
  publicToken: z.string().uuid(),
  clientOrderId: z.string().uuid(),
  orderType: z.enum(["dine_in", "takeaway", "pickup", "delivery"]),
  tableLabel: z.string().max(40).optional(),
  /** Phase 22: table ke QR ka token — table number customer se poochne ki zaroorat nahi. */
  tableToken: z.string().min(8).max(40).optional(),
  customerName: z.string().min(2).max(80),
  customerPhone: z.string().min(7).max(20),
  notes: z.string().max(200).optional(),
  lines: z
    .array(
      z.object({
        itemId: z.string().uuid(),
        quantityMilli: z.number().int().min(250).max(50_000),
      }),
    )
    .min(1)
    .max(40),
});

function clientFingerprint(request: NextRequest): string {
  const forwarded = request.headers.get("x-forwarded-for") ?? "";
  const ip = forwarded.split(",")[0]?.trim() || request.headers.get("x-real-ip") || "unknown";
  return createHash("sha256").update(ip).digest("hex").slice(0, 32);
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }

  const parsed = bodySchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json({ error: "validation_failed" }, { status: 400 });
  }

  const input = parsed.data;
  const branch = await loadPublicBranch(input.publicToken);

  if (!branch) {
    return NextResponse.json({ error: "invalid_link" }, { status: 404 });
  }

  if (!branch.onlineOrderingEnabled) {
    return NextResponse.json({ error: "ordering_disabled" }, { status: 403 });
  }

  const fingerprint = clientFingerprint(request);
  const limited = await rateLimit(`qr-order:${branch.tenantId}:${fingerprint}`, 8, 600);
  if (!limited.allowed) {
    return NextResponse.json({ error: "rate_limited" }, { status: 429 });
  }

  // Phase 22: table token diya ho to wo isi branch ki active table honi chahiye
  let tableId: string | null = null;
  let tableText: string | null = input.tableLabel?.trim() || null;

  if (input.tableToken) {
    const table = await loadTableByQrToken(input.tableToken);
    if (!table || table.tenantId !== branch.tenantId || table.branchId !== branch.branchId) {
      return NextResponse.json({ error: "unknown_table" }, { status: 400 });
    }
    tableId = table.id;
    tableText = labelForTable(table);
  }

  const orderType = tableId ? "dine_in" : input.orderType;

  const supabase = createAdminClient();
  const settings = await loadPosSettings(branch.tenantId, branch.branchId);

  const items = new Map<
    string,
    { id: string; name: string; priceMinor: number; taxRateId: string | null; taxName: string | null; taxRateBps: number | null; taxInclusive: boolean }
  >();
  for (const category of branch.categories) {
    for (const item of category.items) {
      items.set(item.id, {
        id: item.id,
        name: item.name,
        priceMinor: item.priceMinor,
        taxRateId: item.taxRateId,
        taxName: item.taxName,
        taxRateBps: item.taxRateBps,
        taxInclusive: item.taxInclusive,
      });
    }
  }

  const unknown = input.lines.filter((line) => !items.has(line.itemId)).map((line) => line.itemId);
  if (unknown.length > 0) {
    return NextResponse.json({ error: "unknown_items", items: unknown }, { status: 400 });
  }

  const cart: CartLine[] = input.lines.map((line, index) => {
    const item = items.get(line.itemId)!;
    return {
      lineId: `${index + 1}`,
      itemId: item.id,
      quantityMilli: line.quantityMilli,
      modifiers: [],
    };
  });

  const pricingMenu = new Map(
    [...items.values()].map((item) => [
      item.id,
      {
        itemId: item.id,
        name: item.name,
        basePriceMinor: item.priceMinor,
        taxRateId: item.taxRateId,
        taxName: item.taxName,
        taxRateBps: item.taxRateBps,
        taxInclusive: item.taxInclusive,
      },
    ]),
  );

  let totals;
  try {
    totals = priceCart(cart, {
      menu: pricingMenu,
      orderDiscountMinor: 0,
      serviceChargePercentBps: 0,
      tipMinor: 0,
      roundingUnitMinor: settings.roundingUnitMinor,
    });
  } catch {
    return NextResponse.json({ error: "pricing_failed" }, { status: 400 });
  }

  const businessDate = businessDateFor(new Date(), settings.timezone, settings.businessDayCutoff);

  const payload = buildOrderPayload({
    tenantId: branch.tenantId,
    branchId: branch.branchId,
    businessDate,
    clientOrderId: input.clientOrderId,
    idempotencyKey: `qr:${input.clientOrderId}`,
    orderType,
    profileId: null,
    currency: settings.currency,
    taxMode: settings.taxMode,
    totals,
    cart,
    tableLabel: tableText,
    tableId,
    customerName: input.customerName,
    customerPhone: input.customerPhone,
    notes: input.notes ?? null,
    source: "qr",
  });

  const { data, error } = await supabase.rpc("create_public_order", {
    p_payload: { ...payload, public_token: input.publicToken },
  });

  if (error) {
    logError("public.order.failed", { error: error.message });
    await supabase.rpc("log_public_order_attempt", {
      p_tenant: branch.tenantId,
      p_branch: branch.branchId,
      p_ip_hash: fingerprint,
      p_outcome: "rejected",
      p_reason: error.message.slice(0, 120),
    });

    if (error.message.includes("closed")) {
      return NextResponse.json({ error: "day_closed" }, { status: 409 });
    }
    if (error.message.includes("turned off") || error.message.includes("invalid or inactive")) {
      return NextResponse.json({ error: "ordering_disabled" }, { status: 403 });
    }
    return NextResponse.json({ error: "order_failed" }, { status: 500 });
  }

  const row = (Array.isArray(data) ? data[0] : data) as
    | { order_id: string; order_number: number; public_token: string }
    | undefined;

  if (!row) return NextResponse.json({ error: "order_failed" }, { status: 500 });

  // Phase 22: QR se aaya order khud us table par bandh jata hai
  if (tableId) {
    const { error: attachError } = await supabase
      .from("orders")
      .update({ table_id: tableId })
      .eq("tenant_id", branch.tenantId)
      .eq("id", row.order_id);

    if (attachError) logError("public.order.table_attach_failed", { error: attachError.message });
  }

  await supabase.rpc("log_public_order_attempt", {
    p_tenant: branch.tenantId,
    p_branch: branch.branchId,
    p_ip_hash: fingerprint,
    p_outcome: "created",
  });

  info("public.order.created", {
    orderNumber: row.order_number,
    branchId: branch.branchId,
    totalMinor: totals.totalMinor,
  });

  return NextResponse.json({
    orderNumber: Number(row.order_number),
    orderToken: row.public_token,
    totalMinor: totals.totalMinor,
    statusUrl: `/m/${input.publicToken}/order/${row.public_token}`,
  });
}
