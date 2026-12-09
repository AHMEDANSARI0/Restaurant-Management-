/**
 * Phase 53 (M4) — dish se station, station se screen.
 *
 * Kitchen, grill, fry, drinks, dessert: har station ki apni screen. Ticket us station
 * par jata hai jahan uski koi line banti hai — is liye ek order do screens par bhi
 * aa sakta hai (karahi grill par, naan tandoor/kitchen par).
 */

export const STATIONS = ["kitchen", "grill", "fry", "drinks", "dessert"] as const;
export type Station = (typeof STATIONS)[number];

export type StationFilter = Station | "all";

export function isStation(value: unknown): value is Station {
  return typeof value === "string" && (STATIONS as readonly string[]).includes(value);
}

export function stationForDish(station: string | null | undefined): Station {
  return isStation(station) ? station : "kitchen";
}

/** Ticket ke andar kaun kaun si stations hain (UI badge ke liye). */
export function stationsInLines(lines: readonly { station?: Station | null }[]): Station[] {
  const found = new Set<Station>();
  for (const line of lines) found.add(stationForDish(line.station ?? null));
  return STATIONS.filter((station) => found.has(station));
}

/**
 * Filter: "all" par sab, warna sirf wo ticket jiski koi line us station ki ho.
 * Station par filter karne ke baad ticket ki lines bhi usi station tak simat jati hain.
 */
export function filterTicketsForStation<T extends { lines: readonly { station?: Station | null }[] }>(
  tickets: readonly T[],
  filter: StationFilter,
): T[] {
  if (filter === "all") return [...tickets];
  const result: T[] = [];
  for (const ticket of tickets) {
    const lines = ticket.lines.filter((line) => stationForDish(line.station ?? null) === filter);
    if (lines.length > 0) result.push({ ...ticket, lines });
  }
  return result;
}

/** Har station par kitne tickets khare hain (tabs par count). */
export function stationCounts<T extends { lines: readonly { station?: Station | null }[] }>(
  tickets: readonly T[],
): Record<StationFilter, number> {
  const counts: Record<StationFilter, number> = {
    all: tickets.length,
    kitchen: 0,
    grill: 0,
    fry: 0,
    drinks: 0,
    dessert: 0,
  };
  for (const station of STATIONS) {
    counts[station] = filterTicketsForStation(tickets, station).length;
  }
  return counts;
}
