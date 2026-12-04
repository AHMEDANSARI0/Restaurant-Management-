/**
 * Phase 12 — message templates.
 *
 * Har event ka English aur Urdu text yahan hai. Placeholders `{name}` style
 * mein hain (i18n ke `translate()` jaisa hi). Missing value par placeholder
 * hata diya jata hai — customer ko `{order_number}` jaisa kuch nahi jata.
 */

export type NotificationEvent =
  | "order_created"
  | "order_ready"
  | "low_stock"
  | "daily_summary"
  | "refund_created"
  | "shift_closed"
  | "test"
  | "campaign"
  | "order_otp";

export type NotificationLocale = "en" | "ur";

export type TemplateVars = Record<string, string | number | null | undefined>;

type TemplateSet = Record<NotificationEvent, { en: string; ur: string }>;

export const TEMPLATES: TemplateSet = {
  order_created: {
    en: "New order #{order_number} · {branch}\n{order_type} · {items}\nTotal: {total}",
    ur: "نیا آرڈر #{order_number} · {branch}\n{order_type} · {items}\nکل: {total}",
  },
  order_ready: {
    en: "Order #{order_number} is ready — {branch}",
    ur: "آرڈر #{order_number} تیار ہے — {branch}",
  },
  low_stock: {
    en: "Low stock at {branch}:\n{items}",
    ur: "{branch} پر کم اسٹاک:\n{items}",
  },
  daily_summary: {
    en: "{summary}",
    ur: "{summary}",
  },
  refund_created: {
    en: "Refund {amount} on order #{order_number} — {reason}",
    ur: "آرڈر #{order_number} پر {amount} واپس — وجہ: {reason}",
  },
  shift_closed: {
    en: "Shift closed · {shift}\nCash variance: {variance}",
    ur: "شفٹ بند · {shift}\nنقد فرق: {variance}",
  },
  test: {
    en: "Test message from Restaurant SaaS — notifications are working.",
    ur: "ریستوران ساٹ سے ٹیسٹ پیغام — اطلاعات کام کر رہی ہیں۔",
  },
  // Campaign ka poora text owner khud likhta hai (lib/campaigns/message.ts render karta hai)
  campaign: {
    en: "{message}",
    ur: "{message}",
  },
  order_otp: {
    en: "{restaurant}: your order code is {code}. It expires in 10 minutes.",
    ur: "{restaurant}: آپ کے آرڈر کا کوڈ {code} ہے۔ یہ 10 منٹ میں ختم ہو جائے گا۔",
  },
};

export function renderTemplate(
  event: NotificationEvent,
  locale: NotificationLocale,
  vars: TemplateVars = {},
): string {
  const template = TEMPLATES[event]?.[locale] ?? TEMPLATES[event]?.en ?? "";
  if (!template) return "";

  return template
    .replace(/\{(\w+)\}/g, (match, name: string) => {
      const value = vars[name];
      if (value === null || value === undefined) return match === "" ? "" : "";
      const text = String(value).trim();
      return text.length > 0 ? text : "";
    })
    .replace(/[ \t]+$/gm, "")
    .trim();
}

/** Placeholder naam jo template mein hain — tests aur docs ke liye. */
export function templatePlaceholders(event: NotificationEvent): string[] {
  const text = TEMPLATES[event]?.en ?? "";
  return Array.from(new Set(Array.from(text.matchAll(/\{(\w+)\}/g), (match) => match[1])));
}

/** Dedupe key — ek hi cheez par do alert na jaye. */
export function dedupeKey(event: NotificationEvent, parts: Array<string | number>): string {
  return [event, ...parts.map((part) => String(part))].join(":");
}
