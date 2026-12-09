import { formatMoney, type Currency } from "@restaurant/money";

export type PrintModifier = { name: string; priceDeltaMinor: number; quantity: number };

export type PrintLine = {
  name: string;
  /** Phase 60 — sale ke waqt ka Urdu naam (snapshot). Urdu receipt/KOT isi se chapte hain. */
  nameUr?: string | null;
  quantityMilli: number;
  unitPriceMinor: number;
  totalMinor: number;
  taxMinor: number;
  notes: string | null;
  modifiers: PrintModifier[];
};

export type PrintPayment = {
  methodName: string;
  amountMinor: number;
  tenderedMinor: number | null;
  changeMinor: number;
};

export type PrintOrder = {
  orderNumber: number;
  businessDate: string;
  orderType: string;
  status: string;
  tableLabel: string | null;
  customerName: string | null;
  customerPhone: string | null;
  notes: string | null;
  createdAt: string;
  currency: Currency;
  currencyExponent: number;
  taxMode: "inclusive" | "exclusive";
  subtotalMinor: number;
  discountMinor: number;
  serviceChargeMinor: number;
  taxMinor: number;
  tipMinor: number;
  roundingMinor: number;
  totalMinor: number;
  taxBreakdown: { name: string; rateBps: number; taxMinor: number }[];
  lines: PrintLine[];
  payments?: PrintPayment[];
  paidMinor?: number;
  refundedMinor?: number;
  discountCode?: string | null;
  discountKind?: "coupon" | "manual" | null;
  discountReason?: string | null;
};

export type DocumentBranding = {
  tenantName: string;
  branchName: string;
  header: string;
  footer: string;
  displayDecimals: number;
};

export type KotDocument = {
  title: string;
  orderNumber: string;
  meta: string[];
  lines: { quantity: string; name: string; modifiers: string[]; notes: string | null }[];
  footerNote: string | null;
};

export type ReceiptDocument = {
  title: string;
  header: string[];
  lines: { quantity: string; name: string; amount: string; modifiers: string[] }[];
  totals: { label: string; amount: string; emphasis?: boolean }[];
  taxLines: { label: string; amount: string }[];
  payments: { label: string; amount: string }[];
  balance: { label: string; amount: string } | null;
  footer: string;
};

export function formatQuantity(quantityMilli: number): string {
  const whole = quantityMilli / 1000;
  return Number.isInteger(whole) ? String(whole) : whole.toFixed(3).replace(/0+$/, "");
}

export function buildKot(order: PrintOrder, branding: DocumentBranding): KotDocument {
  const meta = [
    `#${order.orderNumber}`,
    order.orderType.replace("_", " "),
    new Date(order.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
  ];

  if (order.tableLabel) meta.push(`Table ${order.tableLabel}`);

  return {
    title: `${branding.branchName} — KOT`,
    orderNumber: String(order.orderNumber),
    meta,
    lines: order.lines.map((line) => ({
      quantity: formatQuantity(line.quantityMilli),
      name: line.name,
      modifiers: line.modifiers.map((modifier) =>
        modifier.quantity > 1 ? `${modifier.name} ×${modifier.quantity}` : modifier.name,
      ),
      notes: line.notes,
    })),
    footerNote: order.notes,
  };
}

export function buildReceipt(order: PrintOrder, branding: DocumentBranding): ReceiptDocument {
  const money = (minor: number) =>
    formatMoney(minor, {
      currency: order.currency,
      displayDecimals: branding.displayDecimals,
      locale: "en-PK",
    });

  const totals = [
    { label: "Subtotal", amount: money(order.subtotalMinor) },
    ...(order.discountMinor > 0
      ? [
          {
            label:
              order.discountKind === "coupon" && order.discountCode
                ? `Discount (${order.discountCode})`
                : order.discountReason
                  ? `Discount (${order.discountReason})`
                  : "Discount",
            amount: `- ${money(order.discountMinor)}`,
          },
        ]
      : []),
    ...(order.serviceChargeMinor > 0
      ? [{ label: "Service charge", amount: money(order.serviceChargeMinor) }]
      : []),
    ...(order.tipMinor > 0 ? [{ label: "Tip", amount: money(order.tipMinor) }] : []),
    ...(order.roundingMinor !== 0
      ? [{ label: "Rounding", amount: money(order.roundingMinor) }]
      : []),
    { label: "TOTAL", amount: money(order.totalMinor), emphasis: true },
  ];

  const tenders = (order.payments ?? []).map((payment) => ({
    label: `Paid · ${payment.methodName}`,
    amount: money(payment.amountMinor),
  }));

  const changeMinor = (order.payments ?? []).reduce((sum, payment) => sum + payment.changeMinor, 0);
  if (changeMinor > 0) {
    tenders.push({ label: "Change", amount: money(changeMinor) });
  }

  const paidMinor = order.paidMinor ?? (order.payments ?? []).reduce((sum, p) => sum + p.amountMinor, 0);
  const refundedMinor = order.refundedMinor ?? 0;
  if (refundedMinor > 0) {
    tenders.push({ label: "Refunded", amount: `- ${money(refundedMinor)}` });
  }
  const dueMinor = order.totalMinor - paidMinor;
  const balance =
    dueMinor > 0
      ? { label: "BALANCE DUE", amount: money(dueMinor) }
      : (order.payments ?? []).length > 0
        ? { label: "PAID IN FULL", amount: money(paidMinor) }
        : null;

  return {
    title: `${branding.branchName}`,
    header: [
      `Order #${order.orderNumber}`,
      `${order.orderType.replace("_", " ")} · ${new Date(order.createdAt).toLocaleString()}`,
      ...(order.tableLabel ? [`Table ${order.tableLabel}`] : []),
      ...(order.customerName ? [order.customerName] : []),
      ...(order.customerPhone ? [order.customerPhone] : []),
    ],
    lines: order.lines.map((line) => ({
      quantity: formatQuantity(line.quantityMilli),
      name: line.name,
      amount: money(line.totalMinor),
      modifiers: line.modifiers.map((modifier) =>
        modifier.priceDeltaMinor > 0
          ? `${modifier.name} (+${money(modifier.priceDeltaMinor)})`
          : modifier.name,
      ),
    })),
    totals,
    payments: tenders,
    balance,
    taxLines: order.taxBreakdown.map((bucket) => ({
      label: `${bucket.name} (${(bucket.rateBps / 100).toFixed(2)}% ${order.taxMode === "inclusive" ? "incl." : "excl."})`,
      amount: money(bucket.taxMinor),
    })),
    footer: [branding.footer, branding.header].filter(Boolean).join("\n"),
  };
}
