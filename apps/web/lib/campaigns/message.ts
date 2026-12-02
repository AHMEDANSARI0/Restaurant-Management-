/**
 * Phase 15 — campaign message rendering.
 *
 * Owner apna message likhta hai `{name}` / `{phone}` / `{restaurant}` placeholders
 * ke saath. Har recipient ke liye alag rendered body banti hai (aur wahi body
 * outbox + campaign_recipients mein save hoti hai — audit ke liye).
 */

export type CampaignLocale = "en" | "ur";

export type CampaignVars = {
  name?: string | null;
  phone?: string | null;
  restaurant?: string | null;
};

const PLACEHOLDER = /\{([a-z_]+)\}/gi;

const FALLBACK_NAMES: Record<CampaignLocale, string> = {
  en: "Customer",
  ur: "گاہک",
};

/** Message ke placeholders (UI hint ke liye). */
export function campaignPlaceholders(template: string): string[] {
  const found = new Set<string>();
  for (const match of template.matchAll(PLACEHOLDER)) {
    found.add(match[1].toLowerCase());
  }
  return Array.from(found);
}

export function hasUnknownPlaceholders(template: string): boolean {
  return campaignPlaceholders(template).some(
    (key) => !["name", "phone", "restaurant"].includes(key),
  );
}

/**
 * `{name}` ko customer ke naam se badalta hai. Missing value par friendly
 * fallback (khali chhodne se message adhoora lagta hai).
 */
export function renderCampaignMessage(
  template: string,
  vars: CampaignVars,
  locale: CampaignLocale = "en",
): string {
  const name = (vars.name ?? "").trim() || (FALLBACK_NAMES[locale] ?? FALLBACK_NAMES.en);
  const phone = (vars.phone ?? "").trim();
  const restaurant = (vars.restaurant ?? "").trim();

  return template
    .replace(/\{name\}/gi, name)
    .replace(/\{phone\}/gi, phone)
    .replace(/\{restaurant\}/gi, restaurant)
    .replace(PLACEHOLDER, "")
    .replace(/[ \t]{2,}/g, " ")
    .trim();
}

/** Campaign ka dedupe key — ek campaign + ek number par ek hi message. */
export function campaignDedupeKey(campaignId: string, phone: string): string {
  return `campaign:${campaignId}:${phone}`;
}

/** Sample message: preview card mein dikhata hai ke customer ko kaisa lagega. */
export function previewCampaignMessage(
  template: string,
  locale: CampaignLocale = "en",
  sampleName = "Ali",
): string {
  return renderCampaignMessage(template, { name: sampleName, phone: "03001234567" }, locale);
}

export type CampaignStatus = "draft" | "queued" | "sending" | "sent" | "cancelled";

export const CAMPAIGN_STATUS_ORDER: CampaignStatus[] = [
  "draft",
  "queued",
  "sending",
  "sent",
  "cancelled",
];

export function isCampaignStatus(value: string): value is CampaignStatus {
  return (CAMPAIGN_STATUS_ORDER as string[]).includes(value);
}

/** Kaunse status se kaunse status par ja sakte hain (UI buttons ke liye). */
export function canQueueCampaign(status: string): boolean {
  return status === "draft" || status === "queued";
}

export function canCancelCampaign(status: string): boolean {
  return status === "draft" || status === "queued" || status === "sending";
}
