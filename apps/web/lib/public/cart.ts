export type CartLine = {
  itemId: string;
  name: string;
  priceMinor: number;
  quantityMilli: number;
};

export const STEP_MILLI = 1000;
export const MAX_LINE_MILLI = 20_000;

export function addItem(lines: readonly CartLine[], item: { id: string; name: string; priceMinor: number }): CartLine[] {
  const existing = lines.find((line) => line.itemId === item.id);

  if (!existing) {
    return [...lines, { itemId: item.id, name: item.name, priceMinor: item.priceMinor, quantityMilli: STEP_MILLI }];
  }

  return lines.map((line) =>
    line.itemId === item.id
      ? { ...line, quantityMilli: Math.min(line.quantityMilli + STEP_MILLI, MAX_LINE_MILLI) }
      : line,
  );
}

export function removeItem(lines: readonly CartLine[], itemId: string): CartLine[] {
  return lines
    .map((line) => (line.itemId === itemId ? { ...line, quantityMilli: line.quantityMilli - STEP_MILLI } : line))
    .filter((line) => line.quantityMilli > 0);
}

export function lineTotalMinor(line: CartLine): number {
  return Math.round((line.priceMinor * line.quantityMilli) / 1000);
}

export function cartSubtotalMinor(lines: readonly CartLine[]): number {
  return lines.reduce((sum, line) => sum + lineTotalMinor(line), 0);
}

export function cartItemCount(lines: readonly CartLine[]): number {
  return lines.reduce((sum, line) => sum + line.quantityMilli, 0) / 1000;
}

export type OrderStage = "sent_to_kitchen" | "preparing" | "ready" | "completed";

const STAGE_ORDER: OrderStage[] = ["sent_to_kitchen", "preparing", "ready", "completed"];

export function stageOf(status: string): OrderStage {
  if (status === "open") return "sent_to_kitchen";
  const found = STAGE_ORDER.find((stage) => stage === status);
  return found ?? "sent_to_kitchen";
}

export function stageIndex(status: string): number {
  return STAGE_ORDER.indexOf(stageOf(status));
}

export function isFinished(status: string): boolean {
  return status === "completed" || status === "voided";
}

export function formatQuantity(quantityMilli: number): string {
  const whole = Math.trunc(quantityMilli / 1000);
  const fraction = Math.abs(quantityMilli % 1000);
  if (fraction === 0) return String(whole);
  return `${whole}.${String(fraction).padStart(3, "0").replace(/0+$/, "")}`;
}
