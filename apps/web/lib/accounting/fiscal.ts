/**
 * Phase 45.3 — fiscal invoice numbering.
 *
 * Har sale ko aik gapless number milta hai (INV-2026-000001). Number sirf
 * `fiscal_issue_invoice` deta hai — is liye serial mein sorakh nahi banta.
 * FBR adapter abhi **stub** hai: payload banta hai, bhejna baad mein.
 */

export type FiscalConfig = {
  enabled: boolean;
  prefix: string;
  yearStartMonth: number;
  sellerNtn: string;
  sellerStrn: string;
};

export type FiscalInvoice = {
  id: string;
  invoiceNumber: string;
  fiscalYear: number;
  serial: number;
  issuedOn: string;
  issuedAt: string;
  totalMinor: number;
  currency: string;
  orderId: string;
  orderNumber: number;
  tableLabel: string | null;
  fbrStatus: string;
  fbrReference: string | null;
};

export const FBR_STATUSES = ["not_sent", "pending", "submitted", "failed"] as const;
export type FbrStatus = (typeof FBR_STATUSES)[number];

export const DEFAULT_FISCAL: FiscalConfig = {
  enabled: false,
  prefix: "INV",
  yearStartMonth: 7,
  sellerNtn: "",
  sellerStrn: "",
};

/** Pakistan ka fiscal year: July se June (setting se badalta hai). */
export function fiscalYearFor(dateIso: string, startMonth: number): number {
  const year = Number(dateIso.slice(0, 4));
  const month = Number(dateIso.slice(5, 7));
  const start = Math.min(12, Math.max(1, Math.trunc(startMonth)));
  return month >= start ? year : year - 1;
}

export function buildInvoiceNumber(prefix: string, year: number, serial: number): string {
  const clean = prefix.trim().toUpperCase().replace(/[^A-Z0-9-]/g, "") || "INV";
  return `${clean}-${year}-${String(serial).padStart(6, "0")}`;
}

export function validateFiscalConfig(input: FiscalConfig): "prefix" | "month" | "ntn" | null {
  const prefix = input.prefix.trim();
  if (prefix.length < 1 || prefix.length > 8) return "prefix";
  if (!Number.isInteger(input.yearStartMonth) || input.yearStartMonth < 1 || input.yearStartMonth > 12) return "month";
  if (input.sellerNtn.length > 20 || input.sellerStrn.length > 20) return "ntn";
  return null;
}

export function fbrStatusLabelKey(status: string): string {
  if (status === "submitted") return "Sent to FBR";
  if (status === "pending") return "Sending…";
  if (status === "failed") return "FBR error";
  return "Not sent";
}

export function fbrTone(status: string): "success" | "warning" | "destructive" | "muted" {
  if (status === "submitted") return "success";
  if (status === "pending") return "warning";
  if (status === "failed") return "destructive";
  return "muted";
}

export function parseConfig(raw: Record<string, unknown> | null): FiscalConfig {
  if (!raw) return { ...DEFAULT_FISCAL };

  return {
    enabled: raw.enabled === true || raw.enabled === "true",
    prefix: String(raw.prefix ?? DEFAULT_FISCAL.prefix),
    yearStartMonth: Number(raw.year_start_month ?? DEFAULT_FISCAL.yearStartMonth),
    sellerNtn: String(raw.seller_ntn ?? ""),
    sellerStrn: String(raw.seller_strn ?? ""),
  };
}

export function parseInvoice(raw: Record<string, unknown>): FiscalInvoice {
  return {
    id: String(raw.id ?? ""),
    invoiceNumber: String(raw.invoice_number ?? ""),
    fiscalYear: Number(raw.fiscal_year ?? 0),
    serial: Number(raw.serial ?? 0),
    issuedOn: String(raw.issued_on ?? "").slice(0, 10),
    issuedAt: String(raw.issued_at ?? ""),
    totalMinor: Number(raw.total_minor ?? 0),
    currency: String(raw.currency ?? "PKR"),
    orderId: String(raw.order_id ?? ""),
    orderNumber: Number(raw.order_number ?? 0),
    tableLabel: raw.table_label ? String(raw.table_label) : null,
    fbrStatus: String(raw.fbr_status ?? "not_sent"),
    fbrReference: raw.fbr_reference ? String(raw.fbr_reference) : null,
  };
}

export function parseInvoices(raw: unknown): FiscalInvoice[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((row) => parseInvoice(row as Record<string, unknown>));
}

export type FiscalTotals = {
  count: number;
  totalMinor: number;
  submitted: number;
  pending: number;
  failed: number;
  lastNumber: string | null;
};

export function fiscalTotals(invoices: readonly FiscalInvoice[]): FiscalTotals {
  let totalMinor = 0;
  let submitted = 0;
  let pending = 0;
  let failed = 0;

  for (const invoice of invoices) {
    totalMinor += invoice.totalMinor;
    if (invoice.fbrStatus === "submitted") submitted += 1;
    else if (invoice.fbrStatus === "failed") failed += 1;
    else pending += 1;
  }

  const sorted = [...invoices].sort((a, b) => b.serial - a.serial);

  return {
    count: invoices.length,
    totalMinor,
    submitted,
    pending,
    failed,
    lastNumber: sorted[0]?.invoiceNumber ?? null,
  };
}

export function mapFiscalError(message: string): string {
  const text = message.toLowerCase();
  if (text.includes("voided")) return "void_order";
  if (text.includes("not found")) return "not_found";
  if (text.includes("status must be")) return "status";
  return "failed";
}
