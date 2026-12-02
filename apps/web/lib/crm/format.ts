import type { Translate } from "@/lib/i18n";

export type CustomerSegment = "new" | "repeat" | "lapsed" | "high_value";
export type CustomerTier = "bronze" | "silver" | "gold";

const SEGMENT_LABELS: Record<CustomerSegment, string> = {
  new: "Naya",
  repeat: "Repeat",
  lapsed: "Lapsed",
  high_value: "High value",
};

export function segmentLabel(segment: string, tr: Translate): string {
  return tr(SEGMENT_LABELS[segment as CustomerSegment] ?? segment);
}

export function segmentTone(segment: string): "default" | "secondary" | "outline" | "destructive" {
  if (segment === "high_value") return "default";
  if (segment === "repeat") return "secondary";
  if (segment === "lapsed") return "destructive";
  return "outline";
}

export function tierLabel(tier: string, tr: Translate): string {
  if (tier === "gold") return tr("Gold");
  if (tier === "silver") return tr("Silver");
  return tr("Bronze");
}

/** 03001234567 -> 0300 123 4567 */
export function formatPhone(phone: string): string {
  const digits = phone.replace(/[^0-9]/g, "");
  if (digits.length === 11) return `${digits.slice(0, 4)} ${digits.slice(4, 7)} ${digits.slice(7)}`;
  if (digits.length === 12 && digits.startsWith("92")) {
    return `0${digits.slice(2, 5)} ${digits.slice(5, 8)} ${digits.slice(8)}`;
  }
  if (digits.length > 4) return `${digits.slice(0, 4)} ${digits.slice(4)}`;
  return phone;
}

export function formatPoints(points: number): string {
  return `${new Intl.NumberFormat("en-PK").format(points)} pts`;
}

export function pointsToMoneyMinor(points: number, pointValueMinor: number): number {
  return Math.max(0, Math.round(points)) * Math.max(0, Math.round(pointValueMinor));
}

export function pointsForSpend(totalMinor: number, earnPointsPer100: number): number {
  if (totalMinor <= 0 || earnPointsPer100 <= 0) return 0;
  return Math.floor(totalMinor / 10_000) * earnPointsPer100;
}

export function relDays(days: number | null, tr: Translate): string {
  if (days === null) return tr("kabhi nahi");
  if (days <= 0) return tr("aaj");
  if (days === 1) return tr("kal");
  return tr("{days} din pehle", { days });
}

export function voucherStatusLabel(status: string, tr: Translate): string {
  if (status === "active") return tr("Chalu");
  if (status === "redeemed") return tr("Use ho gaya");
  return tr("Expire");
}

export type DailySummary = {
  date: string;
  orders: number;
  voidedOrders: number;
  voidedValueMinor: number;
  salesMinor: number;
  discountMinor: number;
  averageTicketMinor: number;
  paidMinor: number;
  byMethod: Record<string, number>;
  qrOrders: number;
  posOrders: number;
  topItems: Array<{ name: string; qtyMilli: number; amountMinor: number }>;
  newCustomers: number;
  pointsEarned: number;
  pointsRedeemed: number;
  lowStockItems: number;
};

function money(minor: number): string {
  return `Rs ${new Intl.NumberFormat("en-PK", { maximumFractionDigits: 0 }).format(Math.round(minor / 100))}`;
}

/** Owner ka WhatsApp/SMS summary — bilkul copy-paste ke liye. */
export function buildOwnerMessage(summary: DailySummary, branchName: string, tr: Translate): string {
  const lines: string[] = [];
  lines.push(`*${branchName} — ${summary.date}*`);
  lines.push(tr("Sales: {amount} ({orders} orders)", { amount: money(summary.salesMinor), orders: summary.orders }));
  lines.push(tr("Average ticket: {amount}", { amount: money(summary.averageTicketMinor) }));
  if (summary.discountMinor > 0) lines.push(tr("Discounts: {amount}", { amount: money(summary.discountMinor) }));
  if (summary.voidedOrders > 0) {
    lines.push(
      tr("Voids: {orders} ({amount}) — check karein", {
        orders: summary.voidedOrders,
        amount: money(summary.voidedValueMinor),
      }),
    );
  }

  const methods = Object.entries(summary.byMethod ?? {});
  if (methods.length > 0) {
    lines.push(`Cash/Card: ${methods.map(([method, amount]) => `${method} ${money(amount)}`).join(" · ")}`);
  }

  if (summary.topItems.length > 0) {
    lines.push(tr("Top items: {items}", { items: summary.topItems.slice(0, 3).map((item) => item.name).join(", ") }));
  }

  lines.push(tr("QR orders: {qr} · Counter: {pos}", { qr: summary.qrOrders, pos: summary.posOrders }));
  if (summary.newCustomers > 0) lines.push(tr("Naye customers: {count}", { count: summary.newCustomers }));
  if (summary.pointsEarned > 0 || summary.pointsRedeemed > 0) {
    lines.push(tr("Loyalty: +{earned} / -{redeemed} points", { earned: summary.pointsEarned, redeemed: summary.pointsRedeemed }));
  }
  if (summary.lowStockItems > 0) lines.push(tr("Kam stock items: {count}", { count: summary.lowStockItems }));

  return lines.join("\n");
}
