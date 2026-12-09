/**
 * Working order (draft) ki pure logic — koi I/O nahi.
 *
 * Server routes, POS terminal aur tests teeno yehi functions use karte hain, is liye
 * "screen par kya dikha" aur "server ne kya samjha" mein farq nahi pad sakta.
 */

export type DraftLine = {
  id: string;
  itemId: string | null;
  name: string;
  unitPriceMinor: number;
  quantityMilli: number;
  modifiers: readonly { optionId: string; name: string; priceDeltaMinor: number; quantity: number }[];
  notes?: string | null;
  course?: number | null;
  seat?: number | null;
  lineDiscountMinor: number;
  status: "active" | "voided";
  voidReason?: string | null;
  voidManagerPin?: boolean;
  /** Phase 52 — kitchen round jisme line gayi (null = ab tak nahi bheji). */
  sentRound?: number | null;
  sentAt?: string | null;
};

export type DraftStatus = "draft" | "held" | "converted" | "abandoned";

export type DraftSummary = {
  id: string;
  status: DraftStatus;
  label: string | null;
  tableLabel: string | null;
  orderType: string;
  rowVersion: number;
  updatedAt: string;
  ownerName: string | null;
  deviceId: string | null;
  totalMinor: number;
  lockedBy: string | null;
  lockExpiresAt: string | null;
};

export type LineOperation =
  | { kind: "add"; line: DraftLine }
  | { kind: "quantity"; lineId: string; quantityMilli: number }
  | { kind: "remove"; lineId: string }
  | { kind: "void"; lineId: string; reason: string; managerPin: boolean };

export class DraftRuleError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DraftRuleError";
  }
}

export function activeLines(lines: readonly DraftLine[]): DraftLine[] {
  return lines.filter((line) => line.status === "active");
}

export function draftSubtotalMinor(lines: readonly DraftLine[]): number {
  return activeLines(lines).reduce((sum, line) => {
    const modifiers = line.modifiers.reduce((modSum, modifier) => modSum + modifier.priceDeltaMinor * modifier.quantity, 0);
    const perUnit = line.unitPriceMinor + modifiers;
    const gross = Math.round((perUnit * line.quantityMilli) / 1000);
    return sum + Math.max(gross - line.lineDiscountMinor, 0);
  }, 0);
}

/**
 * Delete ka faisla: kitchen ko bhejne se **pehle** simple remove, **baad** mein sirf void
 * (reason lazmi, manager PIN setting ke mutabiq). Kitchen ne jo dekha hai wo chupke se gayab nahi hota.
 */
export function removalMode(options: {
  sentToKitchen: boolean;
  managerPinRequired: boolean;
}): { mode: "remove" | "void"; needsReason: boolean; needsManagerPin: boolean } {
  if (!options.sentToKitchen) return { mode: "remove", needsReason: false, needsManagerPin: false };
  return { mode: "void", needsReason: true, needsManagerPin: options.managerPinRequired };
}

export function validateVoid(input: {
  reason: string;
  managerPinRequired: boolean;
  managerPinProvided: boolean;
}): void {
  if (input.reason.trim().length < 3) throw new DraftRuleError("void_reason_required");
  if (input.managerPinRequired && !input.managerPinProvided) {
    throw new DraftRuleError("manager_pin_required");
  }
}

/** Do drafts merge: lines jud jaati hain, kuch delete nahi hota. */
export function mergeDraftLines(
  target: readonly DraftLine[],
  source: readonly DraftLine[],
): DraftLine[] {
  const merged = [...target];
  for (const line of activeLines(source)) {
    const existing = merged.find(
      (candidate) =>
        candidate.status === "active" &&
        candidate.itemId === line.itemId &&
        candidate.unitPriceMinor === line.unitPriceMinor &&
        sameModifiers(candidate.modifiers, line.modifiers),
    );
    if (existing) {
      existing.quantityMilli += line.quantityMilli;
    } else {
      merged.push({ ...line });
    }
  }
  return merged;
}

function sameModifiers(
  a: readonly { optionId: string; quantity: number }[],
  b: readonly { optionId: string; quantity: number }[],
): boolean {
  if (a.length !== b.length) return false;
  const key = (list: readonly { optionId: string; quantity: number }[]) =>
    list
      .map((modifier) => `${modifier.optionId}:${modifier.quantity}`)
      .sort()
      .join("|");
  return key(a) === key(b);
}

/** Qty 0 par girna = line hatna (spec: decrease to zero removes the line). */
export function applyQuantity(line: DraftLine, quantityMilli: number): DraftLine | null {
  if (quantityMilli < 0) throw new DraftRuleError("quantity_negative");
  if (quantityMilli === 0) return null;
  return { ...line, quantityMilli };
}

/**
 * Undo/redo — sirf **bhejne se pehle** wale changes par (spec §6.1).
 * History local session ki hai; server par event history alag se append hoti hai.
 */
export type HistoryEntry<T> = { before: T; after: T; label: string };

export class DraftHistory<T> {
  private undoStack: HistoryEntry<T>[] = [];
  private redoStack: HistoryEntry<T>[] = [];

  constructor(private readonly limit = 50) {}

  push(entry: HistoryEntry<T>): void {
    this.undoStack.push(entry);
    if (this.undoStack.length > this.limit) this.undoStack.shift();
    this.redoStack = [];
  }

  canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  undo(current: T): T | null {
    const entry = this.undoStack.pop();
    if (!entry) return null;
    this.redoStack.push({ ...entry, after: current });
    return entry.before;
  }

  redo(current: T): T | null {
    const entry = this.redoStack.pop();
    if (!entry) return null;
    this.undoStack.push({ ...entry, before: current });
    return entry.after;
  }

  depth(): { undo: number; redo: number } {
    return { undo: this.undoStack.length, redo: this.redoStack.length };
  }

  clear(): void {
    this.undoStack = [];
    this.redoStack = [];
  }
}

/** Server ka version aage ho to local copy purani hai — user ko saaf message milna chahiye. */
export type DraftConflict = { localVersion: number; serverVersion: number };

export function conflictMessage(conflict: DraftConflict): string | null {
  if (conflict.serverVersion === conflict.localVersion) return null;
  return `This order changed on another device (yours v${conflict.localVersion}, server v${conflict.serverVersion}).`;
}

export function isLockedByOther(summary: {
  lockedBy: string | null;
  lockExpiresAt: string | null;
  deviceId: string | null;
}): boolean {
  if (!summary.lockedBy || summary.lockedBy === summary.deviceId) return false;
  if (!summary.lockExpiresAt) return false;
  return new Date(summary.lockExpiresAt).getTime() > Date.now();
}

/** Drafts panel: purane drafts flag hote hain, chupke se gayab nahi. */
export function draftAgeHours(updatedAt: string, now = Date.now()): number {
  return Math.max(0, (now - new Date(updatedAt).getTime()) / 3_600_000);
}

export function isStaleDraft(updatedAt: string, staleAfterHours: number, now = Date.now()): boolean {
  return draftAgeHours(updatedAt, now) >= staleAfterHours;
}

export function summaryLabel(summary: DraftSummary): string {
  if (summary.label) return summary.label;
  if (summary.tableLabel) return summary.tableLabel;
  return `${summary.orderType} · ${summary.id.slice(0, 8)}`;
}
