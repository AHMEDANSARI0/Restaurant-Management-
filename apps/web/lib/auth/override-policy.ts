/**
 * Phase 58 — manager override (pure policy).
 *
 * Masla: cashier ke paas discount/refund ka haq hai, magar har refund manager se
 * karwana bhi galat (raat 12 baje manager ghar par). Is liye **limit**:
 *   - Rs 500 se kam refund     -> cashier khud (agar permission hai)
 *   - Rs 500 ya zyada          -> manager ka PIN (override token)
 *   - void/discount ki apni limit
 *
 * Manager PIN dene par ek **one-time token** banta hai (10 minute, ek dafa,
 * usi action+order ke liye) — DB `manager_overrides` mein sirf uska hash rehta hai.
 * Is se "manager ne ek dafa PIN diya" ka record bhi ban jata hai.
 */

export type OverrideAction = "refund" | "void" | "discount" | "price_change" | "drawer";

export type OverrideLimits = {
  refundMinor: number;
  discountMinor: number;
  /** void hamesha limit-based (paisa). */
  voidMinor: number;
  /** drawer kholein/band karein — limit nahi, srif role. */
  priceChangeMinor: number;
};

export const DEFAULT_LIMITS: OverrideLimits = {
  refundMinor: 50_000, // Rs 500
  discountMinor: 50_000,
  voidMinor: 100_000, // Rs 1000
  priceChangeMinor: 0, // price change hamesha manager
};

/** Roles jo khud limit ke andar kaam kar sakte hain (permission ke saath). */
const STAFF_ROLES = new Set(["cashier", "waiter", "manager", "owner"]);
const MANAGER_ROLES = new Set(["manager", "owner", "platform_admin"]);

export type OverrideDecision =
  | { needsApproval: false; reason: "within_limit" | "manager_role" }
  | { needsApproval: true; reason: "over_limit" | "role_not_allowed" | "price_change" };

/**
 * Faisla: is action ke liye manager ka PIN chahiye ya nahi?
 * Order matters: manager role hamesha aage — unka apna PIN hi approval hai.
 */
export function overrideDecision(input: {
  action: OverrideAction;
  role: string | null | undefined;
  amountMinor?: number | null;
  limits?: Partial<OverrideLimits>;
}): OverrideDecision {
  const limits = { ...DEFAULT_LIMITS, ...(input.limits ?? {}) };
  const role = input.role ?? "";
  const amount = Math.max(0, Math.trunc(input.amountMinor ?? 0));

  if (MANAGER_ROLES.has(role)) return { needsApproval: false, reason: "manager_role" };

  if (!STAFF_ROLES.has(role)) {
    return { needsApproval: true, reason: "role_not_allowed" };
  }

  switch (input.action) {
    case "price_change":
      return { needsApproval: true, reason: "price_change" };
    case "refund":
      return amount >= limits.refundMinor
        ? { needsApproval: true, reason: "over_limit" }
        : { needsApproval: false, reason: "within_limit" };
    case "discount":
      return amount >= limits.discountMinor
        ? { needsApproval: true, reason: "over_limit" }
        : { needsApproval: false, reason: "within_limit" };
    case "void":
      return amount >= limits.voidMinor
        ? { needsApproval: true, reason: "over_limit" }
        : { needsApproval: false, reason: "within_limit" };
    case "drawer":
      return { needsApproval: false, reason: "within_limit" };
    default:
      return { needsApproval: true, reason: "role_not_allowed" };
  }
}

/**
 * Token validation ka faisla (DB row milne ke baad): action/order/time/used match.
 * (Asli atomic consume DB function `consume_manager_override` karta hai; ye uske
 * saath UI ka pre-check hai taake error saaf mile.)
 */
export function canUseOverrideToken(
  row: {
    action: string;
    orderId: string | null;
    usedAt: string | null;
    expiresAt: string;
  },
  request: { action: string; orderId?: string | null; now?: number },
): { ok: true } | { ok: false; reason: "used" | "expired" | "wrong_action" | "wrong_order" } {
  const now = request.now ?? Date.now();

  if (row.usedAt) return { ok: false, reason: "used" };
  if (new Date(row.expiresAt).getTime() < now) return { ok: false, reason: "expired" };
  if (row.action !== request.action) return { ok: false, reason: "wrong_action" };
  if (request.orderId && row.orderId && row.orderId !== request.orderId) {
    return { ok: false, reason: "wrong_order" };
  }

  return { ok: true };
}

/** Kaun approve kar sakta hai — manager/owner hi. */
export function canApprove(role: string | null | undefined): boolean {
  return MANAGER_ROLES.has(role ?? "");
}

/** Screen par "manager PIN chahiye" wali line ka faisla. */
export function approvalCopy(decision: OverrideDecision): string | null {
  if (!decision.needsApproval) return null;
  switch (decision.reason) {
    case "over_limit":
      return "manager_pin_over_limit";
    case "price_change":
      return "manager_pin_price_change";
    case "role_not_allowed":
      return "manager_pin_role";
    default:
      return "manager_pin_required";
  }
}

/** Token ki zindagi (ms) — DB default 10 minute. */
export const OVERRIDE_TOKEN_TTL_MS = 10 * 60_000;

export function overrideExpiry(now = Date.now()): string {
  return new Date(now + OVERRIDE_TOKEN_TTL_MS).toISOString();
}
