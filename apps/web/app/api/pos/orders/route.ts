import { NextResponse, type NextRequest } from "next/server";
import { cookies } from "next/headers";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/admin";
import { syncOrderRounds } from "@/lib/pos/round-sync";
import { PIN_SESSION_COOKIE, verifyPinSession } from "@/lib/session";
import { priceCart, priceCartV2, toOrderTotals, type CartLine, type MenuPricingRow } from "@/lib/pos/pricing";
import { buildOrderPayload } from "@/lib/pos/payload";
import { manualDiscountMinor, normalizeCode } from "@/lib/discounts/math";
import { loadPosSettings, businessDateFor } from "@/lib/pos/settings";
import { rateLimit } from "@/lib/ratelimit";
import { writeAudit } from "@/lib/audit";
import { info, error as logError } from "@/lib/logger";
import { notifyOrderCreated } from "@/lib/notifications/events";
import { findActiveTable } from "@/lib/tables/data";
import { tableLabel as labelForTable } from "@/lib/tables/board";
import { linkAddonOrder } from "@/lib/pos/addons-data";
import { originGuard } from "@/lib/http/origin";
import { requireSensitive } from "@/lib/auth/permission-service";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { ipFromHeaders } from "@/lib/security/events";
import { requireModule } from "@/lib/modules/guard";
import { loadPosDeals } from "@/lib/deals/data";
import { bestDeal } from "@/lib/deals/pricing";

const cartLineSchema = z.object({
  lineId: z.string().min(1),
  itemId: z.string().uuid(),
  quantityMilli: z.number().int().min(1).max(500_000),
  modifiers: z
    .array(
      z.object({
        optionId: z.string().uuid(),
        quantity: z.number().int().min(1).max(20),
      }),
    )
    .max(20)
    .default([]),
  lineDiscountMinor: z.number().int().min(0).optional(),
  /** Phase 30 — course timing (1 = foran, 2+ = hold). */
  course: z.number().int().min(1).max(9).optional(),
});

const orderRequestSchema = z.object({
  clientOrderId: z.string().uuid(),
  idempotencyKey: z.string().min(8).max(120),
  orderType: z.enum(["dine_in", "takeaway", "delivery", "pickup"]),
  tableLabel: z.string().max(40).optional(),
  /** Phase 22: dine-in table. Diya jaye to order us table par bandhta hai. */
  tableId: z.string().uuid().optional(),
  customerName: z.string().max(80).optional(),
  customerPhone: z.string().max(20).optional(),
  notes: z.string().max(500).optional(),
  discount: z
    .discriminatedUnion("type", [
      z.object({ type: z.literal("coupon"), code: z.string().min(2).max(32) }),
      z.object({
        // Phase 58 — deal/combos (server khud discount nikalta hai, browser ka number nahi).
        type: z.literal("deal"),
        dealId: z.string().uuid().optional(),
      }),
      z.object({
        type: z.literal("manual"),
        valueType: z.enum(["percent", "amount"]),
        value: z.number().positive().max(1_000_000_000),
        reason: z.string().min(3).max(200),
      }),
    ])
    .optional(),
  tipMinor: z.number().int().min(0).optional(),
  /** Phase 43 — settled bill ke baad dusra round. */
  addonOf: z.string().uuid().optional(),
  /** Phase 52 — training mode: order asli sale mein nahi ginta. */
  isTraining: z.boolean().optional(),
  lines: z.array(cartLineSchema).min(1).max(100),
});

type MenuRow = {
  item_id: string;
  item_name: string;
  base_price_minor: number;
  tax_rate_id: string | null;
  tax_name: string | null;
  tax_rate_bps: number | null;
  tax_inclusive: boolean | null;
};

type OptionRow = {
  id: string;
  name: string;
  price_delta_minor: number;
};

