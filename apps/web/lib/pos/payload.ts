import type { OrderTotals } from "@restaurant/billing";
import type { CartLine } from "@/lib/pos/pricing";
import type { Currency } from "@restaurant/money";

export type OrderPayloadInput = {
  tenantId: string;
  branchId: string;
  businessDate: string;
  clientOrderId: string;
  idempotencyKey: string;
  orderType: "dine_in" | "takeaway" | "delivery" | "pickup";
  status?: "open" | "sent_to_kitchen";
  profileId: string | null;
  source?: "pos" | "qr" | "website" | "widget" | "api" | "phone" | "aggregator";
  currency: Currency;
  taxMode: "inclusive" | "exclusive";
  totals: OrderTotals;
  cart: readonly CartLine[];
  tableLabel?: string | null;
  /** Phase 22: dine-in table (dining_tables). RPC isay nahi parhta — API attach karta hai. */
  tableId?: string | null;
  tableSessionId?: string | null;
  needsConfirmation?: boolean;
  customerName?: string | null;
  customerPhone?: string | null;
  notes?: string | null;
  discountCode?: string | null;
  discountKind?: "coupon" | "manual" | "deal" | null;
  discountReason?: string | null;
};

export type OrderPayload = ReturnType<typeof buildOrderPayload>;

export function buildOrderPayload(input: OrderPayloadInput): Record<string, unknown> {
  const { totals } = input;

  return {
    tenant_id: input.tenantId,
    branch_id: input.branchId,
    business_date: input.businessDate,
    device_id: null,
    client_order_id: input.clientOrderId,
    idempotency_key: input.idempotencyKey,
    order_type: input.orderType,
    status: input.status ?? "sent_to_kitchen",
    source: input.source ?? "pos",
    table_label: input.tableLabel ?? null,
    table_id: input.tableId ?? null,
    table_session_id: input.tableSessionId ?? null,
    needs_confirmation: input.needsConfirmation ?? false,
    customer_name: input.customerName ?? null,
    customer_phone: input.customerPhone ?? null,
    notes: input.notes ?? null,
    discount_code: input.discountCode ?? null,
    discount_kind: input.discountKind ?? null,
    discount_reason: input.discountReason ?? null,
    currency: input.currency.code,
    currency_exponent: input.currency.exponent,
    tax_mode: input.taxMode,
    subtotal_minor: totals.subtotalMinor,
    discount_minor: totals.discountMinor,
    service_charge_minor: totals.serviceChargeMinor + totals.serviceChargeTaxMinor,
    tax_minor: totals.taxMinor,
    tip_minor: totals.tipMinor,
    rounding_minor: totals.roundingMinor,
    total_minor: totals.totalMinor,
    tax_breakdown: totals.taxBreakdown,
    created_by: input.profileId,
    lines: totals.lines.map((line, index) => ({
      menu_item_id: line.itemId,
      name: line.name,
      unit_price_minor: line.unitPriceMinor,
      quantity_milli: line.quantityMilli,
      gross_minor: line.grossMinor,
      discount_minor: line.discountMinor,
      tax_rate_id: line.tax?.rateId ?? null,
      tax_name: line.tax?.name ?? null,
      tax_rate_bps: line.tax?.rateBps ?? null,
      tax_inclusive: line.tax?.mode === "inclusive",
      tax_minor: line.taxMinor,
      total_minor: line.totalMinor,
      notes: line.notes ?? null,
      modifiers: (input.cart[index]?.modifiers ?? []).map((modifier) => ({
        modifier_option_id: modifier.optionId,
        name: modifier.name,
        price_delta_minor: modifier.priceDeltaMinor,
        quantity: modifier.quantity,
      })),
    })),
  };
}
