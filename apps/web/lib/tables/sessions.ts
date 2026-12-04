export const DEFAULT_IDLE_MINUTES = 90;
export const QR_SECURITY_LEVELS = [1, 2, 3, 4] as const;
export type QrSecurityLevel = (typeof QR_SECURITY_LEVELS)[number];

export const SERVICE_KINDS = ["water", "cutlery", "clean", "complaint", "bill", "other"] as const;
export type ServiceKind = (typeof SERVICE_KINDS)[number];

export type SessionLike = { status: string; expiresAt: string };

export function normalizeSecurityLevel(value: unknown): QrSecurityLevel {
  const level = Number(value);
  return (QR_SECURITY_LEVELS as readonly number[]).includes(level) ? (level as QrSecurityLevel) : 1;
}

export function idleExpiresAt(now: Date, idleMinutes: number): Date {
  const minutes = Number.isFinite(idleMinutes) && idleMinutes > 0 ? Math.trunc(idleMinutes) : DEFAULT_IDLE_MINUTES;
  return new Date(now.getTime() + minutes * 60_000);
}

export function isSessionUsable(session: SessionLike, now: Date = new Date()): boolean {
  if (session.status !== "open") return false;
  const expires = new Date(session.expiresAt).getTime();
  if (Number.isNaN(expires)) return false;
  return expires > now.getTime();
}

export function guestLabel(index: number): string {
  return `Guest ${Math.max(1, Math.trunc(index))}`;
}

export function nextGuestNumber(labels: string[]): number {
  const used = labels
    .map((label) => Number(/^Guest\s+(\d+)$/i.exec(label.trim())?.[1] ?? 0))
    .filter((value) => value > 0);
  if (used.length > 0) return Math.max(...used) + 1;
  return labels.length + 1;
}

export type RiskInput = {
  level: QrSecurityLevel | number;
  newDevice: boolean;
  amountMinor: number;
  thresholdMinor: number;
  blockedPhone: boolean;
  distant: boolean;
  ordersThisSession: number;
  orderLimit: number;
  waiterConfirmSetting: boolean;
};

export type RiskSignal = "new_device" | "large_amount" | "blocked_phone" | "distant" | "order_limit";

export type RiskResult = {
  signals: RiskSignal[];
  needsCode: boolean;
  requiresOpenSession: boolean;
  needsConfirmation: boolean;
  blocks: boolean;
};

/**
 * Level 3 aur 4 nishan (location, naya device) sirf risk batate hain — kabhi hard block nahi.
 * Rok sirf session ki order limit par lagti hai.
 */
export function evaluateRisk(input: RiskInput): RiskResult {
  const level = normalizeSecurityLevel(input.level);
  const signals: RiskSignal[] = [];

  if (input.newDevice) signals.push("new_device");
  if (input.thresholdMinor > 0 && input.amountMinor >= input.thresholdMinor) signals.push("large_amount");
  if (input.blockedPhone) signals.push("blocked_phone");
  if (input.distant && level >= 3) signals.push("distant");

  const overLimit = input.orderLimit > 0 && input.ordersThisSession >= input.orderLimit;
  if (overLimit) signals.push("order_limit");

  const riskLevel = level >= 4;
  const needsConfirmation =
    input.waiterConfirmSetting && riskLevel && signals.some((signal) => signal !== "order_limit");

  return {
    signals,
    needsCode: level === 2 || level === 3,
    requiresOpenSession: true,
    needsConfirmation,
    blocks: overLimit,
  };
}

export function blockedByRisk(input: RiskInput): boolean {
  return evaluateRisk(input).blocks;
}

export function shouldRequireConfirmation(input: RiskInput): boolean {
  return evaluateRisk(input).needsConfirmation;
}

const RISK_TEXT: Record<RiskSignal, string> = {
  new_device: "New device",
  large_amount: "Large amount",
  blocked_phone: "Known problem number",
  distant: "Far from restaurant",
  order_limit: "Order limit",
};

export function riskSummary(signals: RiskSignal[]): string {
  return signals.map((signal) => RISK_TEXT[signal]).join(", ");
}

export function serviceKindLabelKey(kind: ServiceKind): string {
  switch (kind) {
    case "water":
      return "Water";
    case "cutlery":
      return "Cutlery";
    case "clean":
      return "Clean the table";
    case "complaint":
      return "Complaint";
    case "bill":
      return "Bill";
    default:
      return "Something else";
  }
}

export type SessionOrder = { status: string; totalMinor: number };

export function sessionTotals(orders: SessionOrder[]): {
  orders: number;
  openOrders: number;
  totalMinor: number;
} {
  const live = orders.filter((order) => order.status !== "voided");
  const openOrders = live.filter((order) => order.status !== "completed").length;

  return {
    orders: live.length,
    openOrders,
    totalMinor: live.reduce((sum, order) => sum + order.totalMinor, 0),
  };
}
