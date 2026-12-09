/**
 * Phase 55 — X report (din ke beech) aur Z report (din band hone ke baad).
 *
 * Farq sirf itna:
 *   X — din chal raha hai, "abhi tak" ka hisaab. Din band nahi hota.
 *   Z — din band hone ke baad ka final hisaab; drawer counted vs expected.
 *
 * Paisa yahan nahi banta — SQL (report_xz) deta hai. Ye file usay samajhti hai,
 * drawer ka hisaab dobara lagati hai (test ke liye) aur CSV/naam banati hai.
 */

export type XzPaymentRow = {
  methodCode: string;
  count: number;
  amountMinor: number;
};

export type XzReport = {
  kind: "x" | "z";
  businessDate: string;
  branchId: string;
  orders: number;
  grossMinor: number;
  discountMinor: number;
  serviceChargeMinor: number;
  taxMinor: number;
  tipMinor: number;
  netMinor: number;
  refundMinor: number;
  avgTicketMinor: number;
  payments: XzPaymentRow[];
  cashSalesMinor: number;
  cashRefundsMinor: number;
  drawerExpectedMinor: number;
  voidsCount: number;
  closed: boolean;
  closedAt: string | null;
  cashCountedMinor: number;
  varianceMinor: number;
};

export type DrawerInput = {
  openingFloatMinor: number;
  cashSalesMinor: number;
  cashRefundsMinor: number;
};

/** Drawer mein hona chahiye: opening float + cash sale − cash refund. */
export function drawerExpectedMinor(input: DrawerInput): number {
  return (
    Math.trunc(input.openingFloatMinor) +
    Math.trunc(input.cashSalesMinor) -
    Math.trunc(input.cashRefundsMinor)
  );
}

/** Counted − expected. Positive = zyada, negative = kam. */
export function varianceMinor(countedMinor: number, expectedMinor: number): number {
  return Math.trunc(countedMinor) - Math.trunc(expectedMinor);
}

export type DrawerVerdict = "balanced" | "short" | "over";

export function drawerVerdict(variance: number): DrawerVerdict {
  if (variance === 0) return "balanced";
  return variance < 0 ? "short" : "over";
}

function num(value: unknown): number {
  const numeric = typeof value === "number" ? value : Number(value ?? 0);
  return Number.isFinite(numeric) ? Math.round(numeric) : 0;
}

function str(value: unknown): string {
  return typeof value === "string" ? value : value === null || value === undefined ? "" : String(value);
}

type Raw = Record<string, unknown>;

/** SQL ke jsonb ko typed XzReport mein badalta hai (ghalat shape par default). */
export function parseXz(raw: unknown): XzReport {
  const payload = (raw ?? {}) as Raw;
  const summary = (payload.summary ?? {}) as Raw;
  const paymentsRaw = Array.isArray(payload.payments) ? (payload.payments as Raw[]) : [];

  return {
    kind: str(payload.kind) === "z" ? "z" : "x",
    businessDate: str(payload.business_date),
    branchId: str(payload.branch_id),
    orders: num(summary.orders),
    grossMinor: num(summary.gross_minor),
    discountMinor: num(summary.discount_minor),
    serviceChargeMinor: num(summary.service_charge_minor),
    taxMinor: num(summary.tax_minor),
    tipMinor: num(summary.tip_minor),
    netMinor: num(summary.net_minor),
    refundMinor: num(summary.refund_minor),
    avgTicketMinor: num(summary.avg_ticket_minor),
    payments: paymentsRaw.map((row) => ({
      methodCode: str(row.method_code),
      count: num(row.count),
      amountMinor: num(row.amount_minor),
    })),
    cashSalesMinor: num(payload.cash_sales_minor),
    cashRefundsMinor: num(payload.cash_refunds_minor),
    drawerExpectedMinor: num(payload.drawer_expected_minor),
    voidsCount: num(payload.voids_count),
    closed: payload.closed === true,
    closedAt: typeof payload.closed_at === "string" ? payload.closed_at : null,
    cashCountedMinor: num(payload.cash_counted_minor),
    varianceMinor: num(payload.variance_minor),
  };
}

export function xzFilename(report: XzReport): string {
  return `${report.kind}-report-${report.businessDate || "unknown"}.csv`;
}

function escape(value: string): string {
  return /[",\n\r]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

function major(minor: number, exponent = 2): string {
  const sign = minor < 0 ? "-" : "";
  const scale = 10 ** exponent;
  const absolute = Math.abs(Math.trunc(minor));
  const whole = Math.floor(absolute / scale);
  const fraction = String(absolute % scale).padStart(exponent, "0");
  return exponent === 0 ? `${sign}${whole}` : `${sign}${whole}.${fraction}`;
}

/**
 * X/Z CSV: do hisse — sale ka hisaab aur drawer ka hisaab.
 * Labels English hain (CSV accountant ke liye, screen ke liye nahi).
 */
export function xzCsv(report: XzReport, exponent = 2): string {
  const money = (value: number) => major(value, exponent);
  const rows: (readonly string[])[] = [
    ["Report", report.kind.toUpperCase()],
    ["Business date", report.businessDate],
    ["Orders", String(report.orders)],
    ["Gross", money(report.grossMinor)],
    ["Discount", money(report.discountMinor)],
    ["Service charge", money(report.serviceChargeMinor)],
    ["Tax", money(report.taxMinor)],
    ["Tip", money(report.tipMinor)],
    ["Net", money(report.netMinor)],
    ["Refunds", money(report.refundMinor)],
    ["Average ticket", money(report.avgTicketMinor)],
    ["Voids", String(report.voidsCount)],
    [],
    ["Method", "Count", "Amount"],
    ...report.payments.map((payment) => [payment.methodCode, String(payment.count), money(payment.amountMinor)]),
    [],
    ["Cash sales", money(report.cashSalesMinor)],
    ["Cash refunds", money(report.cashRefundsMinor)],
    ["Drawer expected", money(report.drawerExpectedMinor)],
    ["Day closed", report.closed ? "yes" : "no"],
    ["Cash counted", money(report.cashCountedMinor)],
    ["Variance", money(report.varianceMinor)],
    ["Verdict", drawerVerdict(report.varianceMinor)],
  ];

  return `${rows
    .map((row) => row.map((cell) => escape(cell)).join(","))
    .join("\n")}\n`;
}
