import { rateLimit } from "@/lib/ratelimit";

/**
 * Phase 21 — bhaari kaam ke endpoints par limit.
 *
 * Export/import/campaign-dispatch jaisa kaam DB par bhaari parta hai; koi ek
 * banda ya koi loop ise sau dafa chalaye to poora system slow ho jata hai.
 * Ye helper ek hi jagah se jawab deta hai: "abhi mana hai" + kitni der baad.
 */

export type LimitOutcome =
  | { ok: true; remaining: number }
  | { ok: false; retryAfterSeconds: number };

export async function enforceLimit(
  key: string,
  limit: number,
  windowSeconds: number,
): Promise<LimitOutcome> {
  const result = await rateLimit(key, limit, windowSeconds);
  if (result.allowed) return { ok: true, remaining: result.remaining };
  return {
    ok: false,
    retryAfterSeconds: Math.max(1, Math.ceil((result.resetAt - Date.now()) / 1000)),
  };
}

export function limitHeaders(retryAfterSeconds: number): Record<string, string> {
  return { "retry-after": String(retryAfterSeconds) };
}
