/**
 * Phase 46.2 — cookie consent (pack W0).
 *
 * Analytics/marketing scripts sirf consent ke baad load hote hain.
 * Necessary hamesha on rehta hai (login, cart, language).
 */

export const CONSENT_CATEGORIES = ["necessary", "analytics", "marketing"] as const;
export type ConsentCategory = (typeof CONSENT_CATEGORIES)[number];

export const CONSENT_COOKIE = "rs_consent";
export const CONSENT_VERSION = 1;
export const CONSENT_MAX_AGE_DAYS = 180;

export type ConsentState = {
  version: number;
  required: true;
  analytics: boolean;
  marketing: boolean;
  at: string;
};

export function defaultConsent(): ConsentState {
  return { version: CONSENT_VERSION, required: true, analytics: false, marketing: false, at: "" };
}

export function serializeConsent(state: ConsentState): string {
  const parts = [
    `v${CONSENT_VERSION}`,
    state.analytics ? "a1" : "a0",
    state.marketing ? "m1" : "m0",
    state.at || new Date().toISOString().slice(0, 10),
  ];

  return parts.join(".");
}

export function parseConsent(raw: string | null | undefined): ConsentState | null {
  if (!raw) return null;
  const bytes = raw.split(".");
  if (bytes.length !== 4) return null;

  const [version, analytics, marketing, at] = bytes;
  if (version !== `v${CONSENT_VERSION}`) return null;
  if (!/^[am][01]$/.test(analytics) || !/^[am][01]$/.test(marketing)) return null;

  return {
    version: CONSENT_VERSION,
    required: true,
    analytics: analytics.endsWith("1"),
    marketing: marketing.endsWith("1"),
    at,
  };
}

export function consentAllows(state: ConsentState | null, category: ConsentCategory): boolean {
  if (category === "necessary") return true;
  if (!state) return false;
  return category === "analytics" ? state.analytics : state.marketing;
}

export function acceptAll(): ConsentState {
  return {
    version: CONSENT_VERSION,
    required: true,
    analytics: true,
    marketing: true,
    at: new Date().toISOString().slice(0, 10),
  };
}

export function necessaryOnly(): ConsentState {
  return { ...defaultConsent(), at: new Date().toISOString().slice(0, 10) };
}

export function consentCookieAttributes(maxAgeDays = CONSENT_MAX_AGE_DAYS): string {
  return `Path=/; Max-Age=${maxAgeDays * 24 * 60 * 60}; SameSite=Lax`;
}

export function validPixelId(value: string | null | undefined): string | null {
  const id = (value ?? "").trim();
  if (!id) return null;
  if (!/^[A-Za-z0-9_-]{4,64}$/.test(id)) return null;
  return id;
}
