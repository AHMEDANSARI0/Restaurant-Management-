/**
 * Phase 57 — security events ka shabdkosh.
 *
 * Ye business audit (`audit_log`) se alag hai: wahan "kis ne kya becha" hota hai —
 * yahan "kaun andar aane ki koshish kar raha tha" hota hai. Dono ko mila dena
 * ghalat tha: audit ki table bhaari hai aur security wali cheezein uske shor mein
 * gum ho jati hain.
 *
 * Types yahan pure hain (DB check constraint ki naqal) — UI aur server dono ek hi
 * list use karte hain, is liye naya kind add karne par dono jagah dikhta hai.
 */

export const SECURITY_EVENT_KINDS = [
  "login_ok",
  "login_fail",
  "pin_ok",
  "pin_fail",
  "pin_lock",
  "idle_lock",
  "quick_switch",
  "mfa_enrolled",
  "mfa_ok",
  "mfa_fail",
  "rate_limited",
  "impersonate",
  "permission_denied",
  "rls_denied",
  "settings_changed",
] as const;

export type SecurityEventKind = (typeof SECURITY_EVENT_KINDS)[number];

export function isSecurityEventKind(value: string): value is SecurityEventKind {
  return (SECURITY_EVENT_KINDS as readonly string[]).includes(value);
}

/** Sirf ye kinds owner/manager ki nazar mein "buri" hain — inhe laal dikhate hain. */
const ALERT_KINDS = new Set<SecurityEventKind>([
  "login_fail",
  "pin_fail",
  "pin_lock",
  "mfa_fail",
  "rate_limited",
  "permission_denied",
  "rls_denied",
]);

export function isAlertKind(kind: SecurityEventKind): boolean {
  return ALERT_KINDS.has(kind);
}

/** Screen par label — i18n key ka naam (English text messages/ui.json se aata hai). */
export function eventLabelKey(kind: SecurityEventKind): string {
  return `security_event_${kind}`;
}

export type SecurityEventRow = {
  id: string;
  kind: SecurityEventKind;
  profileId: string | null;
  profileName: string | null;
  detail: Record<string, unknown>;
  createdAt: string;
};

/** Aakhri 24 ghante ka chhota khulasa — settings screen ke upar. */
export function summarizeEvents(rows: SecurityEventRow[], now = Date.now()): {
  total: number;
  alerts: number;
  failures: number;
  lastAt: string | null;
} {
  const dayAgo = now - 24 * 60 * 60 * 1000;
  const recent = rows.filter((row) => {
    const at = new Date(row.createdAt).getTime();
    return Number.isFinite(at) && at >= dayAgo;
  });

  return {
    total: recent.length,
    alerts: recent.filter((row) => isAlertKind(row.kind)).length,
    failures: recent.filter((row) => row.kind.endsWith("_fail")).length,
    lastAt: recent.length > 0 ? recent[0].createdAt : null,
  };
}
