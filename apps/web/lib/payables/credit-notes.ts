/**
 * Phase 45.2 — supplier credit note (bill mein kami / maal wapas).
 *
 * Credit note payable kam karta hai, adaigi nahi badhta. Sab kuch pure:
 *   - note number aur date ki jaanch
 *   - "bill ke baqi se zyada nahi" ka rule
 *   - agli note ka number (CN-2026-0001)
 */

export const CREDIT_NOTE_STATUSES = ["open", "void"] as const;
export type CreditNoteStatus = (typeof CREDIT_NOTE_STATUSES)[number];

export type CreditNote = {
  id: string;
  billId: string;
  billNumber: string;
  supplierId: string;
  supplierName: string;
  noteNumber: string;
  noteDate: string;
  amountMinor: number;
  reason: string | null;
  status: CreditNoteStatus;
  voidReason: string | null;
  createdAt: string;
};

export type CreditNoteInput = {
  billId: string;
  noteNumber: string;
  noteDate: string;
  amountMinor: number;
  reason?: string | null;
};

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export function isIsoDate(value: string): boolean {
  return ISO_DATE.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`));
}

export function validateCreditNote(input: {
  amountMinor: number;
  dueMinor: number;
  noteNumber: string;
  noteDate: string;
  today: string;
}): "amount" | "too_much" | "number" | "date" | "future" | null {
  if (!Number.isFinite(input.amountMinor) || input.amountMinor <= 0) return "amount";
  if (!isIsoDate(input.noteDate)) return "date";
  if (input.noteDate > input.today) return "future";

  const number = input.noteNumber.trim();
  if (number.length < 1 || number.length > 60) return "number";

  if (input.amountMinor > input.dueMinor) return "too_much";

  return null;
}

export function statusLabelKey(status: CreditNoteStatus | string): string {
  return status === "void" ? "Void" : "Open";
}

/** Agla note number: CN-2026-0001 (supplier ke notes gine jaate hain). */
export function nextNoteNumber(existing: readonly { noteNumber: string }[], year: number): string {
  const prefix = `CN-${year}-`;
  let highest = 0;

  for (const row of existing) {
    if (!row.noteNumber.startsWith(prefix)) continue;
    const tail = Number(row.noteNumber.slice(prefix.length));
    if (Number.isFinite(tail) && tail > highest) highest = tail;
  }

  return `${prefix}${String(highest + 1).padStart(4, "0")}`;
}

export type CreditTotals = { openMinor: number; voidMinor: number; open: number; voided: number };

export function creditTotals(notes: readonly CreditNote[]): CreditTotals {
  let openMinor = 0;
  let voidMinor = 0;
  let open = 0;
  let voided = 0;

  for (const note of notes) {
    if (note.status === "void") {
      voided += 1;
      voidMinor += note.amountMinor;
    } else {
      open += 1;
      openMinor += note.amountMinor;
    }
  }

  return { openMinor, voidMinor, open, voided };
}

export function parseCreditNote(raw: Record<string, unknown>): CreditNote {
  return {
    id: String(raw.id ?? ""),
    billId: String(raw.bill_id ?? ""),
    billNumber: String(raw.bill_number ?? ""),
    supplierId: String(raw.supplier_id ?? ""),
    supplierName: String(raw.supplier_name ?? ""),
    noteNumber: String(raw.note_number ?? ""),
    noteDate: String(raw.note_date ?? "").slice(0, 10),
    amountMinor: Number(raw.amount_minor ?? 0),
    reason: raw.reason ? String(raw.reason) : null,
    status: raw.status === "void" ? "void" : "open",
    voidReason: raw.void_reason ? String(raw.void_reason) : null,
    createdAt: String(raw.created_at ?? ""),
  };
}

export function parseCreditNotes(raw: unknown): CreditNote[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((row) => parseCreditNote(row as Record<string, unknown>));
}

export function mapCreditNoteError(message: string): string {
  const text = message.toLowerCase();
  if (text.includes("exceeds the due")) return "too_much";
  if (text.includes("already used")) return "number_used";
  if (text.includes("fully paid")) return "already_paid";
  if (text.includes("voided bill")) return "bill_void";
  if (text.includes("already void")) return "already_void";
  if (text.includes("future")) return "future";
  if (text.includes("not found")) return "not_found";
  if (text.includes("reason")) return "reason";
  if (text.includes("closed") || text.includes("period")) return "period_locked";
  return "failed";
}
