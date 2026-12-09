/**
 * Phase 53 (M4) — KDS ka stage machine (spec §6.3).
 *
 *   received → accepted → preparing → ready → served / out_for_delivery → completed
 *   (kisi bhi waqt) → cancelled
 *
 * Ghalat transition server par mana hai, aur har transition pehle se mojood
 * append-only `order_status_events` mein likhi jati hai.
 */

export const KDS_STAGES = [
  "received",
  "accepted",
  "preparing",
  "ready",
  "served",
  "out_for_delivery",
  "completed",
  "cancelled",
] as const;

export type KdsStage = (typeof KDS_STAGES)[number];

export type KdsOrderType = "dine_in" | "takeaway" | "delivery" | "pickup";

export const TERMINAL_STAGES: readonly KdsStage[] = ["completed", "cancelled"];

export function isKdsStage(value: unknown): value is KdsStage {
  return typeof value === "string" && (KDS_STAGES as readonly string[]).includes(value);
}

export function isTerminal(stage: KdsStage): boolean {
  return TERMINAL_STAGES.includes(stage);
}

/** Delivery ready hone par "served" nahi, "out for delivery" hota hai. */
function afterReady(orderType: KdsOrderType): KdsStage {
  return orderType === "delivery" ? "out_for_delivery" : "served";
}

export function nextStages(stage: KdsStage, orderType: KdsOrderType): KdsStage[] {
  switch (stage) {
    case "received":
      return ["accepted", "cancelled"];
    case "accepted":
      return ["preparing", "cancelled"];
    case "preparing":
      return ["ready", "cancelled"];
    case "ready":
      return [afterReady(orderType), "cancelled"];
    case "served":
      return ["completed"];
    case "out_for_delivery":
      return ["completed"];
    case "completed":
      return [];
    case "cancelled":
      return [];
    default:
      return [];
  }
}

export function canMove(from: KdsStage, to: KdsStage, orderType: KdsOrderType): boolean {
  return nextStages(from, orderType).includes(to);
}

/** Ek dafa ka "bump" — KDS par sab se aam click. */
export function bumpTarget(stage: KdsStage, orderType: KdsOrderType): KdsStage | null {
  const options = nextStages(stage, orderType);
  return options.length > 0 ? (options[0] ?? null) : null;
}

/** Recall: ek qadam peeche (sirf jab tak order band na ho). */
export function recallTarget(stage: KdsStage, orderType: KdsOrderType): KdsStage | null {
  if (isTerminal(stage)) return null;
  if (stage === "served" || stage === "out_for_delivery") return "ready";
  if (stage === "ready") return "preparing";
  if (stage === "preparing") return "accepted";
  if (stage === "accepted") return "received";
  return null;
}

/**
 * orders.status (jo pehle se poore system mein hai) se mapping — do sach ki jagah nahi banai.
 * `cancelled` → `voided`, kyunki wahi cheez pehle se maujood hai.
 */
export function orderStatusForStage(stage: KdsStage):
  | "open"
  | "sent_to_kitchen"
  | "ready"
  | "served"
  | "completed"
  | "voided" {
  switch (stage) {
    case "received":
      return "open";
    case "accepted":
    case "preparing":
      return "sent_to_kitchen";
    case "ready":
      return "ready";
    case "served":
    case "out_for_delivery":
      return "served";
    case "completed":
      return "completed";
    case "cancelled":
      return "voided";
  }
}

/** order ke status se KDS stage (jab ticket pehli dafa banta hai). */
export function stageForOrderStatus(status: string, orderType: KdsOrderType): KdsStage {
  switch (status) {
    case "open":
      return "received";
    case "sent_to_kitchen":
      return "preparing";
    case "ready":
      return "ready";
    case "served":
      return orderType === "delivery" ? "out_for_delivery" : "served";
    case "completed":
      return "completed";
    case "voided":
      return "cancelled";
    default:
      return "received";
  }
}
