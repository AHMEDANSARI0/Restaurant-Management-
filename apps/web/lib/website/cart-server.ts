import { createAdminClient } from "@/lib/supabase/admin";
import type { AreaQuote } from "@/lib/website/cart";

export type SiteOrderContext = {
  canOrder: boolean;
  branchName: string | null;
  busy: boolean;
  busyNote: string | null;
  leadTimeMinutes: number;
  areas: string[];
  delivers: boolean;
  currency: string;
};

const EMPTY: SiteOrderContext = {
  canOrder: false,
  branchName: null,
  busy: false,
  busyNote: null,
  leadTimeMinutes: 20,
  areas: [],
  delivers: false,
  currency: "PKR",
};

export function mapOrderContext(raw: Record<string, unknown>): SiteOrderContext {
  return {
    canOrder: Boolean(raw.can_order),
    branchName: (raw.branch_name as string) ?? null,
    busy: Boolean(raw.busy),
    busyNote: (raw.busy_note as string) ?? null,
    leadTimeMinutes: Number(raw.lead_time_minutes ?? 20),
    areas: Array.isArray(raw.areas) ? (raw.areas as string[]) : [],
    delivers: Boolean(raw.delivers),
    currency: String(raw.currency ?? "PKR"),
  };
}

export async function loadSiteOrderContext(slug: string): Promise<SiteOrderContext> {
  const admin = createAdminClient();
  const { data, error } = await admin.rpc("site_order_context", { p_tenant_slug: slug });
  if (error || !data) return EMPTY;
  return mapOrderContext(data as Record<string, unknown>);
}

/** Har area ki fee/minimum (cart 0 par), taake checkout live total dikha sake. */
export async function loadAreaQuotes(slug: string, areas: string[]): Promise<AreaQuote[]> {
  if (areas.length === 0) return [];
  const admin = createAdminClient();
  const quotes = await Promise.all(
    areas.slice(0, 20).map(async (area) => {
      const { data, error } = await admin.rpc("site_delivery_quote", {
        p_tenant_slug: slug,
        p_area: area,
        p_subtotal_minor: 0,
      });
      if (error || !data) return null;
      const raw = data as Record<string, unknown>;
      if (!raw.in_zone) return null;
      return {
        area,
        feeMinor: Number(raw.fee_minor ?? 0),
        minOrderMinor: Number(raw.min_order_minor ?? 0),
        freeDeliveryMinor: raw.free_delivery_minor === null ? null : Number(raw.free_delivery_minor ?? 0),
      } satisfies AreaQuote;
    }),
  );
  return quotes.filter((quote): quote is AreaQuote => quote !== null);
}

export type SiteSlot = { at: string; label: string };

/** 48.6 — guest ke liye aglay din ke slots (lead time + interval DB se aate hain). */
export async function loadSiteSlots(slug: string, days = 1): Promise<{ slots: SiteSlot[]; busy: boolean }> {
  const { loadOrderSlots } = await import("@/lib/website/ordering");
  const result = await loadOrderSlots(slug, days);
  return { slots: result.slots.slice(0, 40), busy: result.busy };
}

/** OTP sirf is raqam se ooper chahiye. */
export async function loadOtpThreshold(slug: string): Promise<number> {
  const { loadOrderingStatus } = await import("@/lib/website/ordering");
  const status = await loadOrderingStatus(slug);
  return status?.otpThresholdMinor ?? 500000;
}

export type PlacedOrder = {
  orderNumber: number;
  status: string;
  orderType: string;
  totalMinor: number;
  currency: string;
  /** 48.6 — chuna hua waqt (na ho to jitni jaldi ho). */
  requestedFor: string | null;
  items: { name: string; quantityMilli: number; totalMinor: number }[];
};

export async function loadPlacedOrder(token: string): Promise<PlacedOrder | null> {
  if (!/^[0-9a-f-]{36}$/i.test(token)) return null;
  const admin = createAdminClient();
  const { data, error } = await admin.rpc("public_order_status", { p_token: token });
  if (error || !data) return null;

  const raw = data as {
    order_number: number;
    status: string;
    order_type: string;
    total_minor: number;
    currency: string;
    requested_for?: string | null;
    items?: { name: string; quantity_milli: number; total_minor: number }[];
  };

  return {
    orderNumber: Number(raw.order_number),
    status: String(raw.status),
    orderType: String(raw.order_type),
    totalMinor: Number(raw.total_minor),
    currency: String(raw.currency),
    requestedFor: raw.requested_for ? String(raw.requested_for) : null,
    items: (raw.items ?? []).map((item) => ({
      name: item.name,
      quantityMilli: Number(item.quantity_milli),
      totalMinor: Number(item.total_minor),
    })),
  };
}

export const ORDER_ERRORS = [
  "restaurant not found",
  "kitchen is paused",
  "online ordering",
  "name is required",
  "phone number is required",
  "cart is empty",
  "quantity must be",
  "not available right now",
  "variant is not valid",
  "delivery address is required",
  "delivery area is required",
  "do not deliver",
  "below the minimum",
  "too many lines",
];

/** error message → chhota code (page apni zuban mein dikhata hai). */
export function orderErrorCode(message: string | undefined): string {
  const text = (message ?? "").toLowerCase();
  if (text.includes("restaurant not found")) return "not_found";
  if (text.includes("paused")) return "paused";
  if (text.includes("turned off") || text.includes("online ordering")) return "closed";
  if (text.includes("name is required")) return "name";
  if (text.includes("phone")) return "phone";
  if (text.includes("cart is empty")) return "empty";
  if (text.includes("quantity")) return "quantity";
  if (text.includes("not available")) return "sold_out";
  if (text.includes("variant")) return "variant";
  if (text.includes("address")) return "address";
  if (text.includes("area")) return "area";
  if (text.includes("do not deliver")) return "area";
  if (text.includes("minimum")) return "minimum";
  if (text.includes("too many")) return "toolong";
  return "failed";
}
