import { inflateRawSync } from "node:zlib";

/**
 * XLSX → CSV (server-side only, koi external dependency nahi).
 *
 * .xlsx asal mein ek ZIP hai jis mein XML hoti hai. Yahan hum:
 *   1. ZIP kholte hain (central directory se entries nikalte hain)
 *   2. `xl/sharedStrings.xml` (shared text) padhte hain
 *   3. pehli worksheet ka XML padh kar cells ko grid mein badalte hain
 *   4. grid ko CSV text bana dete hain — aage wahi import pipeline chalti hai
 *
 * Note: ye file `node:zlib` use karti hai, is liye sirf server (route handler)
 * se import karein — client component se nahi.
 */

export const MAX_XLSX_BYTES = 5 * 1024 * 1024;
export const MAX_XLSX_ROWS = 5000;

export type XlsxResult = {
  csv: string;
  sheet: string;
  rowCount: number;
  truncated: boolean;
};

export class XlsxError extends Error {
  readonly key: string;
  readonly params?: Record<string, string | number>;

  constructor(key: string, params?: Record<string, string | number>) {
    super(key);
    this.name = "XlsxError";
    this.key = key;
    this.params = params;
  }
}

type ZipEntry = {
  name: string;
  method: number;
  compressedSize: number;
  size: number;
  localHeaderOffset: number;
};

function u16(view: DataView, offset: number): number {
  return view.getUint16(offset, true);
}

function u32(view: DataView, offset: number): number {
  return view.getUint32(offset, true);
}

/** ZIP ka central directory padh kar entries ki list deta hai. */
function readZipEntries(buffer: Uint8Array): ZipEntry[] {
  const view = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength);

  // EOCD signature 0x06054b50 — aakhir se dhoondein
  let eocd = -1;
  const start = Math.max(0, buffer.length - 66_000);
  for (let offset = buffer.length - 22; offset >= start; offset -= 1) {
    if (u32(view, offset) === 0x06054b50) {
      eocd = offset;
      break;
    }
  }
  if (eocd < 0) throw new XlsxError("Ye file ZIP/XLSX jaisi nahi lagti (adhoori ya kharab file?).");

  const total = u16(view, eocd + 10);
  let pointer = u32(view, eocd + 16);
  const entries: ZipEntry[] = [];
  const decoder = new TextDecoder("utf-8");

  for (let index = 0; index < total; index += 1) {
    if (pointer + 46 > buffer.length || u32(view, pointer) !== 0x02014b50) break;
    const nameLength = u16(view, pointer + 28);
    const extraLength = u16(view, pointer + 30);
    const commentLength = u16(view, pointer + 32);
    const name = decoder.decode(buffer.subarray(pointer + 46, pointer + 46 + nameLength));

    entries.push({
      name,
      method: u16(view, pointer + 10),
      compressedSize: u32(view, pointer + 20),
      size: u32(view, pointer + 24),
      localHeaderOffset: u32(view, pointer + 42),
    });

    pointer += 46 + nameLength + extraLength + commentLength;
  }

  return entries;
}

function readEntryText(buffer: Uint8Array, entry: ZipEntry): string {
  const view = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength);
  const local = entry.localHeaderOffset;
  if (u32(view, local) !== 0x04034b50) throw new XlsxError("ZIP entry kharab hai (local header nahi mila).");

  const nameLength = u16(view, local + 26);
  const extraLength = u16(view, local + 28);
  const dataStart = local + 30 + nameLength + extraLength;
  const raw = buffer.subarray(dataStart, dataStart + entry.compressedSize);

  if (entry.method === 0) return new TextDecoder("utf-8").decode(raw);
  if (entry.method === 8) return new TextDecoder("utf-8").decode(inflateRawSync(raw));
  throw new XlsxError("ZIP compression method {method} support nahi (Excel 2007+ .xlsx bhejein).", {
      method: entry.method,
    });
}

function decodeXmlText(text: string): string {
  return text
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => String.fromCodePoint(Number.parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec: string) => String.fromCodePoint(Number(dec)))
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

