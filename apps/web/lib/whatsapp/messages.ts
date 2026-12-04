/**
 * Phase 37 — WhatsApp: order ka message aur link.
 *
 * Yahan sirf **text** banta hai — bhejna alag cheez hai (Cloud API ya wa.me link).
 * Isi liye ye pure functions hain: test karna aasan, koi network nahi.
 */

import { riderLink } from "@/lib/delivery/runs";

export type MessageLocale = "en" | "ur";

/**
 * Pakistan ke number ko WhatsApp ke qabil banayein: 03001234567 → 923001234567.
 * "+92 300 1234567", "0092..." wagaira bhi chalti hain.
 */
export function normalizePhone(raw: string): string | null {
  const digits = String(raw).replace(/[^\d+]/g, "");

  let value = digits.replace(/^\+/, "").replace(/^00/, "");
  if (value.startsWith("92")) {
    // pehle se theek
  } else if (value.startsWith("0")) {
    value = `92${value.slice(1)}`;
  } else if (value.length === 10 && value.startsWith("3")) {
    value = `92${value}`;
  }

  return /^92\d{9,10}$/.test(value) ? value : null;
}

/** wa.me link — koi API key nahi chahiye, phone ke WhatsApp se khulta hai. */
export function waLink(phone: string, text: string): string | null {
  const normalized = normalizePhone(phone);
  if (!normalized) return null;
  return `https://wa.me/${normalized}?text=${encodeURIComponent(text)}`;
}

export type OrderMessageInput = {
  orderNumber: number;
  status: "received" | "preparing" | "out_for_delivery" | "delivered" | "ready" | "cancelled";
  totalMinor: number;
  currencySymbol?: string;
  exponent?: number;
  baseUrl: string;
  trackToken?: string | null;
  restaurantName?: string;
  locale?: MessageLocale;
};

function money(minor: number, symbol: string, exponent: number): string {
  const unit = 10 ** exponent;
  const whole = Math.floor(Math.abs(minor) / unit).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const fraction = exponent > 0 ? `.${(Math.abs(minor) % unit).toString().padStart(exponent, "0")}` : "";
  return `${minor < 0 ? "-" : ""}${symbol} ${whole}${fraction}`;
}

const STATUS_TEXT: Record<OrderMessageInput["status"], { en: string; ur: string }> = {
  received: { en: "Order received", ur: "آرڈر موصول ہو گیا" },
  preparing: { en: "In the kitchen", ur: "کچن میں تیار ہو رہا ہے" },
  out_for_delivery: { en: "Out for delivery", ur: "راستے میں ہے" },
  delivered: { en: "Delivered — enjoy your meal", ur: "پہنچ گیا — نوش فرمائیں" },
  ready: { en: "Ready for pickup", ur: "لینے کے لیے تیار ہے" },
  cancelled: { en: "Order cancelled", ur: "آرڈر منسوخ ہو گیا" },
};

/** Order ka WhatsApp message (en ya ur). */
export function orderMessage(input: OrderMessageInput): string {
  const locale = input.locale ?? "en";
  const symbol = input.currencySymbol ?? "Rs";
  const exponent = input.exponent ?? 2;
  const name = input.restaurantName?.trim();

  const lines: string[] = [];
  if (name) lines.push(locale === "ur" ? `${name}` : name);
  lines.push(
    locale === "ur"
      ? `آرڈر #${input.orderNumber} — ${STATUS_TEXT[input.status].ur}`
      : `Order #${input.orderNumber} — ${STATUS_TEXT[input.status].en}`,
  );
  lines.push(
    locale === "ur"
      ? `کل: ${money(input.totalMinor, symbol, exponent)}`
      : `Total: ${money(input.totalMinor, symbol, exponent)}`,
  );

  if (input.trackToken) {
    lines.push("");
    lines.push(locale === "ur" ? "حالت دیکھیں:" : "Track:");
    lines.push(riderLink(input.baseUrl, input.trackToken));
  }

  return lines.join("\n");
}

/** Customer ke "status" jawab ke liye — koi order na mile to saaf baat. */
export function notFoundMessage(locale: MessageLocale = "en"): string {
  return locale === "ur"
    ? "اس نمبر پر کوئی فعال آرڈر نہیں ملا۔"
    : "No active order found for this number.";
}

/** Bot ka menu (customer "menu" ya "help" likhe to). */
export function helpMessage(baseUrl: string, locale: MessageLocale = "en"): string {
  const menu = `${baseUrl.replace(/\/$/, "")}/m`;
  return locale === "ur"
    ? `منو دیکھیں: ${menu}\nحالت کے لیے "status" لکھیں۔`
    : `Menu: ${menu}\nWrite "status" for your order.`;
}
