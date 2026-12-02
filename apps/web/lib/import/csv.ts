export type CsvTable = { headers: string[]; rows: Record<string, string>[] };

/** Simple RFC4180-ish CSV parser: quotes, escaped quotes, CRLF, BOM — sab handle karta hai. */
export function parseCsv(input: string): CsvTable {
  const text = input.replace(/^\uFEFF/, "");
  const records: string[][] = [];
  let field = "";
  let record: string[] = [];
  let inQuotes = false;

  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];

    if (inQuotes) {
      if (char === '"') {
        if (text[index + 1] === '"') {
          field += '"';
          index += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += char;
      }
      continue;
    }

    if (char === '"') {
      inQuotes = true;
    } else if (char === ",") {
      record.push(field);
      field = "";
    } else if (char === "\n") {
      record.push(field);
      records.push(record);
      record = [];
      field = "";
    } else if (char === "\r") {
      // skip, \n handles the row break
    } else {
      field += char;
    }
  }

  if (field !== "" || record.length > 0) {
    record.push(field);
    records.push(record);
  }

  const cleaned = records.filter((row) => row.some((cell) => cell.trim() !== ""));
  if (cleaned.length === 0) return { headers: [], rows: [] };

  const headers = cleaned[0].map((header) => header.trim());
  const rows = cleaned.slice(1).map((row) => {
    const mapped: Record<string, string> = {};
    headers.forEach((header, index) => {
      mapped[header] = (row[index] ?? "").trim();
    });
    return mapped;
  });

  return { headers, rows };
}

function escapeCell(value: unknown): string {
  const text = value === null || value === undefined ? "" : String(value);
  if (/[",\n\r]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
  return text;
}

export function toCsv(rows: Array<Record<string, unknown>>, columns: string[]): string {
  const lines = [columns.join(",")];
  for (const row of rows) {
    lines.push(columns.map((column) => escapeCell(row[column])).join(","));
  }
  return lines.join("\r\n");
}

export type FieldSpec = {
  key: string;
  label: string;
  required?: boolean;
  aliases: string[];
  hint?: string;
};

function normalizeHeader(header: string): string {
  return header.toLowerCase().replace(/[^a-z0-9]/g, "");
}

/** CSV headers ko entity fields se match karta hai. */
export function guessMapping(headers: string[], fields: FieldSpec[]): Record<string, string> {
  const mapping: Record<string, string> = {};

  for (const field of fields) {
    const candidates = [field.key, ...field.aliases].map(normalizeHeader);
    const found = headers.find((header) => candidates.includes(normalizeHeader(header)));
    if (found) mapping[field.key] = found;
  }

  return mapping;
}

/** CSV rows ko { fieldKey: value } shakal mein badalta hai. */
export function applyMapping(
  rows: Array<Record<string, string>>,
  mapping: Record<string, string>,
  fields: FieldSpec[],
): Array<Record<string, string>> {
  return rows.map((row) => {
    const mapped: Record<string, string> = {};
    for (const field of fields) {
      const source = mapping[field.key];
      mapped[field.key] = source ? (row[source] ?? "").trim() : "";
    }
    return mapped;
  });
}

export function missingRequired(mapping: Record<string, string>, fields: FieldSpec[]): string[] {
  return fields.filter((field) => field.required && !mapping[field.key]).map((field) => field.label);
}

export function canCommit(okCount: number): boolean {
  return okCount > 0;
}