/** sharedStrings.xml → string array (rich text runs bhi jod dete hain). */
function parseSharedStrings(xml: string): string[] {
  const strings: string[] = [];
  const items = xml.match(/<si\b[\s\S]*?<\/si>|<si\b[^>]*\/>/g) ?? [];

  for (const item of items) {
    const runs = item.match(/<t\b[^>]*>([\s\S]*?)<\/t>/g) ?? [];
    const text = runs
      .map((run) => decodeXmlText(run.replace(/<[^>]+>/g, "")))
      .join("");
    strings.push(text);
  }

  return strings;
}

function columnIndex(reference: string | null, fallback: number): number {
  if (!reference) return fallback;
  const letters = reference.replace(/\d+$/, "").toUpperCase();
  if (!letters) return fallback;
  let index = 0;
  for (const char of letters) index = index * 26 + (char.charCodeAt(0) - 64);
  return index - 1;
}

/** Cell ka text nikalta hai (shared string / inline / number / boolean). */
function cellValue(attributes: string, inner: string, shared: string[]): string {
  const type = /(?:^|\s)t="([^"]+)"/.exec(attributes)?.[1] ?? "";

  if (type === "inlineStr") {
    const runs = inner.match(/<t\b[^>]*>([\s\S]*?)<\/t>/g) ?? [];
    return runs.map((run) => decodeXmlText(run.replace(/<[^>]+>/g, ""))).join("");
  }

  const value = /<v\b[^>]*>([\s\S]*?)<\/v>/.exec(inner)?.[1];
  if (value === undefined) {
    const runs = inner.match(/<t\b[^>]*>([\s\S]*?)<\/t>/g) ?? [];
    return runs.map((run) => decodeXmlText(run.replace(/<[^>]+>/g, ""))).join("");
  }

  if (type === "s") {
    const index = Number.parseInt(value, 10);
    return Number.isFinite(index) ? (shared[index] ?? "") : "";
  }
  if (type === "b") return value.trim() === "1" ? "TRUE" : "FALSE";
  if (type === "str") return decodeXmlText(value);

  // number — "650.00" → "650", "12.5" → "12.5"
  const numeric = Number(value);
  if (value.trim() !== "" && Number.isFinite(numeric)) return String(numeric);
  return decodeXmlText(value);
}

/** Sheet XML → rows ka grid (khali cells "" se bhar diye jate hain). */
export function parseSheetXml(xml: string, shared: string[], maxRows = MAX_XLSX_ROWS): { grid: string[][]; truncated: boolean } {
  const grid: string[][] = [];
  const rowMatches = xml.match(/<row\b[\s\S]*?<\/row>|<row\b[^>]*\/>/g) ?? [];
  let truncated = false;

  for (const rowXml of rowMatches) {
    if (grid.length >= maxRows) {
      truncated = true;
      break;
    }

    const cells: string[] = [];
    const cellRegex = /<c\b([^>]*)(?:\/>|>([\s\S]*?)<\/c>)/g;
    let match: RegExpExecArray | null;
    let position = 0;

    while ((match = cellRegex.exec(rowXml)) !== null) {
      const attributes = match[1] ?? "";
      const inner = match[2] ?? "";
      const reference = /(?:^|\s)r="([A-Z]+\d+)"/i.exec(attributes)?.[1] ?? null;
      const index = columnIndex(reference, position);
      position = index + 1;
      cells[index] = cellValue(attributes, inner, shared);
    }

    for (let index = 0; index < cells.length; index += 1) {
      if (cells[index] === undefined) cells[index] = "";
    }

    const hasContent = cells.some((cell) => cell.trim() !== "");
    if (hasContent) grid.push(cells);
  }

  // Sab rows barabar lambai ki (CSV ke liye zaroori)
  const width = grid.reduce((max, row) => Math.max(max, row.length), 0);
  for (const row of grid) {
    while (row.length < width) row.push("");
  }

  return { grid, truncated };
}

