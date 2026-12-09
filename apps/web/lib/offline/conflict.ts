/**
 * Phase 56 — replay fail hone par faisla: retry, conflict ya fatal.
 *
 * Offline din ke baad jab net wapas aata hai, har op ka jawab alag hota hai:
 *   - network/5xx      → dobara try (user ko pareshan nahi karte)
 *   - 409              → **conflict**: server ke paas pehle se kuch aur hai;
 *                        user decide karega (mera rakho / server wala rakho)
 *   - 401/403          → login khatam — bhejna band, user ko batao
 *   - 400/422          → data ghalat — dobara bhejne se kuch nahi hoga
 */

export type FailureKind = "retry" | "conflict" | "fatal";

export type FailureClass = {
  kind: FailureKind;
  /** Chhota code (ui.json mein isi naam ki key hoti hai). */
  code: string;
  status: number;
  serverVersion: number | null;
};

type Body = Record<string, unknown> | null;

function bodyNumber(body: Body, key: string): number | null {
  if (!body) return null;
  const value = body[key];
  const numeric = typeof value === "number" ? value : Number(value);
  return Number.isFinite(numeric) ? Math.round(numeric) : null;
}

function bodyString(body: Body, key: string): string {
  if (!body) return "";
  const value = body[key];
  return typeof value === "string" ? value : "";
}

export function classifyFailure(status: number, body: unknown): FailureClass {
  const parsed = (body && typeof body === "object" ? (body as Body) : null) ?? null;

  if (status === 0 || status >= 500 || status === 408 || status === 429) {
    return { kind: "retry", code: status === 429 ? "rate_limited" : "network", status, serverVersion: null };
  }

  if (status === 409) {
    return {
      kind: "conflict",
      code: bodyString(parsed, "error") || "conflict",
      status,
      serverVersion: bodyNumber(parsed, "serverVersion") ?? bodyNumber(parsed, "server_version"),
    };
  }

  if (status === 401 || status === 403) {
    return { kind: "fatal", code: "session_expired", status, serverVersion: null };
  }

  if (status === 400 || status === 422) {
    return {
      kind: "fatal",
      code: bodyString(parsed, "error") || "validation_failed",
      status,
      serverVersion: null,
    };
  }

  return { kind: "retry", code: "unknown", status, serverVersion: null };
}

export type ConflictChoice = "keep_local" | "keep_server" | "requeue";

export const CONFLICT_CHOICES: readonly ConflictChoice[] = ["keep_local", "keep_server", "requeue"];

/**
 * Conflict kis op par kaun se choice maanti hai:
 *   - order.create  : mera order dobara banao (duplicate order prevention server par hai)
 *   - line.void     : server wala draft rakho (kyunke wo aage badh chuka hai)
 *   - payment.record: mera payment zaroor jana chahiye → requeue
 */
export function choicesFor(kind: string): readonly ConflictChoice[] {
  if (kind === "payment.record") return ["requeue", "keep_server"];
  if (kind === "line.void") return ["keep_server", "keep_local"];
  return CONFLICT_CHOICES;
}

/** Choice ka matlab — UI aur replay dono isi se chalte hain. */
export function choiceAction(choice: ConflictChoice): {
  overwrite: boolean;
  discard: boolean;
  retry: boolean;
} {
  return {
    overwrite: choice === "keep_local",
    discard: choice === "keep_server",
    retry: choice === "requeue" || choice === "keep_local",
  };
}
