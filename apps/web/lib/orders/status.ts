export const ORDER_STATUSES = [
  "open",
  "sent_to_kitchen",
  "ready",
  "served",
  "completed",
  "voided",
] as const;

export type OrderStatus = (typeof ORDER_STATUSES)[number];

const TRANSITIONS: Record<OrderStatus, readonly OrderStatus[]> = {
  open: ["sent_to_kitchen", "voided"],
  sent_to_kitchen: ["ready", "voided"],
  ready: ["served", "voided"],
  served: ["completed", "voided"],
  completed: [],
  voided: [],
};

export const KITCHEN_STATUSES: readonly OrderStatus[] = ["sent_to_kitchen", "ready"];

export function canTransition(from: OrderStatus, to: OrderStatus): boolean {
  return TRANSITIONS[from].includes(to);
}

export function allowedTransitions(from: OrderStatus): readonly OrderStatus[] {
  return TRANSITIONS[from];
}

export function isTerminal(status: OrderStatus): boolean {
  return TRANSITIONS[status].length === 0;
}

export function nextKitchenAction(status: OrderStatus): { to: OrderStatus; label: string } | null {
  switch (status) {
    case "open":
      return { to: "sent_to_kitchen", label: "Send to kitchen" };
    case "sent_to_kitchen":
      return { to: "ready", label: "Mark ready" };
    case "ready":
      return { to: "served", label: "Mark served" };
    case "served":
      return { to: "completed", label: "Complete" };
    default:
      return null;
  }
}

export type StatusBadge = {
  label: string;
  tone: "default" | "secondary" | "destructive" | "outline";
};

const LABELS: Record<OrderStatus, StatusBadge> = {
  open: { label: "Open", tone: "outline" },
  sent_to_kitchen: { label: "In kitchen", tone: "secondary" },
  ready: { label: "Ready", tone: "default" },
  served: { label: "Served", tone: "outline" },
  completed: { label: "Completed", tone: "outline" },
  voided: { label: "Voided", tone: "destructive" },
};

export function statusBadge(status: OrderStatus): StatusBadge {
  return LABELS[status];
}

export function isOrderStatus(value: string): value is OrderStatus {
  return (ORDER_STATUSES as readonly string[]).includes(value);
}

export function elapsedMinutes(fromIso: string, now: Date = new Date()): number {
  const from = new Date(fromIso).getTime();
  if (Number.isNaN(from)) return 0;
  return Math.max(0, Math.floor((now.getTime() - from) / 60_000));
}

export function isLate(fromIso: string, thresholdMinutes: number, now: Date = new Date()): boolean {
  if (thresholdMinutes <= 0) return false;
  return elapsedMinutes(fromIso, now) >= thresholdMinutes;
}
