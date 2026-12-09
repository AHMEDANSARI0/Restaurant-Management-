import type { InvoiceLayout, InvoicePage } from "@/lib/print/pdf-layout";

/**
 * Phase 59 — chhota PDF likhne wala (pure, koi dependency nahi).
 *
 * Kyun khud: `pdfkit`/`puppeteer` bhaari hain aur server par Chromium maangte hain.
 * Invoice ke liye sirf text chahiye — Helvetica (PDF ka built-in font) kaafi hai.
 *
 * Jo cheezein PDF ko asli banati hain (aur yahan hain):
 *   - `%PDF-1.4` header, object table, `xref` ke **sahi byte offsets**,
 *     `trailer` + `startxref`, `%%EOF`.
 *   - Har page ka apna content stream; `/Count` aur `/Kids` theek.
 *   - Text escape: `(`, `)`, `\` — warna PDF toot jata hai.
 *
 * Urdu: built-in Helvetica Urdu nahi likhta, is liye row text Roman/English hi
 * rehta hai (receipt par pc864 printer Urdu karta hai — wo raasta alag hai).
 */

const PAGE_SIZES = {
  A4: { width: 595, height: 842 },
  A5: { width: 420, height: 595 },
} as const;

const MARGIN = 44;
const LINE_HEIGHT = 16;
const SMALL = 9;

export type PdfResult = {
  /** latin1 string — Buffer.from(text, "latin1") se file ban jati hai. */
  text: string;
  pages: number;
  bytes: number;
};

function escapeText(text: string): string {
  return text
    .replace(/[\\]/g, "\\\\")
    .replace(/\(/g, "\\(")
    .replace(/\)/g, "\\)")
    // Helvetica WinAnsi — Urdu/emoji yahan nahi aate, unhein hata dete hain.
    .replace(/[^\x20-\x7E]/g, "");
}

type TextOp = { x: number; y: number; size: number; bold?: boolean; text: string };

function textOps(ops: TextOp[]): string {
  return ops
    .map(
      (op) =>
        `BT /${op.bold ? "F2" : "F1"} ${op.size} Tf ${op.x.toFixed(2)} ${op.y.toFixed(2)} Td (${escapeText(op.text)}) Tj ET`,
    )
    .join("\n");
}

