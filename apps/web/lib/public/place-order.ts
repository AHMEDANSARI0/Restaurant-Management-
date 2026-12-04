import { createAdminClient } from "@/lib/supabase/admin";
import type { PublicBranch } from "@/lib/public/menu";
import { businessDateFor, loadPosSettings } from "@/lib/pos/settings";
import { priceCart, type CartLine } from "@/lib/pos/pricing";
import { buildOrderPayload } from "@/lib/pos/payload";
import {
  isSessionUsable,
  normalizeSecurityLevel,
  shouldRequireConfirmation,
} from "@/lib/tables/sessions";
import { checkGuestToken, loadOpenSession } from "@/lib/tables/sessions-data";
import { quoteDeliveryZone } from "@/lib/delivery/zones-data";
import { linkAddonOrder, openAddonRound } from "@/lib/pos/addons-data";
import { loadTableByQrToken } from "@/lib/tables/data";
import { tableLabel as labelForTable } from "@/lib/tables/board";
import { error as logError } from "@/lib/logger";

export type PlaceOrderLine = { itemId: string; quantityMilli: number; guestLabel?: string | null };

export type PlaceOrderInput = {
  branch: PublicBranch;
  publicToken: string;
  clientOrderId: string;
  orderType: "dine_in" | "takeaway" | "pickup" | "delivery";
  tableToken?: string | null;
  tableLabel?: string | null;
  customerName: string;
  customerPhone: string;
  notes?: string | null;
  lines: PlaceOrderLine[];
  guestSessionToken?: string | null;
  tableGuests?: number;
  delivery?: { lat: number; lng: number; address: string; landmark?: string | null } | null;
  /** Guest ka chuna hua slot (ISO) — "1 ghante baad chahiye" */
  requestedFor?: string | null;
  ipHash: string;
};

export type PlaceOrderResult =
  | { ok: true; orderId: string; orderNumber: number; orderToken: string; totalMinor: number }
  | { ok: false; error: string };

