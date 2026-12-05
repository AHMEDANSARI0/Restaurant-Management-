/**
 * Phase 45.1 — "customer ne pay kar diya" ka claim.
 *
 * Sab kuch pure rehta hai (koi DB call nahi) taake test asaan rahe:
 *   - claim status aur us ke labels
 *   - kis role ke haath mein confirm ka ikhtiyar hai (threshold)
 *   - reference (TID) aur reject ki wajah ki jaanch
 */

export const CLAIM_STATUSES = ["pending", "confirmed", "rejected", "cancelled", "expired"] as const;
export type ClaimStatus = (typeof CLAIM_STATUSES)[number];

export const CLAIM_METHODS = ["wallet_transfer", "card", "cod"] as const;
export type ClaimMethod = (typeof CLAIM_METHODS)[number];

export type ClaimRow = {
  id: string;
  orderId: string;
  orderNumber: number;
  tableLabel: string | null;
  tableId: string | null;
  amountMinor: number;
  currency: string;
  currencyExponent: number;
  methodCode: string;
  reference: string;
  note: string | null;
  status: ClaimStatus;
  claimedFrom: "guest" | "staff";
  claimedAt: string;
  waitingMinutes: number;
  decidedAt: string | null;
  decisionReason: string | null;
  paymentId: string | null;
  reconciledAt: string | null;
  branchId: string;
  /** 48.4 — order kis raaste se aaya ("website" ho to badge lagta hai). */
  source: string | null;
  orderType: string | null;
  customerPhone: string | null;
  thresholdMinor: number;
};

export type PublicBill = {
  orderNumber: number;
  tableLabel: string | null;
  currency: string;
  currencyExponent: number;
  totalMinor: number;
  paidMinor: number;
  dueMinor: number;
  claimAllowed: boolean;
  methods: { code: string; name: string }[];
  claim: {
    id: string;
    status: ClaimStatus;
    amountMinor: number;
    methodCode: string;
    reference: string;
    claimedAt: string;
    decidedAt: string | null;
    decisionReason: string | null;
  } | null;
};

/** Jise raqam se confirm karne ka haq hai (waiter ke liye threshold). */
export const CONFIRM_ROLES = ["owner", "manager", "cashier", "waiter"] as const;
export const RECONCILE_ROLES = ["owner", "manager", "cashier"] as const;

export function isClaimStatus(value: string): value is ClaimStatus {
  return (CLAIM_STATUSES as readonly string[]).includes(value);
}

export function statusLabelKey(status: ClaimStatus | string): string {
  if (status === "pending") return "Pending — waiter ka intezaar";
  if (status === "confirmed") return "Confirmed";
  if (status === "rejected") return "Rejected";
  if (status === "cancelled") return "Cancelled";
  if (status === "expired") return "Expired — bill badal gaya";
  return "Unknown";
}

export function statusTone(status: ClaimStatus | string): "warning" | "success" | "destructive" | "muted" {
  if (status === "pending") return "warning";
  if (status === "confirmed") return "success";
  if (status === "rejected") return "destructive";
  return "muted";
}

export function methodLabelKey(code: string): string {
  if (code === "wallet_transfer") return "Wallet / bank transfer";
  if (code === "card") return "Card terminal";
  if (code === "cod") return "Cash on delivery";
  if (code === "cash") return "Cash";
  return "Other";
}

/**
 * Threshold ka faisla: waiter chhoti raqam khud confirm kar sakta hai, bari raqam
 * cashier/manager. (Owner ke liye koi hadd nahi.)
 */
export function canRoleConfirm(role: string, amountMinor: number, thresholdMinor: number): boolean {
  if (!(CONFIRM_ROLES as readonly string[]).includes(role)) return false;
  if (role !== "waiter") return true;
  return amountMinor <= thresholdMinor;
}

export function canConfirmClaim(role: string, claim: ClaimRow): boolean {
  if (claim.status !== "pending") return false;
  return canRoleConfirm(role, claim.amountMinor, claim.thresholdMinor);
}

export function needsManager(role: string, claim: ClaimRow): boolean {
  return claim.status === "pending" && (CONFIRM_ROLES as readonly string[]).includes(role) && !canConfirmClaim(role, claim);
}

export function canReconcile(role: string): boolean {
  return (RECONCILE_ROLES as readonly string[]).includes(role);
}

/** TID: 4 se 64 harf. Cash claim nahi banta — cash counter par jama hoti hai. */
export function validateReference(reference: string): "too_short" | "too_long" | null {
  const trimmed = reference.trim();
  if (trimmed.length < 4) return "too_short";
  if (trimmed.length > 64) return "too_long";
  return null;
}

export function cleanReference(reference: string): string {
  return reference.trim().replace(/\s+/g, " ");
}

export function validateClaimInput(input: { methodCode: string; reference: string }): string | null {
  if (!(CLAIM_METHODS as readonly string[]).includes(input.methodCode)) return "method";
  const problem = validateReference(input.reference);
  if (problem) return problem;
  return null;
}

export function validateRejectReason(reason: string): "too_short" | null {
  return reason.trim().length < 3 ? "too_short" : null;
}

export type ClaimTotals = {
  pending: number;
  pendingMinor: number;
  confirmed: number;
  confirmedMinor: number;
  rejected: number;
  unreconciled: number;
  oldestWaitingMinutes: number;
};

