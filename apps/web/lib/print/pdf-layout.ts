/**
 * Phase 59 — invoice ka layout (pure).
 *
 * Yahan sirf hisaab aur tarteeb hai: kaun si line kis page par, kul kitne page,
 * totals kahan, aur kis column ki chaurai kitni. Koi PDF byte yahan nahi banta —
 * wo `pdf-writer.ts` karta hai, is liye layout ko test karna aasan hai.
 *
 * A4 par ek page mein 30 lines aati hain (header + totals ki jagah chhor kar).
 * Totals sirf **aakhri page** par aate hain — warna "Rs 0" wala jhoota page.
 */

export type PageSize = "A4" | "A5";

export type InvoiceLineInput = {
  name: string;
  quantityMilli: number;
  unitPriceMinor: number;
  totalMinor: number;
  /** Line par modifiers ya note (chhote font mein neeche). */
  note?: string | null;
};

export type InvoiceInput = {
  tenantName: string;
  branchName: string;
  branchAddress?: string | null;
  branchPhone?: string | null;
  ntn?: string | null;
  invoiceNumber: string;
  issuedAt: string;
  orderNumber: number;
  tableLabel?: string | null;
  customerName?: string | null;
  currencySymbol: string;
  currencyExponent: number;
  lines: InvoiceLineInput[];
  subtotalMinor: number;
  discountMinor: number;
  serviceChargeMinor: number;
  taxMinor: number;
  tipMinor?: number;
  totalMinor: number;
  paidMinor: number;
  footer?: string | null;
  pageSize?: PageSize;
};

export type LayoutLine = {
  /** "1 x Chicken Karahi" ya continuation ("   (karahi full plate)") */
  text: string;
  amount: string;
  isContinuation: boolean;
};

export type InvoicePage = {
  pageNo: number;
  totalPages: number;
  lines: LayoutLine[];
  /** Sirf aakhri page par totals. */
  showTotals: boolean;
};

export type InvoiceTotals = {
  rows: Array<{ label: string; amount: string }>;
  total: string;
  paid: string;
  balance: string;
};

export type InvoiceLayout = {
  meta: {
    title: string;
    tenantName: string;
    branchName: string;
    addressLine: string | null;
    phoneLine: string | null;
    invoiceNumber: string;
    issuedAt: string;
    orderLine: string;
    customerLine: string | null;
    pageSize: PageSize;
  };
  headerRow: { name: string; qty: string; rate: string; amount: string };
  pages: InvoicePage[];
  totals: InvoiceTotals;
  footer: string | null;
  /** Page ke andar rehne wali lines (test/docs ke liye). */
  linesPerPage: number;
};

const PER_PAGE: Record<PageSize, number> = { A4: 30, A5: 20 };

/** Column ki chaurai (characters) — A4 aur A5 dono par. */
export const COLUMNS = { name: 40, qty: 7, rate: 13, amount: 15 } as const;

/** "Rs 1,250.00" — invoice par hamesha 2 decimal (paisa chhupana mana hai). */
export function moneyText(minor: number, symbol = "Rs", exponent = 2): string {
  const sign = minor < 0 ? "-" : "";
  const abs = Math.abs(Math.round(minor));
  const unit = 10 ** exponent;
  const whole = Math.floor(abs / unit);
  const fraction = abs % unit;
  const wholeText = whole.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  if (exponent === 0) return `${sign}${symbol} ${wholeText}`;
  return `${sign}${symbol} ${wholeText}.${fraction.toString().padStart(exponent, "0")}`;
}

/** 1500 milli = 1.5, 1000 = 1, 250 = 0.25 — invoice par saaf likha jata hai. */
export function qtyText(quantityMilli: number): string {
  const value = quantityMilli / 1000;
  return Number.isInteger(value) ? String(value) : String(Number(value.toFixed(3)));
}

function trim(text: string, max: number): string {
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length <= max) return clean;
  return `${clean.slice(0, Math.max(1, max - 1))}…`;
}