export async function placePublicOrder(input: PlaceOrderInput): Promise<PlaceOrderResult> {
  const supabase = createAdminClient();
  const settings = await loadPosSettings(input.branch.tenantId, input.branch.branchId);

  let tableId: string | null = null;
  let tableText: string | null = input.tableLabel?.trim() || null;

  if (input.tableToken) {
    const table = await loadTableByQrToken(input.tableToken);
    if (
      !table ||
      table.tenantId !== input.branch.tenantId ||
      table.branchId !== input.branch.branchId
    ) {
      return { ok: false, error: "unknown_table" };
    }
    tableId = table.id;
    tableText = labelForTable(table);
  }

  const menu = new Map<
    string,
    {
      id: string;
      name: string;
      priceMinor: number;
      taxRateId: string | null;
      taxName: string | null;
      taxRateBps: number | null;
      taxInclusive: boolean;
    }
  >();

  for (const category of input.branch.categories) {
    for (const item of category.items) {
      menu.set(item.id, {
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

  const unknown = input.lines.filter((line) => !menu.has(line.itemId)).map((line) => line.itemId);
  if (unknown.length > 0) return { ok: false, error: "unknown_items" };

  const cart: CartLine[] = input.lines.map((line, index) => ({
    lineId: `${index + 1}`,
    itemId: line.itemId,
    quantityMilli: line.quantityMilli,
    modifiers: [],
  }));

  const pricingMenu = new Map(
    [...menu.values()].map((item) => [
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
    return { ok: false, error: "pricing_failed" };
  }

  const orderType = tableId ? "dine_in" : input.orderType;
  let sessionId: string | null = null;
  let addonOf: string | null = null;
  let needsConfirmation = false;
  let deliveryFeeMinor = 0;
  let deliveryAddress: string | null = null;
  let deliveryLandmark: string | null = null;

  if (orderType === "delivery") {
    const address = input.delivery?.address?.trim() ?? "";
    const lat = input.delivery?.lat;
    const lng = input.delivery?.lng;

    if (address.length < 10) return { ok: false, error: "address_required" };
    if (typeof lat !== "number" || typeof lng !== "number") return { ok: false, error: "location_required" };

    const quote = await quoteDeliveryZone({
      tenantId: input.branch.tenantId,
      branchId: input.branch.branchId,
      lat,
      lng,
      subtotalMinor: totals.subtotalMinor,
    });

    if (!quote) return { ok: false, error: "order_failed" };
    if (!quote.inZone) return { ok: false, error: "outside_zone" };
    if (!quote.meetsMinimum) return { ok: false, error: "below_minimum" };

    deliveryFeeMinor = quote.feeMinor;
    deliveryAddress = address;
    deliveryLandmark = input.delivery?.landmark?.trim() || null;
    totals = { ...totals, totalMinor: totals.totalMinor + deliveryFeeMinor };
  }

  if (tableId) {
    const openSession = await loadOpenSession(input.branch.tenantId, tableId);

    if (openSession && isSessionUsable(openSession)) {
      sessionId = openSession.id;
    } else {
      const addon = await openAddonRound({
        tenantId: input.branch.tenantId,
        branchId: input.branch.branchId,
        tableId,
        guestCount: input.tableGuests ?? 2,
      });

      if (!addon.ok) return { ok: false, error: "session_required" };

      sessionId = addon.sessionId;
      addonOf = addon.parentOrderId;
    }

    const guest = input.guestSessionToken ? await checkGuestToken(input.guestSessionToken) : null;
    const deviceKnown = Boolean(guest && guest.usable && guest.tableSessionId === sessionId);

    const { data: sessionOrders } = await supabase
      .from("orders")
      .select("id")
      .eq("tenant_id", input.branch.tenantId)
      .eq("table_session_id", sessionId)
      .neq("status", "voided");

    needsConfirmation = shouldRequireConfirmation({
      level: normalizeSecurityLevel(settings.qrSecurityLevel),
      newDevice: !deviceKnown,
      amountMinor: totals.totalMinor,
      thresholdMinor: settings.riskAmountThresholdMinor,
      blockedPhone: false,
      distant: false,
      ordersThisSession: (sessionOrders ?? []).length,
      orderLimit: settings.sessionOrderLimit,
      waiterConfirmSetting: settings.riskConfirmEnabled,
    });
  }

  const businessDate = businessDateFor(new Date(), settings.timezone, settings.businessDayCutoff);

  const payload = buildOrderPayload({
    tenantId: input.branch.tenantId,
    branchId: input.branch.branchId,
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
    tableSessionId: sessionId,
    needsConfirmation,
    customerName: input.customerName,
    customerPhone: input.customerPhone,
    notes: input.notes ?? null,
    source: "qr",
  });

  const orderPayload = {
    ...payload,
    ...(orderType === "delivery"
      ? {
          delivery_fee_minor: deliveryFeeMinor,
          delivery_address: deliveryAddress,
          delivery_landmark: deliveryLandmark,
          delivery_lat: input.delivery?.lat ?? null,
          delivery_lng: input.delivery?.lng ?? null,
        }
      : {}),
  };

  const { data, error } = await supabase.rpc("create_public_order", {
    p_payload: { ...orderPayload, public_token: input.publicToken },
  });

  if (error) {
    logError("public.order.failed", { error: error.message });
    await supabase.rpc("log_public_order_attempt", {
      p_tenant: input.branch.tenantId,
      p_branch: input.branch.branchId,
      p_ip_hash: input.ipHash,
      p_outcome: "rejected",
      p_reason: error.message.slice(0, 120),
    });

    if (error.message.includes("we do not deliver")) return { ok: false, error: "outside_zone" };
    if (error.message.includes("below the minimum")) return { ok: false, error: "below_minimum" };
    if (error.message.includes("delivery address")) return { ok: false, error: "address_required" };
    if (error.message.includes("delivery location")) return { ok: false, error: "location_required" };
    if (error.message.includes("delivery fee does not match")) return { ok: false, error: "fee_mismatch" };
    if (error.message.includes("closed")) return { ok: false, error: "day_closed" };
    if (error.message.includes("turned off") || error.message.includes("invalid or inactive")) {
      return { ok: false, error: "ordering_disabled" };
    }
    return { ok: false, error: "order_failed" };
  }

  const row = (Array.isArray(data) ? data[0] : data) as
    | { order_id: string; order_number: number; public_token: string }
    | undefined;

  if (!row) return { ok: false, error: "order_failed" };

  // slot (agar guest ne chuna) — DB khud maazi ka waqt mana karti hai
  if (input.requestedFor) {
    const slot = await supabase.rpc("public_order_set_slot", {
      p_order: row.order_id,
      p_requested_for: input.requestedFor,
    });
    if (slot.error) logError("public.order.slot_failed", { error: slot.error.message });
  }

  if (tableId) {
    const { error: attachError } = await supabase
      .from("orders")
      .update({ table_id: tableId, table_session_id: sessionId, needs_confirmation: needsConfirmation })
      .eq("tenant_id", input.branch.tenantId)
      .eq("id", row.order_id);

    if (attachError) logError("public.order.table_attach_failed", { error: attachError.message });

    if (addonOf) {
      const link = await linkAddonOrder({
        tenantId: input.branch.tenantId,
        orderId: row.order_id,
        parentOrderId: addonOf,
      });

      if (!link.ok) logError("public.order.addon_link_failed", { error: link.error });
    }

    const labels = input.lines.map((line) => line.guestLabel ?? null).filter(Boolean);
    if (labels.length > 0) {
      const { data: items } = await supabase
        .from("order_items")
        .select("id, line_no")
        .eq("tenant_id", input.branch.tenantId)
        .eq("order_id", row.order_id)
        .order("line_no");

      await Promise.all(
        (items ?? []).map((item, index) =>
          supabase
            .from("order_items")
            .update({ guest_label: input.lines[index]?.guestLabel ?? null })
            .eq("tenant_id", input.branch.tenantId)
            .eq("id", item.id as string),
        ),
      );
    }
  }

  await supabase.rpc("log_public_order_attempt", {
    p_tenant: input.branch.tenantId,
    p_branch: input.branch.branchId,
    p_ip_hash: input.ipHash,
    p_outcome: "created",
  });

  return {
    ok: true,
    orderId: row.order_id,
    orderNumber: Number(row.order_number),
    orderToken: row.public_token,
    totalMinor: totals.totalMinor,
  };
}
