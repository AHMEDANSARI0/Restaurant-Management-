import { readFile } from "node:fs/promises";
import { join } from "node:path";

/**
 * Phase 37 — backup ki halat (dashboard card).
 *
 * `scripts/backup-daily.mjs` jab chalta hai to `backups/index.json` likhta hai.
 * App usi file ko padhti hai — koi naya table nahi, koi query nahi: jo machine
 * par hai wahi sach hai.
 */

export type BackupRun = {
  stamp: string;
  archive: string;
  rows: number;
  tables: number;
  bytes: number;
  uploaded: boolean;
  uploadError?: string | null;
  at: string;
};

export type BackupStatus = {
  /** Kabhi backup hua hi nahi. */
  never: boolean;
  last: BackupRun | null;
  /** Aakhri backup kitne ghante pehle. */
  hoursAgo: number | null;
  /** 36 ghante se purana = dhyan dein. */
  stale: boolean;
  totalRuns: number;
  cloudOk: boolean;
};

export function backupDir(): string {
  return process.env.BACKUP_DIR ?? join(process.cwd(), "..", "..", "backups");
}

/** index.json se halat — file na mile to "never" (crash nahi). */
export async function loadBackupStatus(now: Date = new Date()): Promise<BackupStatus> {
  let runs: BackupRun[] = [];

  try {
    const text = await readFile(join(backupDir(), "index.json"), "utf8");
    const parsed = JSON.parse(text) as { runs?: BackupRun[] };
    runs = Array.isArray(parsed.runs) ? parsed.runs : [];
  } catch {
    return { never: true, last: null, hoursAgo: null, stale: true, totalRuns: 0, cloudOk: false };
  }

  const last = runs.length > 0 ? runs[runs.length - 1] : null;
  const stamp = last ? new Date(last.at ?? last.stamp) : null;
  const hoursAgo =
    stamp && !Number.isNaN(stamp.getTime())
      ? Math.round(((now.getTime() - stamp.getTime()) / 3_600_000) * 10) / 10
      : null;

  return {
    never: runs.length === 0,
    last,
    hoursAgo,
    stale: hoursAgo === null ? true : hoursAgo > 36,
    totalRuns: runs.length,
    cloudOk: Boolean(last?.uploaded),
  };
}

/** "3.5 ghante pehle" jaisa saaf text (card ke liye). */
export function agoText(hours: number | null): string {
  if (hours === null) return "—";
  if (hours < 1) return "now";
  if (hours < 24) return `${Math.round(hours)}h`;
  return `${Math.round(hours / 24)}d`;
}
