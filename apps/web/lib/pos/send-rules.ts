/**
 * Phase 52 (M3) — kitchen rounds, edit-after-send aur order clear ki pure logic.
 *
 * Rule jo spec §6.2 kehta hai:
 *   * Kitchen jaane se pehle line hata sakte hain (undo ke sath).
 *   * Kitchen jaane ke baad line sirf **void** hoti hai — wajah + (agar threshold ho to) manager PIN.
 *   * "Clear order" bina bheji lines hata deta hai, bheji hui lines ko chhoo kar void ke liye chhorta hai.
 */

import { DraftRuleError, activeLines, type DraftLine } from "@/lib/pos/draft-state";

export type LineEditPolicy = "editable" | "void_only" | "locked";

export function isSent(line: DraftLine): boolean {
  return line.sentAt != null || (line.sentRound ?? 0) > 0;
}

/** Screen par qty +/- ka button chalta hai ya nahi, aur remove par kya hota hai. */
export function editPolicy(line: DraftLine): LineEditPolicy {
  if (line.status === "voided") return "locked";
  if (isSent(line)) return "void_only";
  return "editable";
}

export function sendableLines(lines: readonly DraftLine[]): DraftLine[] {
  return activeLines(lines).filter((line) => !isSent(line));
}

export function nextRound(sentRounds: number): number {
  if (!Number.isInteger(sentRounds) || sentRounds < 0) throw new DraftRuleError("invalid_round_counter");
  return sentRounds + 1;
}

/** Round ke mutabiq grouping — kitchen ticket aur POS par "Round 1 / Round 2" ke liye. */
export function groupByRound(lines: readonly DraftLine[]): { round: number; lines: DraftLine[] }[] {
  const buckets = new Map<number, DraftLine[]>();
  for (const line of activeLines(lines)) {
    const round = line.sentRound ?? 0;
    const list = buckets.get(round);
    if (list) list.push(line);
    else buckets.set(round, [line]);
  }
  return [...buckets.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([round, list]) => ({ round, lines: list }));
}

export function roundLabel(round: number): string {
  return round === 0 ? "draft" : `round_${round}`;
}

export type ClearPlan = {
  removable: DraftLine[];
  requiresVoid: DraftLine[];
};

/**
 * Clear order ka plan. `blocked` khali nahi to UI ko pehle void flow dikhana chahiye —
 * warna user ka click kitchen ka kaam khamoshi se radd kar deta hai.
 */
export function clearOrderPlan(lines: readonly DraftLine[]): ClearPlan {
  const live = activeLines(lines);
  return {
    removable: live.filter((line) => !isSent(line)),
    requiresVoid: live.filter((line) => isSent(line)),
  };
}

export function clearOrderBlocked(plan: ClearPlan): boolean {
  return plan.requiresVoid.length > 0;
}

/** Quantity badalna sirf bheji na gayi line par — bheji hui par void + nayi line. */
export function assertEditable(line: DraftLine): void {
  const policy = editPolicy(line);
  if (policy === "locked") throw new DraftRuleError("line_locked");
  if (policy === "void_only") throw new DraftRuleError("line_already_sent");
}

export type SendRoundInput = {
  lines: readonly DraftLine[];
  lineIds: readonly string[];
  sentRounds: number;
};

export type SendRoundResult = {
  round: number;
  lines: DraftLine[];
};

/**
 * Send ka faisla ek jagah. UI yehi chalata hai (button enable/disable) aur route bhi
 * yehi chalata hai — is liye screen aur server kabhi mukhtalif nahi hote.
 */
export function planSendRound(input: SendRoundInput): SendRoundResult {
  const ids = [...new Set(input.lineIds)];
  if (ids.length === 0) throw new DraftRuleError("send_round_empty");

  const chosen: DraftLine[] = [];
  for (const id of ids) {
    const line = input.lines.find((candidate) => candidate.id === id);
    if (!line) throw new DraftRuleError("send_round_unknown_line");
    if (line.status !== "active") throw new DraftRuleError("send_round_voided_line");
    if (isSent(line)) throw new DraftRuleError("send_round_already_sent");
    chosen.push(line);
  }

  const round = nextRound(input.sentRounds);
  const stamp = new Date().toISOString();
  return {
    round,
    lines: chosen.map((line) => ({ ...line, sentRound: round, sentAt: stamp })),
  };
}

export type HistoryFilters = {
  query: string;
  from: string | null;
  to: string | null;
  orderType: "all" | "dine_in" | "takeaway" | "delivery" | "pickup";
  status: "all" | "open" | "sent_to_kitchen" | "ready" | "served" | "completed" | "voided";
  includeTraining: boolean;
  limit: number;
  cursor: string | null;
};

const ORDER_TYPES = new Set(["all", "dine_in", "takeaway", "delivery", "pickup"]);
const STATUSES = new Set(["all", "open", "sent_to_kitchen", "ready", "served", "completed", "voided"]);

function dateOnly(value: string | null): string | null {
  if (!value) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new DraftRuleError("invalid_date");
  return value;
}

/** URL ke search params se safe filters — koi bhi bakwaas value silently ignore nahi hoti. */
export function parseHistoryFilters(params: URLSearchParams, today: string): HistoryFilters {
  const rawType = params.get("type") ?? "all";
  const rawStatus = params.get("status") ?? "all";
  if (!ORDER_TYPES.has(rawType)) throw new DraftRuleError("invalid_type");
  if (!STATUSES.has(rawStatus)) throw new DraftRuleError("invalid_status");

  const from = dateOnly(params.get("from"));
  const to = dateOnly(params.get("to"));
  if (from && to && from > to) throw new DraftRuleError("invalid_range");

  const limitRaw = Number(params.get("limit") ?? 25);
  const limit = Number.isFinite(limitRaw) ? Math.min(100, Math.max(5, Math.trunc(limitRaw))) : 25;

  return {
    query: (params.get("q") ?? "").trim().slice(0, 80),
    from,
    to: to ?? (from ? null : today),
    orderType: rawType as HistoryFilters["orderType"],
    status: rawStatus as HistoryFilters["status"],
    includeTraining: params.get("training") === "1",
    limit,
    cursor: params.get("before"),
  };
}

export function historyIsNumericSearch(query: string): boolean {
  const trimmed = query.trim().replace(/^#/, "");
  return /^\d{1,9}$/.test(trimmed);
}

/** "ORD-104" ya "#104" jaisi entry se sirf number nikalna. */
export function orderNumberFromQuery(query: string): number | null {
  const trimmed = query.trim().replace(/^#/, "").replace(/^ord-?/i, "");
  if (!/^\d{1,9}$/.test(trimmed)) return null;
  const value = Number(trimmed);
  return value > 0 ? value : null;
}