export function claimTotals(rows: readonly ClaimRow[]): ClaimTotals {
  let pending = 0;
  let pendingMinor = 0;
  let confirmed = 0;
  let confirmedMinor = 0;
  let rejected = 0;
  let unreconciled = 0;
  let oldest = 0;

  for (const row of rows) {
    if (row.status === "pending") {
      pending += 1;
      pendingMinor += row.amountMinor;
      oldest = Math.max(oldest, row.waitingMinutes);
    } else if (row.status === "confirmed") {
      confirmed += 1;
      confirmedMinor += row.amountMinor;
      if (!row.reconciledAt) unreconciled += 1;
    } else if (row.status === "rejected") {
      rejected += 1;
    }
  }

  return {
    pending,
    pendingMinor,
    confirmed,
    confirmedMinor,
    rejected,
    unreconciled,
    oldestWaitingMinutes: oldest,
  };
}

export function waitingLabel(minutes: number): string {
  if (!Number.isFinite(minutes) || minutes <= 0) return "abhi";
  if (minutes < 60) return `${Math.round(minutes)} min`;
  const hours = Math.floor(minutes / 60);
  return `${hours} ghante`;
}

/** Waiter board par table tile ka badge: kis table par kitni dawain pending hain. */
export function pendingByTable(rows: readonly ClaimRow[]): Record<string, number> {
  const map: Record<string, number> = {};
  for (const row of rows) {
    if (row.status !== "pending" || !row.tableId) continue;
    map[row.tableId] = (map[row.tableId] ?? 0) + 1;
  }
  return map;
}

function num(value: unknown, fallback = 0): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

export function parseClaim(raw: Record<string, unknown>): ClaimRow {
  const status = String(raw.status ?? "pending");
  return {
    id: String(raw.id ?? ""),
    orderId: String(raw.order_id ?? ""),
    orderNumber: num(raw.order_number),
    tableLabel: raw.table_label ? String(raw.table_label) : null,
    tableId: raw.table_id ? String(raw.table_id) : null,
    amountMinor: num(raw.amount_minor),
    currency: String(raw.currency ?? "PKR"),
    currencyExponent: num(raw.currency_exponent, 2),
    methodCode: String(raw.method_code ?? "wallet_transfer"),
    reference: String(raw.reference ?? ""),
    note: raw.note ? String(raw.note) : null,
    status: isClaimStatus(status) ? status : "pending",
    claimedFrom: raw.claimed_from === "staff" ? "staff" : "guest",
    claimedAt: String(raw.claimed_at ?? ""),
    waitingMinutes: num(raw.waiting_minutes),
    decidedAt: raw.decided_at ? String(raw.decided_at) : null,
    decisionReason: raw.decision_reason ? String(raw.decision_reason) : null,
    paymentId: raw.payment_id ? String(raw.payment_id) : null,
    reconciledAt: raw.reconciled_at ? String(raw.reconciled_at) : null,
    branchId: String(raw.branch_id ?? ""),
    source: raw.source ? String(raw.source) : null,
    orderType: raw.order_type ? String(raw.order_type) : null,
    customerPhone: raw.customer_phone ? String(raw.customer_phone) : null,
    thresholdMinor: num(raw.threshold_minor, 1_000_000),
  };
}

export function parseClaims(raw: unknown): ClaimRow[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((row) => parseClaim(row as Record<string, unknown>));
}

export function parsePublicBill(raw: Record<string, unknown> | null): PublicBill | null {
  if (!raw) return null;
  const claimRaw = raw.claim as Record<string, unknown> | null | undefined;
  const claimStatus = claimRaw ? String(claimRaw.status ?? "pending") : null;

  return {
    orderNumber: num(raw.order_number),
    tableLabel: raw.table_label ? String(raw.table_label) : null,
    currency: String(raw.currency ?? "PKR"),
    currencyExponent: num(raw.currency_exponent, 2),
    totalMinor: num(raw.total_minor),
    paidMinor: num(raw.paid_minor),
    dueMinor: num(raw.due_minor),
    claimAllowed: Boolean(raw.claim_allowed),
    methods: Array.isArray(raw.methods)
      ? (raw.methods as Record<string, unknown>[]).map((row) => ({
          code: String(row.code ?? ""),
          name: String(row.name ?? ""),
        }))
      : [],
    claim: claimRaw
      ? {
          id: String(claimRaw.id ?? ""),
          status: claimStatus && isClaimStatus(claimStatus) ? claimStatus : "pending",
          amountMinor: num(claimRaw.amount_minor),
          methodCode: String(claimRaw.method_code ?? ""),
          reference: String(claimRaw.reference ?? ""),
          claimedAt: String(claimRaw.claimed_at ?? ""),
          decidedAt: claimRaw.decided_at ? String(claimRaw.decided_at) : null,
          decisionReason: claimRaw.decision_reason ? String(claimRaw.decision_reason) : null,
        }
      : null,
  };
}

/** Server error text ko aasan wajah mein badalta hai (UI ke liye). */
export function mapClaimError(message: string): string {
  const text = message.toLowerCase();
  if (text.includes("already fully paid") || text.includes("poora ada")) return "already_paid";
  if (text.includes("pending")) return "claim_pending";
  if (text.includes("reference")) return "reference_used";
  if (text.includes("needs_manager")) return "needs_manager";
  if (text.includes("cash")) return "cash_not_claimable";
  if (text.includes("not found")) return "not_found";
  if (text.includes("band") || text.includes("closed") || text.includes("period")) return "period_locked";
  if (text.includes("status")) return "not_pending";
  return "failed";
}
