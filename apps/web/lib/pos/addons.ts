export const MAX_ADDON_ROUND = 99;

export type RoundLike = {
  status: string;
  totalMinor: number;
  paidMinor: number;
};

export type RoundRow = RoundLike & {
  orderId: string;
  orderNumber: number;
  addonRound: number;
  addonOf: string | null;
  settled: boolean;
  createdAt: string;
};

export function isSettled(round: RoundLike): boolean {
  if (round.status === "voided") return false;
  return round.paidMinor >= round.totalMinor;
}

export function nextRound(current: number): number {
  return Math.min(MAX_ADDON_ROUND, Math.max(1, Math.round(current)) + 1);
}

export function roundLabel(round: number): string {
  return `Round ${Math.max(1, Math.round(round))}`;
}

export function roundShort(round: number): string {
  return `R${Math.max(1, Math.round(round))}`;
}

export function latestRound(rounds: readonly RoundRow[]): RoundRow | null {
  if (rounds.length === 0) return null;

  return [...rounds].sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
}

export function unsettledRounds(rounds: readonly RoundRow[]): RoundRow[] {
  return rounds.filter((round) => !isSettled(round));
}

export function canStartAddon(rounds: readonly RoundRow[]): boolean {
  if (rounds.length === 0) return false;
  return unsettledRounds(rounds).length === 0;
}

export function addonParent(rounds: readonly RoundRow[]): RoundRow | null {
  return canStartAddon(rounds) ? latestRound(rounds) : null;
}

export function roundsTotals(rounds: readonly RoundRow[]): {
  rounds: number;
  totalMinor: number;
  paidMinor: number;
  dueMinor: number;
  lastRound: number;
} {
  const live = rounds.filter((round) => round.status !== "voided");
  const totalMinor = live.reduce((sum, round) => sum + round.totalMinor, 0);
  const paidMinor = live.reduce((sum, round) => sum + round.paidMinor, 0);

  return {
    rounds: live.length,
    totalMinor,
    paidMinor,
    dueMinor: Math.max(0, totalMinor - paidMinor),
    lastRound: live.reduce((highest, round) => Math.max(highest, round.addonRound), 1),
  };
}

export function addonChain(rounds: readonly RoundRow[]): RoundRow[] {
  return [...rounds]
    .filter((round) => round.status !== "voided")
    .sort((a, b) => a.addonRound - b.addonRound || a.createdAt.localeCompare(b.createdAt));
}

export function addonHintKey(error: string): string {
  switch (error) {
    case "not_settled":
      return "The previous round is not settled yet";
    case "no_previous":
      return "There is no previous order on this table";
    case "table_not_found":
      return "That table does not exist";
    case "already_addon":
      return "This order is already an add-on";
    case "wrong_table":
      return "An add-on must stay on the same table";
    default:
      return "The add-on round could not be started";
  }
}
