import { clampRange } from "@/lib/reports/format";
import { todayISO } from "@/lib/reports/access";

/**
 * Phase 55 — report ka date range (query param se), hamesha safe.
 * Ghalat ya ulta range aaye to aaj ka din, aur max 366 din.
 */
export type ReportRange = { from: string; to: string };

export function clampReportRange(from: string | null, to: string | null, maxDays = 366): ReportRange {
  const today = todayISO();
  return clampRange({ from: from ?? today, to: to ?? today }, today, maxDays);
}