/** Ek page ka content stream: header + table + (aakhri page par) totals. */
function pageContent(layout: InvoiceLayout, page: InvoicePage): string {
  const size = PAGE_SIZES[layout.meta.pageSize];
  const ops: TextOp[] = [];
  let y = size.height - MARGIN;

  const put = (text: string, options: { size?: number; bold?: boolean; x?: number; gap?: number } = {}) => {
    ops.push({ x: options.x ?? MARGIN, y, size: options.size ?? 10, bold: options.bold, text });
    y -= options.gap ?? LINE_HEIGHT;
  };

  const right = (text: string) => size.width - MARGIN - text.length * 5;

  // ---- header (har page par) ----
  put(layout.meta.title, { size: 18, bold: true, gap: 22 });
  put(layout.meta.tenantName, { size: 12, bold: true });
  put(layout.meta.branchName, { size: 10 });
  if (layout.meta.addressLine) put(layout.meta.addressLine, { size: SMALL });
  if (layout.meta.phoneLine) put(layout.meta.phoneLine, { size: SMALL });

  ops.push({ x: right(layout.meta.invoiceNumber), y: size.height - MARGIN - 22, size: 12, bold: true, text: layout.meta.invoiceNumber });
  ops.push({ x: right(layout.meta.issuedAt), y: size.height - MARGIN - 38, size: 10, text: layout.meta.issuedAt });
  ops.push({ x: right(layout.meta.orderLine), y: size.height - MARGIN - 54, size: SMALL, text: layout.meta.orderLine });
  if (layout.meta.customerLine) put(layout.meta.customerLine, { size: SMALL });

  y -= 8;
  // ---- table header ----
  put(`${layout.headerRow.name}`, { size: SMALL, bold: true });
  ops.push({ x: MARGIN + 240, y: y + LINE_HEIGHT, size: SMALL, bold: true, text: layout.headerRow.qty });
  ops.push({ x: MARGIN + 290, y: y + LINE_HEIGHT, size: SMALL, bold: true, text: layout.headerRow.rate });
  ops.push({ x: right(layout.headerRow.amount), y: y + LINE_HEIGHT, size: SMALL, bold: true, text: layout.headerRow.amount });

  // ---- lines ----
  for (const line of page.lines) {
    if (line.isContinuation) {
      put(line.text, { size: SMALL });
      continue;
    }
    put(line.text, { size: 10 });
    // amount right-aligned (y ab agle line par hai)
    ops.push({ x: right(line.amount), y: y + LINE_HEIGHT, size: 10, text: line.amount });
  }

  // ---- totals (sirf aakhri page) ----
  if (page.showTotals) {
    y -= 10;
    for (const row of layout.totals.rows) {
      put(row.label, { size: 10 });
      ops.push({ x: right(row.amount), y: y + LINE_HEIGHT, size: 10, text: row.amount });
    }
    y -= 4;
    put("TOTAL", { size: 12, bold: true });
    ops.push({ x: right(layout.totals.total), y: y + LINE_HEIGHT, size: 12, bold: true, text: layout.totals.total });
    put(`Paid: ${layout.totals.paid}`, { size: 10 });
    put(`Balance: ${layout.totals.balance}`, { size: 10, bold: layout.totals.balance !== "Rs 0.00" });

    if (layout.footer) {
      y -= 6;
      put(layout.footer, { size: SMALL });
    }
  }

  // ---- footer ----
  ops.push({
    x: MARGIN,
    y: MARGIN - 12,
    size: SMALL,
    text: `Page ${page.pageNo} of ${page.totalPages}`,
  });

  return textOps(ops);
}

/** Poora PDF: har page ka object, xref ke sahi offsets, trailer. */
export function renderInvoicePdf(layout: InvoiceLayout): PdfResult {
  const size = PAGE_SIZES[layout.meta.pageSize];
  const objects: string[] = [];

  const pageCount = layout.pages.length;
  // Object numbering: 1 catalog, 2 pages, 3 font F1, 4 font F2,
  // phir har page ke do object (page, content).
  const firstPageObject = 5;

  const kids = layout.pages
    .map((_, index) => `${firstPageObject + index * 2} 0 R`)
    .join(" ");

  objects.push(`<< /Type /Catalog /Pages 2 0 R >>`);
  objects.push(`<< /Type /Pages /Count ${pageCount} /Kids [${kids}] >>`);
  objects.push(`<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>`);
  objects.push(`<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>`);

  for (const page of layout.pages) {
    const content = pageContent(layout, page);
    const contentObject = firstPageObject + layout.pages.indexOf(page) * 2 + 1;

    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${size.width} ${size.height}] ` +
        `/Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${contentObject} 0 R >>`,
    );
    objects.push(`<< /Length ${Buffer.byteLength(content, "latin1")} >>\nstream\n${content}\nendstream`);
  }

  let pdf = "%PDF-1.4\n";
  const offsets: number[] = [];

  for (const [index, object] of objects.entries()) {
    offsets.push(Buffer.byteLength(pdf, "latin1"));
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
  }

  const xrefOffset = Buffer.byteLength(pdf, "latin1");
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) {
    pdf += `${offset.toString().padStart(10, "0")} 00000 n \n`;
  }

  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;

  return { text: pdf, pages: pageCount, bytes: Buffer.byteLength(pdf, "latin1") };
}

/** API/file naam ke liye safe: "invoice-INV-0001.pdf". */
export function invoiceFileName(invoiceNumber: string): string {
  const clean = invoiceNumber.replace(/[^A-Za-z0-9._-]+/g, "-");
  return `invoice-${clean || "draft"}.pdf`;
}
