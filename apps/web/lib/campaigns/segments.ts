/** Phase 15 — audiences (segments) jo campaigns mein use hote hain. */

import type { Translate } from "@/lib/i18n";

export type CampaignAudience = "all" | "new" | "repeat" | "lapsed" | "high_value";

export const AUDIENCES: CampaignAudience[] = ["all", "new", "repeat", "lapsed", "high_value"];

export function isCampaignAudience(value: string): value is CampaignAudience {
  return (AUDIENCES as string[]).includes(value);
}

const LABELS: Record<CampaignAudience, string> = {
  all: "Sab customers",
  new: "Naye customers (1 order)",
  repeat: "Repeat customers",
  lapsed: "Lapsed (30 din se nahi aaye)",
  high_value: "High value (gold)",
};

const HINTS: Record<CampaignAudience, string> = {
  all: "Poori list — sabse zyada reach, magar sabse zyada kharcha.",
  new: "Pehli dafa aaye — inko dobara laane ka mauqa sabse zyada.",
  repeat: "2+ orders — loyal log, inhe naya item try karwayen.",
  lapsed: "30 din se zyada ho gaye — win-back offer (sabse zyada faida).",
  high_value: "Gold tier — premium items aur early access.",
};

export function audienceLabel(audience: string, tr: Translate): string {
  return tr(LABELS[audience as CampaignAudience] ?? audience);
}

export function audienceHint(audience: string, tr: Translate): string {
  return tr(HINTS[audience as CampaignAudience] ?? "");
}

export type AudienceCounts = Record<CampaignAudience, { total: number; optedIn: number }>;

type AudienceCountsRow = Record<string, { total?: number | string; opted_in?: number | string }>;

export function parseAudienceCounts(raw: unknown): AudienceCounts {
  const row = (raw ?? {}) as AudienceCountsRow;
  const out = {} as AudienceCounts;
  for (const audience of AUDIENCES) {
    const entry = row[audience] ?? {};
    out[audience] = {
      total: Number(entry.total ?? 0),
      optedIn: Number(entry.opted_in ?? 0),
    };
  }
  return out;
}