function dateText(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso.slice(0, 10);
  return date.toISOString().slice(0, 10);
}

/**
 * Poora layout: har line (note ke saath do lines ban sakti hain), phir pages.
 * Ek line kabhi do page par nahi tooti — qty/rate/amount ek hi page par rehte hain.
 */
export function buildInvoiceLayout(input: InvoiceInput): InvoiceLayout {
  const pageSize = input.pageSize ?? "A4";
  const linesPerPage = PER_PAGE[pageSize];

  const layoutLines: LayoutLine[] = [];
  for (const line of input.lines) {
    layoutLines.push({
      text: `${qtyText(line.quantityMilli)} x ${trim(line.name, COLUMNS.name)}`,
      amount: moneyText(line.totalMinor, input.currencySymbol, input.currencyExponent),
      isContinuation: false,
    });
    if (line.note && line.note.trim().length > 0) {
      layoutLines.push({
        text: `   ${trim(line.note, COLUMNS.name - 3)}`,
        amount: "",
        isContinuation: true,
      });
    }
  }

  // Khali invoice bhi ek page ka hota hai (kaaghaz khali nahi chhorta).
  const chunks: LayoutLine[][] = [];
  for (let index = 0; index < Math.max(layoutLines.length, 1); index += linesPerPage) {
    chunks.push(layoutLines.slice(index, index + linesPerPage));
  }
  if (layoutLines.length === 0) chunks[0] = [];

  const totalPages = chunks.length;
  const pages: InvoicePage[] = chunks.map((lines, index) => ({
    pageNo: index + 1,
    totalPages,
    lines,
    showTotals: index === totalPages - 1,
  }));

  const totalsRows: Array<{ label: string; amount: string }> = [
    { label: "Subtotal", amount: moneyText(input.subtotalMinor, input.currencySymbol, input.currencyExponent) },
  ];
  if (input.discountMinor > 0) {
    totalsRows.push({
      label: "Discount",
      amount: moneyText(-input.discountMinor, input.currencySymbol, input.currencyExponent),
    });
  }
  if (input.serviceChargeMinor > 0) {
    totalsRows.push({
      label: "Service charge",
      amount: moneyText(input.serviceChargeMinor, input.currencySymbol, input.currencyExponent),
    });
  }
  if (input.taxMinor > 0) {
    totalsRows.push({ label: "Tax", amount: moneyText(input.taxMinor, input.currencySymbol, input.currencyExponent) });
  }
  if ((input.tipMinor ?? 0) > 0) {
    totalsRows.push({ label: "Tip", amount: moneyText(input.tipMinor ?? 0, input.currencySymbol, input.currencyExponent) });
  }

  const balance = Math.max(0, input.totalMinor - input.paidMinor);

  return {
    meta: {
      title: "INVOICE",
      tenantName: input.tenantName,
      branchName: input.branchName,
      addressLine: input.branchAddress?.trim() || null,
      phoneLine: input.branchPhone?.trim() || null,
      invoiceNumber: input.invoiceNumber,
      issuedAt: dateText(input.issuedAt),
      orderLine: `Order #${input.orderNumber}${input.tableLabel ? ` · Table ${input.tableLabel}` : ""}`,
      customerLine: input.customerName?.trim() || null,
      pageSize,
    },
    headerRow: { name: "Item", qty: "Qty", rate: "Rate", amount: "Amount" },
    pages,
    totals: {
      rows: totalsRows,
      total: moneyText(input.totalMinor, input.currencySymbol, input.currencyExponent),
      paid: moneyText(input.paidMinor, input.currencySymbol, input.currencyExponent),
      balance: moneyText(balance, input.currencySymbol, input.currencyExponent),
    },
    footer: input.footer?.trim() || null,
    linesPerPage,
  };
}

/** Screen/PDF ke liye page ka label: "Page 1 of 3". */
export function pageLabel(page: InvoicePage): string {
  return `Page ${page.pageNo} of ${page.totalPages}`;
}