export async function POST(request: NextRequest): Promise<NextResponse> {
  const csrf = originGuard(request);
  if (csrf) return csrf;

  const cookieStore = await cookies();
  const token = cookieStore.get(PIN_SESSION_COOKIE)?.value;
  const session = token ? await verifyPinSession(token) : null;

  if (!session || !session.tenantId || !session.branchId) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  // Phase 58 — POS core module (plan mein na ho to order nahi banta).
  const blockedModule = await requireModule(session.tenantId, "pos_core");
  if (blockedModule) return blockedModule;

  const limited = await rateLimit(`pos-order:${session.profileId}`, 120, 60);
  if (!limited.allowed) {
    return NextResponse.json({ error: "rate_limited" }, { status: 429 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }

  const parsed = orderRequestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "validation_failed", issues: parsed.error.issues.map((i) => i.path.join(".")) },
      { status: 400 },
    );
  }

  const input = parsed.data;
  const supabase = createAdminClient();
  const tenantId = session.tenantId;
  const branchId = session.branchId;

  const itemIds = [...new Set(input.lines.map((line) => line.itemId))];
  const { data: menuRows, error: menuError } = await supabase
    .from("pos_menu")
    .select("item_id, item_name, base_price_minor, tax_rate_id, tax_name, tax_rate_bps, tax_inclusive")
    .eq("tenant_id", tenantId)
    .in("item_id", itemIds);

  if (menuError) {
    logError("pos.order.menu_lookup_failed", { error: menuError.message });
    return NextResponse.json({ error: "menu_unavailable" }, { status: 503 });
  }

  const menu = new Map<string, MenuPricingRow>();
  for (const row of (menuRows ?? []) as MenuRow[]) {
    menu.set(row.item_id, {
      itemId: row.item_id,
      name: row.item_name,
      basePriceMinor: Number(row.base_price_minor),
      taxRateId: row.tax_rate_id,
      taxName: row.tax_name,
      taxRateBps: row.tax_rate_bps === null ? null : Number(row.tax_rate_bps),
      taxInclusive: row.tax_inclusive ?? true,
    });
  }

  const missing = itemIds.filter((id) => !menu.has(id));
  if (missing.length > 0) {
    return NextResponse.json({ error: "unknown_items", items: missing }, { status: 400 });
  }

  const optionIds = [...new Set(input.lines.flatMap((line) => line.modifiers.map((m) => m.optionId)))];
  const optionPrice = new Map<string, OptionRow>();
  if (optionIds.length > 0) {
    const { data: optionRows } = await supabase
      .from("modifier_options")
      .select("id, name, price_delta_minor")
      .eq("tenant_id", tenantId)
      .in("id", optionIds);

    for (const row of (optionRows ?? []) as OptionRow[]) {
      optionPrice.set(row.id, row);
    }

    const unknownOptions = optionIds.filter((id) => !optionPrice.has(id));
    if (unknownOptions.length > 0) {
      return NextResponse.json({ error: "unknown_modifiers", options: unknownOptions }, { status: 400 });
    }
  }

  // Phase 22: table di gayi ho to wo isi branch ki active table honi chahiye
  let tableId: string | null = null;
  let tableText: string | null = input.tableLabel ?? null;

  if (input.tableId) {
    const table = await findActiveTable(tenantId, branchId, input.tableId);
    if (!table) {
      return NextResponse.json({ error: "unknown_table" }, { status: 400 });
    }
    tableId = table.id;
    tableText = labelForTable(table);
  }

  const orderType = tableId ? "dine_in" : input.orderType;

  const settings = await loadPosSettings(tenantId, branchId);

  const cart: CartLine[] = input.lines.map((line) => ({
    lineId: line.lineId,
    itemId: line.itemId,
    quantityMilli: line.quantityMilli,
    lineDiscountMinor: line.lineDiscountMinor,
    modifiers: line.modifiers.map((modifier) => {
      const option = optionPrice.get(modifier.optionId);
      return {
        optionId: modifier.optionId,
        name: option?.name ?? "",
        priceDeltaMinor: Number(option?.price_delta_minor ?? 0),
        quantity: modifier.quantity,
      };
    }),
  }));

  let baseTotals;
  try {
    baseTotals = priceCart(cart, {
      menu,
      orderDiscountMinor: 0,
      serviceChargePercentBps: settings.serviceChargePercentBps,
      tipMinor: input.tipMinor ?? 0,
      roundingUnitMinor: settings.roundingUnitMinor,
    });
  } catch {
    return NextResponse.json({ error: "pricing_failed" }, { status: 400 });
  }

  const subtotalMinor = baseTotals.subtotalMinor;
  let discountMinor = 0;
  let discountCode: string | null = null;
  let discountKind: "coupon" | "manual" | "deal" | null = null;
  let discountReason: string | null = null;

  if (input.discount?.type === "coupon") {
    const code = normalizeCode(input.discount.code);
    const { data: preview, error: previewError } = await supabase.rpc("preview_discount", {
      p_tenant: tenantId,
      p_code: code,
      p_subtotal_minor: subtotalMinor,
    });

    if (previewError) {
      logError("pos.discount.preview_failed", { error: previewError.message });
      return NextResponse.json({ error: "discount_check_failed" }, { status: 500 });
    }

    const result = preview as {
      ok?: boolean;
      error?: string;
      discount_minor?: number;
      min_order_minor?: number;
    } | null;

    if (!result?.ok) {
      return NextResponse.json(
        { error: "discount_rejected", reason: result?.error ?? "unknown_code", minOrderMinor: result?.min_order_minor },
        { status: 409 },
      );
    }

    discountMinor = Number(result.discount_minor ?? 0);
    discountCode = code;
    discountKind = "coupon";
  } else if (input.discount?.type === "deal") {
    // Phase 58 — combo/happy hour: server khud hisaab karta hai (best deal ya
    // jo UI ne chuni). Bachat total se zyada nahi ho sakti.
    const deals = await loadPosDeals(tenantId);
    const lines = cart.map((line) => ({
      itemId: line.itemId,
      qty: Math.max(1, Math.round(line.quantityMilli / 1000)),
      unitPriceMinor: menu.get(line.itemId)?.basePriceMinor ?? 0,
    }));

    const dealId = input.discount.dealId;
    const chosen = dealId ? deals.find((deal) => deal.id === dealId) ?? null : null;

    const result = chosen
      ? { dealId: chosen.id, dealName: chosen.name, discountMinor: bestDeal({ deals: [chosen], lines, now: new Date(), timeZone: settings.timezone })?.discountMinor ?? 0 }
      : (() => {
          const best = bestDeal({ deals, lines, now: new Date(), timeZone: settings.timezone });
          return best
            ? { dealId: best.dealId, dealName: best.dealName, discountMinor: best.discountMinor }
            : null;
        })();

    if (!result || result.discountMinor <= 0) {
      return NextResponse.json(
        { error: "deal_rejected", reason: "no_discount" },
        { status: 409 },
      );
    }

    discountMinor = Math.min(result.discountMinor, subtotalMinor);
    discountCode = null;
    discountKind = "deal";
    discountReason = result.dealName;
  } else if (input.discount?.type === "manual") {
    // Phase 57 — manual discount permission se (order.discount), role se nahi.
    try {
      await requireSensitive({
        tenantId: session.tenantId,
        role: session.role,
        profileId: session.profileId,
        branchId: session.branchId,
        action: "discount",
        ip: ipFromHeaders(request.headers),
      });
    } catch (err) {
      if (err instanceof PermissionDeniedError) {
        return NextResponse.json({ error: "forbidden", reason: "order.discount" }, { status: 403 });
      }
      throw err;
    }

    const decision = manualDiscountMinor({
      kind: input.discount.valueType,
      value: input.discount.value,
      subtotalMinor,
      exponent: settings.currency.exponent,
    });

    if (!decision.ok) {
      return NextResponse.json({ error: "discount_rejected", reason: decision.error }, { status: 409 });
    }

    discountMinor = decision.discountMinor;
    discountKind = "manual";
    discountReason = input.discount.reason;
  }

  let totalsV2;
  let totals;
  try {
    totalsV2 = priceCartV2(cart, {
      menu,
      orderDiscountMinor: discountMinor,
      serviceChargePercentBps: settings.serviceChargePercentBps,
      tipMinor: input.tipMinor ?? 0,
      roundingUnitMinor: settings.roundingUnitMinor,
    });
    totals = toOrderTotals(totalsV2);
  } catch {
    return NextResponse.json({ error: "pricing_failed" }, { status: 400 });
  }

  if (input.addonOf) {
    if (!tableId) return NextResponse.json({ error: "addon_needs_table" }, { status: 400 });

    const { data: settled } = await supabase.rpc("order_is_settled", {
      p_tenant: tenantId,
      p_order: input.addonOf,
    });

    if (!settled) return NextResponse.json({ error: "not_settled" }, { status: 409 });

    const { data: parent } = await supabase
      .from("orders")
      .select("id, table_id, branch_id")
      .eq("tenant_id", tenantId)
      .eq("id", input.addonOf)
      .maybeSingle();

    if (!parent || parent.table_id !== tableId || parent.branch_id !== branchId) {
      return NextResponse.json({ error: "wrong_table" }, { status: 400 });
    }
  }

  const businessDate = businessDateFor(new Date(), settings.timezone, settings.businessDayCutoff);

  const payload = buildOrderPayload({
    tenantId,
    branchId,
    businessDate,
    clientOrderId: input.clientOrderId,
    idempotencyKey: input.idempotencyKey,
    orderType,
    profileId: session.profileId,
    currency: settings.currency,
    taxMode: settings.taxMode,
    totals,
    cart,
    tableLabel: tableText,
    tableId,
    customerName: input.customerName ?? null,
    customerPhone: input.customerPhone ?? null,
    notes: input.notes ?? null,
    discountCode,
    discountKind,
    discountReason,
  });

  const { data, error } = await supabase.rpc("create_order_with_discount", { p_payload: payload });

  if (!error && input.isTraining && data) {
    // Training ka nishan alag update se — billing RPC ko chhedne ki zaroorat nahi.
    const createdId = (data as { id?: string }).id;
    if (createdId) {
      await supabase.from("orders").update({ is_training: true }).eq("id", createdId).eq("tenant_id", tenantId);
    }
  }
  if (error) {
    logError("pos.order.create_failed", { error: error.message });
    return NextResponse.json({ error: "order_failed" }, { status: 500 });
  }

  // Phase 56 — draft ke rounds order par stamp karo (KDS round grouping ke liye).
  if (data) {
    const createdForRounds = (Array.isArray(data) ? data[0] : data) as { created_order_id?: string } | undefined;
    if (createdForRounds?.created_order_id) {
      try {
        await syncOrderRounds(supabase, {
          tenantId,
          orderId: createdForRounds.created_order_id,
          draftLineIds: cart.map((line) => line.lineId),
        });
      } catch {
        // Rounds na bhi lagen to order apni jagah sahi hai — KDS round 1 dikhayega.
      }
    }
  }

  const row = (Array.isArray(data) ? data[0] : data) as
    | {
        created_order_id: string;
        order_number: number;
        idempotent: boolean;
        discount_minor: number;
      }
    | undefined;

  if (!row) {
    return NextResponse.json({ error: "order_failed" }, { status: 500 });
  }

  // Phase 22: RPC pura payload column-by-column parhta hai — table_id alag se lagate hain.
  // Idempotent retry mein bhi safe hai (wahi value dobara likhi jati hai).
  if (tableId) {
    const { error: attachError } = await supabase
      .from("orders")
      .update({ table_id: tableId })
      .eq("tenant_id", tenantId)
      .eq("id", row.created_order_id);

    if (attachError) {
      logError("pos.order.table_attach_failed", { error: attachError.message });
    }
  }

  // Phase 50 (M1): billing snapshot — version ke sath, immutable. Replay par dobara nahi likhta.
  const { error: snapshotError } = await supabase.from("order_billing_snapshots").upsert(
    {
      order_id: row.created_order_id,
      tenant_id: tenantId,
      branch_id: branchId,
      billing_version: totalsV2.billingVersion,
      totals: totalsV2,
      settings: totalsV2.settings,
      lines: totalsV2.lines,
    },
    { onConflict: "order_id", ignoreDuplicates: true },
  );

  if (snapshotError) {
    logError("pos.order.snapshot_failed", { error: snapshotError.message });
  }

  const { error: idempotencyError } = await supabase.from("billing_idempotency").upsert(
    {
      tenant_id: tenantId,
      idempotency_key: input.idempotencyKey,
      kind: "order",
      entity_id: row.created_order_id,
    },
    { onConflict: "tenant_id,idempotency_key,kind", ignoreDuplicates: true },
  );

  if (idempotencyError) {
    logError("pos.order.idempotency_failed", { error: idempotencyError.message });
  }

  // Phase 30 — course timing: RPC columns nahi parhta, is liye line_no se set karte hain.
  // lines ki tarteeb wahi hai jo bheji gayi (line_no 1 se shuru).
  const courseByLineNo = input.lines
    .map((line, index) => ({ lineNo: index + 1, course: line.course ?? 1 }))
    .filter((entry) => entry.course > 1);

  if (courseByLineNo.length > 0) {
    await Promise.all(
      courseByLineNo.map(async (entry) => {
        const { error: courseError } = await supabase
          .from("order_items")
          .update({ course_no: entry.course })
          .eq("tenant_id", tenantId)
          .eq("order_id", row.created_order_id)
          .eq("line_no", entry.lineNo);

        if (courseError) {
          logError("pos.order.course_failed", { error: courseError.message, lineNo: entry.lineNo });
        }
      }),
    );
  }

  let addonRound: number | null = null;

  if (tableId && input.addonOf) {
    const link = await linkAddonOrder({
      tenantId,
      orderId: row.created_order_id,
      parentOrderId: input.addonOf,
    });

    if (link.ok) {
      addonRound = link.round;
    } else {
      logError("pos.order.addon_link_failed", { error: link.error, orderId: row.created_order_id });
    }
  }

  if (!row.idempotent) {
    await writeAudit({
      tenantId,
      actorId: session.profileId,
      action: addonRound ? "order.addon_created" : "order.created",
      entityType: "order",
      entityId: row.created_order_id,
      after: {
        orderNumber: row.order_number,
        totalMinor: totals.totalMinor,
        discountMinor,
        discountCode,
        discountKind,
        ...(tableId ? { tableId, tableLabel: tableText } : {}),
        ...(addonRound ? { addonRound, addonOf: input.addonOf } : {}),
      },
      correlationId: request.headers.get("x-correlation-id"),
    });
    info("pos.order.created", { orderNumber: row.order_number, totalMinor: totals.totalMinor });

    // Phase 12: owner/manager ko naya order alert (best-effort — order rukta nahi)
    const itemsLabel = totals.lines
      .map((line) => `${Math.max(1, Math.round(line.quantityMilli / 1000))}× ${line.name}`)
      .slice(0, 6)
      .join(", ");

    void notifyOrderCreated({
      tenantId,
      branchId: session.branchId,
      orderId: row.created_order_id,
      orderNumber: row.order_number,
      orderType,
      items: itemsLabel,
      totalMinor: totals.totalMinor,
      currencyExponent: settings.currency.exponent,
      createdBy: session.profileId,
    });
  }

  return NextResponse.json({
    orderId: row.created_order_id,
    orderNumber: row.order_number,
    idempotent: row.idempotent,
    addonRound,
    totals: {
      subtotalMinor: totals.subtotalMinor,
      discountMinor: totals.discountMinor,
      taxMinor: totals.taxMinor,
      serviceChargeMinor: totals.serviceChargeMinor,
      tipMinor: totals.tipMinor,
      roundingMinor: totals.roundingMinor,
      totalMinor: totals.totalMinor,
      discountCode,
      discountKind,
      taxBreakdown: totals.taxBreakdown,
      lines: totals.lines,
    },
  });
}
