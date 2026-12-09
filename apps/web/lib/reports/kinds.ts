/**
 * Phase 55 — report kinds ka ek hi register.
 *
 * Kyun: 11 reports agar 11 pages par bikhri hon to column headings, CSV aur
 * "totals = raw data" test teen jagah alag ho jate hain. Yahan sab ek jagah:
 * har kind ke columns, label (ui.json se translate hote hain) aur CSV builder.
 *
 * Koi paisa yahan nahi banta — numbers SQL se aate hain (report_rows), ye file
 * sirf unhein dikhane/CSV karne ka tareeqa rakhti hai.
 */

export type ReportKind =
  | "sales_daily"
  | "sales_summary"
  | "payments"
  | "items"
  | "hourly"
  | "discounts"
  | "voids"
  | "tax"
  | "expenses"
  | "pnl"
  | "tips";

export type ColumnType = "text" | "money" | "int" | "qty" | "date";

export type ReportColumn = {
  key: string;
  /** English label — UI isay tr() se translate karta hai. */
  label: string;
  type: ColumnType;
  /** Total row mein jama ho sakta hai? */
  sum?: boolean;
};

export type ReportDefinition = {
  kind: ReportKind;
  /** English title — ui.json key. */
  title: string;
  hint: string;
  columns: readonly ReportColumn[];
};

export const REPORTS: readonly ReportDefinition[] = [
  {
    kind: "sales_daily",
    title: "Daily sales",
    hint: "Roz ka sale, chhoot, tax aur tip",
    columns: [
      { key: "business_date", label: "Date", type: "date" },
      { key: "orders", label: "Orders", type: "int", sum: true },
      { key: "gross_minor", label: "Gross", type: "money", sum: true },
      { key: "discount_minor", label: "Discount", type: "money", sum: true },
      { key: "service_charge_minor", label: "Service", type: "money", sum: true },
      { key: "tax_minor", label: "Tax", type: "money", sum: true },
      { key: "tip_minor", label: "Tip", type: "money", sum: true },
      { key: "rounding_minor", label: "Rounding", type: "money", sum: true },
      { key: "net_minor", label: "Net", type: "money", sum: true },
    ],
  },
  {
    kind: "sales_summary",
    title: "Sales summary",
    hint: "Poore range ka ek hisaab",
    columns: [
      { key: "business_date", label: "Range", type: "text" },
      { key: "orders", label: "Orders", type: "int", sum: true },
      { key: "gross_minor", label: "Gross", type: "money", sum: true },
      { key: "discount_minor", label: "Discount", type: "money", sum: true },
      { key: "service_charge_minor", label: "Service", type: "money", sum: true },
      { key: "tax_minor", label: "Tax", type: "money", sum: true },
      { key: "tip_minor", label: "Tip", type: "money", sum: true },
      { key: "net_minor", label: "Net", type: "money", sum: true },
      { key: "refund_minor", label: "Refunds", type: "money", sum: true },
      { key: "avg_ticket_minor", label: "Avg ticket", type: "money" },
    ],
  },
  {
    kind: "payments",
    title: "Payment mix",
    hint: "Cash, card aur wallet ka hisaab",
    columns: [
      { key: "method_code", label: "Method", type: "text" },
      { key: "count", label: "Count", type: "int", sum: true },
      { key: "amount_minor", label: "Amount", type: "money", sum: true },
    ],
  },
  {
    kind: "items",
    title: "Items sold",
    hint: "Kya kitna bika",
    columns: [
      { key: "name", label: "Item", type: "text" },
      { key: "quantity_milli", label: "Qty", type: "qty", sum: true },
      { key: "gross_minor", label: "Gross", type: "money", sum: true },
      { key: "discount_minor", label: "Discount", type: "money", sum: true },
      { key: "net_minor", label: "Net", type: "money", sum: true },
    ],
  },
  {
    kind: "hourly",
    title: "Hourly sales",
    hint: "Kis ghante kitna kaam",
    columns: [
      { key: "hour", label: "Hour", type: "int" },
      { key: "orders", label: "Orders", type: "int", sum: true },
      { key: "net_minor", label: "Net", type: "money", sum: true },
    ],
  },
  {
    kind: "discounts",
    title: "Discounts",
    hint: "Kis order par kitni chhoot",
    columns: [
      { key: "business_date", label: "Date", type: "date" },
      { key: "order_number", label: "Order #", type: "int" },
      { key: "order_type", label: "Type", type: "text" },
      { key: "discount_minor", label: "Discount", type: "money", sum: true },
      { key: "total_minor", label: "Net", type: "money", sum: true },
    ],
  },
  {
    kind: "voids",
    title: "Voids",
    hint: "Rad kiye gaye order aur wajah",
    columns: [
      { key: "business_date", label: "Date", type: "date" },
      { key: "order_number", label: "Order #", type: "int" },
      { key: "order_type", label: "Type", type: "text" },
      { key: "total_minor", label: "Amount", type: "money", sum: true },
      { key: "reason", label: "Reason", type: "text" },
    ],
  },
  {
    kind: "tax",
    title: "Tax by rate",
    hint: "Rate wise tax (GST return)",
    columns: [
      { key: "tax_name", label: "Rate", type: "text" },
      { key: "tax_rate_bps", label: "Rate bps", type: "int" },
      { key: "taxable_minor", label: "Taxable", type: "money", sum: true },
      { key: "tax_minor", label: "Tax", type: "money", sum: true },
    ],
  },
  {
    kind: "expenses",
    title: "Expenses",
    hint: "Category wise kharcha",
    columns: [
      { key: "category", label: "Category", type: "text" },
      { key: "count", label: "Count", type: "int", sum: true },
      { key: "amount_minor", label: "Amount", type: "money", sum: true },
    ],
  },
  {
    kind: "pnl",
    title: "Profit and loss",
    hint: "Ledger se kamai aur kharcha",
    columns: [
      { key: "line", label: "Line", type: "text" },
      { key: "amount_minor", label: "Amount", type: "money", sum: true },
    ],
  },
  {
    kind: "tips",
    title: "Tips by staff",
    hint: "Kis staff ne kitni tip li",
    columns: [
      { key: "staff_name", label: "Staff", type: "text" },
      { key: "role", label: "Role", type: "text" },
      { key: "orders", label: "Orders", type: "int", sum: true },
      { key: "tip_minor", label: "Tip", type: "money", sum: true },
    ],
  },
];