export function rowsToCsv(grid: string[][]): string {
  return grid
    .map((row) =>
      row
        .map((cell) => {
          const text = cell ?? "";
          return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
        })
        .join(","),
    )
    .join("\r\n");
}

/** Workbook ki pehli sheet ka path nikalta hai (rels se; na mile to sheet1). */
function firstSheetPath(entries: ZipEntry[], buffer: Uint8Array): string {
  const byName = new Map(entries.map((entry) => [entry.name, entry]));

  try {
    const workbookEntry = byName.get("xl/workbook.xml");
    const relsEntry = byName.get("xl/_rels/workbook.xml.rels");
    if (workbookEntry && relsEntry) {
      const workbook = readEntryText(buffer, workbookEntry);
      const rels = readEntryText(buffer, relsEntry);
      const firstRelId = /<sheet\b[^>]*r:id="([^"]+)"/.exec(workbook)?.[1];
      if (firstRelId) {
        const relRegex = /<Relationship\b[^>]*>/g;
        let rel: RegExpExecArray | null;
        while ((rel = relRegex.exec(rels)) !== null) {
          const tag = rel[0];
          const id = /Id="([^"]+)"/.exec(tag)?.[1];
          if (id !== firstRelId) continue;
          const target = /Target="([^"]+)"/.exec(tag)?.[1] ?? "";
          if (!target) break;
          const path = target.startsWith("/") ? target.slice(1) : `xl/${target.replace(/^\.\//, "")}`;
          if (byName.has(path)) return path;
        }
      }
    }
  } catch {
    // neeche fallback chal jayega
  }

  if (byName.has("xl/worksheets/sheet1.xml")) return "xl/worksheets/sheet1.xml";

  const candidates = entries
    .map((entry) => entry.name)
    .filter((name) => /^xl\/worksheets\/sheet\d+\.xml$/.test(name))
    .sort((left, right) => {
      const leftNumber = Number(left.match(/sheet(\d+)\.xml/)?.[1] ?? 0);
      const rightNumber = Number(right.match(/sheet(\d+)\.xml/)?.[1] ?? 0);
      return leftNumber - rightNumber;
    });

  if (candidates.length > 0) return candidates[0];
  throw new XlsxError("Is file mein koi worksheet nahi mili.");
}

export function xlsxToCsv(buffer: Uint8Array): XlsxResult {
  if (buffer.length === 0) throw new XlsxError("File khali hai.");
  if (buffer.length > MAX_XLSX_BYTES) {
    throw new XlsxError("File bohot bari hai ({mb} MB) — 5 MB tak chalti hai.", {
      mb: (buffer.length / 1024 / 1024).toFixed(1),
    });
  }

  // Purani .xls (binary) — ZIP signature nahi hoti
  if (buffer[0] === 0xd0 && buffer[1] === 0xcf) {
    throw new XlsxError("Ye purani .xls file hai. Excel mein khol kar 'Save as → Excel Workbook (.xlsx)' karein.");
  }

  const entries = readZipEntries(buffer);
  const byName = new Map(entries.map((entry) => [entry.name, entry]));

  const sharedEntry = byName.get("xl/sharedStrings.xml");
  const shared = sharedEntry ? parseSharedStrings(readEntryText(buffer, sharedEntry)) : [];

  const sheetPath = firstSheetPath(entries, buffer);
  const sheetXml = readEntryText(buffer, byName.get(sheetPath) as ZipEntry);
  const { grid, truncated } = parseSheetXml(sheetXml, shared);

  if (grid.length === 0) throw new XlsxError("Pehli sheet khali hai (koi data nahi mila).");
  if (grid.length < 2) throw new XlsxError("Sheet mein sirf header hai — kam az kam ek data row chahiye.");

  return {
    csv: rowsToCsv(grid),
    sheet: sheetPath.replace("xl/worksheets/", "").replace(".xml", ""),
    rowCount: grid.length - 1,
    truncated,
  };
}
