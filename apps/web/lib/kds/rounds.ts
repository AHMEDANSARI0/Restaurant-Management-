/**
 * Phase 56 — KDS par round grouping.
 *
 * Ek table ka khana aksar rounds mein jata hai: pehle karahi/naan, phir chai,
 * phir mithai. Phase 53 tak KDS ek hi ticket par sab kuch ek sath dikhata tha —
 * kitchen ko pata hi nahi chalta tha ke chai "ab" banani hai ya 10 minute baad.
 *
 * Ye file lines ko round ke hisaab se baantti hai. Paisa/matn kuch nahi banata.
 */

export type RoundLine = {
  /** 1 = pehla round. Pata na ho to 1. */
  sentRound?: number | null;
  quantityMilli: number;
};

export type RoundGroup<T extends RoundLine> = {
  round: number;
  lines: T[];
  quantityMilli: number;
  /** Sab se aakhri round (abhi kitchen ko yehi banana hai). */
  isCurrent: boolean;
};

export function roundOf(line: RoundLine): number {
  const value = line.sentRound ?? 1;
  return Number.isFinite(value) && value >= 1 ? Math.trunc(value) : 1;
}

/** Lines ko round ke hisaab se group karta hai (round badhte hue). */
export function groupByRound<T extends RoundLine>(lines: readonly T[]): RoundGroup<T>[] {
  const buckets = new Map<number, T[]>();
  for (const line of lines) {
    const round = roundOf(line);
    const bucket = buckets.get(round);
    if (bucket) bucket.push(line);
    else buckets.set(round, [line]);
  }

  const rounds = [...buckets.keys()].sort((a, b) => a - b);
  const last = rounds.length > 0 ? rounds[rounds.length - 1] : 0;

  return rounds.map((round) => {
    const items = buckets.get(round) ?? [];
    return {
      round,
      lines: items,
      quantityMilli: items.reduce((sum, line) => sum + Math.trunc(line.quantityMilli || 0), 0),
      isCurrent: round === last,
    };
  });
}

/** Kitne rounds hain (1 se kam kabhi nahi agar lines hain). */
export function roundCount(lines: readonly RoundLine[]): number {
  if (lines.length === 0) return 0;
  return Math.max(...lines.map(roundOf));
}

/** Sirf aakhri (current) round ki lines — "ab yeh banao". */
export function currentRoundLines<T extends RoundLine>(lines: readonly T[]): T[] {
  const groups = groupByRound(lines);
  return groups.length === 0 ? [] : groups[groups.length - 1].lines;
}

/** Label code — UI `tr()` se translate karta hai (Roman Urdu hardcode nahi). */
export function roundLabel(group: RoundGroup<RoundLine>): string {
  return group.isCurrent ? "Round {n} · now".replace("{n}", String(group.round)) : "Round {n}".replace("{n}", String(group.round));
}