export const REPORT_KINDS: readonly ReportKind[] = REPORTS.map((report) => report.kind);

export function reportDefinition(kind: string): ReportDefinition | null {
  return REPORTS.find((report) => report.kind === kind) ?? null;
}

export function isReportKind(value: string): value is ReportKind {
  return REPORT_KINDS.includes(value as ReportKind);
}

export type ReportRow = Record<string, unknown>;

function asMinor(value: unknown): number {
  const numeric = typeof value === "number" ? value : Number(value ?? 0);
  return Number.isFinite(numeric) ? Math.round(numeric) : 0;
}

/** Money ko major units mein likhta hai — CSV ke liye (Excel ko 1234.50 chahiye). */
export function majorAmount(minor: number, exponent = 2): string {
  const sign = minor < 0 ? "-" : "";
  const scale = 10 ** exponent;
  const absolute = Math.abs(minor);
  const whole = Math.floor(absolute / scale);
  const fraction = String(absolute % scale).padStart(exponent, "0");
  return exponent === 0 ? `${sign}${whole}` : `${sign}${whole}.${fraction}`;
}

export function cellText(column: ReportColumn, row: ReportRow, exponent = 2): string {
  const raw = row[column.key];
  if (raw === null || raw === undefined) return "";
  if (column.type === "money") return majorAmount(asMinor(raw), exponent);
  if (column.type === "qty") return majorAmount(asMinor(raw), 3);
  if (column.type === "int") return String(Math.trunc(Number(raw)) || 0);
  return String(raw);
}

export type ReportTotals = {
  count: number;
  sums: Record<string, number>;
};

/** Sirf wahi columns jama hote hain jin par `sum` laga hua hai. */
export function reportTotals(definition: ReportDefinition, rows: readonly ReportRow[]): ReportTotals {
  const sums: Record<string, number> = {};
  for (const column of definition.columns) {
    if (column.sum) sums[column.key] = 0;
  }
  for (const row of rows) {
    for (const column of definition.columns) {
      if (!column.sum) continue;
      sums[column.key] = (sums[column.key] ?? 0) + asMinor(row[column.key]);
    }
  }
  return { count: rows.length, sums };
}

function csvEscape(value: string): string {
  if (/[",\n\r]/.test(value)) return `"${value.replace(/"/g, '""')}"`;
  return value;
}

/**
 * CSV banata hai: header + rows + totals row.
 * Totals row ke aage "TOTAL" likha jata hai — accountant ka favourite.
 */
export function reportCsv(definition: ReportDefinition, rows: readonly ReportRow[], exponent = 2): string {
  const header = definition.columns.map((column) => csvEscape(column.label)).join(",");
  const lines = [header];

  for (const row of rows) {
    lines.push(definition.columns.map((column) => csvEscape(cellText(column, row, exponent))).join(","));
  }

  const totals = reportTotals(definition, rows);
  if (rows.length > 1) {
    const totalRow = definition.columns.map((column, index) => {
      if (column.sum) return majorAmount(totals.sums[column.key] ?? 0, column.type === "money" ? exponent : 0);
      return index === 0 ? `TOTAL (${totals.count})` : "";
    });
    lines.push(totalRow.map((cell) => csvEscape(cell)).join(","));
  }

  return `${lines.join("\n")}\n`;
}

export function reportFilename(kind: ReportKind, from: string, to: string): string {
  return `${kind}-${from}-to-${to}.csv`;
}
