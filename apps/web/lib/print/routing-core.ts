/**
 * Phase 58 — printer routing (pure).
 *
 * Masla: pehle har print ek hi printer par jata tha (`PRINT_PRINTER` env) aur KOT
 * bhi wahi se nikalta tha jo bill deta hai. Asli dhaba/restaurant mein:
 *   - bill counter ke printer par
 *   - kitchen ka KOT kitchen ke printer par
 *   - bar ka KOT bar ke printer par
 *   - aur agar printer zinda na ho to **fallback** printer par
 *   - agar KDS down ho to KOT khud print ho jaye (warna order gum)
 *
 * Yahan sirf faisla hota hai (koi I/O nahi); bytes bhejna route/agent ka kaam hai.
 */

export type PrinterKind = "escpos" | "label" | "browser";
export type PaperSize = "58mm" | "80mm" | "label40x30";
export type PrinterCharset = "pc437" | "pc864";

export type PrinterRow = {
  id: string;
  name: string;
  kind: PrinterKind;
  target: string;
  paper: PaperSize;
  charset: PrinterCharset;
  isActive: boolean;
};

export type PrintRouteRow = {
  station: string;
  printerId: string;
  fallbackPrinterId: string | null;
  printWhenKdsDown: boolean;
  priority: number;
};

export type PrintJobKind = "receipt" | "kot" | "label";

export type RouteDecision = {
  printer: PrinterRow | null;
  /** Kaun sa station use hua — audit/log ke liye. */
  station: string;
  /** fallback use hua? (asli printer offline tha) */
  usedFallback: boolean;
  /** KDS down tha aur isi wajah se route bana. */
  becauseKdsDown: boolean;
  reason:
    | "routed"
    | "fallback"
    | "default_printer"
    | "no_printer"
    | "kds_down_not_allowed";
};

const RECEIPT_STATIONS = ["receipt", "cash", "counter"];

/**
 * Job ka station: receipt hamesha counter par, KOT apne station (kitchen/bar) par.
 * Station na mila to 'kitchen' default — KOT kabhi counter par nahi jata.
 */
export function stationForJob(kind: PrintJobKind, station?: string | null): string {
  if (kind === "label") return (station ?? "label").toLowerCase();
  if (kind === "receipt") return "receipt";
  return (station ?? "kitchen").toLowerCase();
}

export function isReceiptStation(station: string): boolean {
  return RECEIPT_STATIONS.includes(station.toLowerCase());
}

/**
 * Route chunna.
 * Tarteeb: exact station -> walay stations (receipt/cash/counter ek hi hain) ->
 * `'kot'` generic route -> `'default'` route. Fallback printer sirf tab jab asli
 * printer list mein na ho ya inactive ho — yani "printer band hai" ka matlab yahan
 * "profile inactive" hai. (Network failure route ke baad agent batata hai, aur
 * queue dobara fallback par bhejti hai.)
 */
export function resolvePrintRoute(input: {
  kind: PrintJobKind;
  station?: string | null;
  kdsDown?: boolean;
  printers: PrinterRow[];
  routes: PrintRouteRow[];
}): RouteDecision {
  const station = stationForJob(input.kind, input.station);
  const byId = new Map(input.printers.filter((p) => p.isActive).map((p) => [p.id, p]));

  const candidates = input.routes
    .slice()
    .sort((a, b) => a.priority - b.priority)
    .filter((route) => {
      const s = route.station.toLowerCase();
      if (s === station) return true;
      if (isReceiptStation(station) && isReceiptStation(s)) return true;
      if (input.kind === "kot" && station !== "receipt" && s === "kot") return true;
      return s === "default";
    });

  const primary = candidates.find((route) => byId.has(route.printerId));

  if (primary) {
    return {
      printer: byId.get(primary.printerId) ?? null,
      station,
      usedFallback: false,
      becauseKdsDown: Boolean(input.kdsDown && primary.printWhenKdsDown),
      reason: "routed",
    };
  }

  // Primary printer inactive/ghayab — fallback dekhein.
  for (const route of candidates) {
    if (route.fallbackPrinterId && byId.has(route.fallbackPrinterId)) {
      return {
        printer: byId.get(route.fallbackPrinterId) ?? null,
        station,
        usedFallback: true,
        becauseKdsDown: false,
        reason: "fallback",
      };
    }
  }

  // Koi route nahi: pehla active printer jiski paper is job ke liye theek ho.
  const fallbackPrinter =
    input.printers.find((p) => p.isActive && (input.kind === "receipt" ? p.kind !== "label" : true)) ?? null;

  if (fallbackPrinter) {
    return {
      printer: fallbackPrinter,
      station,
      usedFallback: false,
      becauseKdsDown: false,
      reason: "default_printer",
    };
  }

  return {
    printer: null,
    station,
    usedFallback: false,
    becauseKdsDown: Boolean(input.kdsDown),
    reason: "no_printer",
  };
}

/**
 * KDS down hone par KOT khud print hoga ya nahi.
 * Rule: route par `printWhenKdsDown` ho **aur** tenant setting `print_kds_down_auto` on ho.
 */
export function shouldAutoPrintWhenKdsDown(input: {
  kdsDown: boolean;
  tenantAuto: boolean;
  routes: PrintRouteRow[];
  station?: string | null;
}): boolean {
  if (!input.kdsDown || !input.tenantAuto) return false;
  const station = (input.station ?? "kitchen").toLowerCase();
  return input.routes.some(
    (route) => route.printWhenKdsDown && (route.station.toLowerCase() === station || route.station.toLowerCase() === "kot"),
  );
}

/** Label chip: "Kitchen → KITCHEN-1 (80mm)" — settings screen par. */
export function routeLabel(route: PrintRouteRow, printers: PrinterRow[]): string {
  const printer = printers.find((p) => p.id === route.printerId);
  const fallback = route.fallbackPrinterId
    ? printers.find((p) => p.id === route.fallbackPrinterId)
    : null;

  const head = `${route.station} → ${printer?.name ?? "?"}`;
  const paper = printer ? ` (${printer.paper})` : "";
  const tail = fallback ? ` · fallback: ${fallback.name}` : "";
  return `${head}${paper}${tail}`;
}

/** Duplicate routes: ek station ka ek hi route (priority ke hisaab se pehla). */
export function dedupeRoutes(routes: PrintRouteRow[]): PrintRouteRow[] {
  const seen = new Set<string>();
  const out: PrintRouteRow[] = [];

  for (const route of routes.slice().sort((a, b) => a.priority - b.priority)) {
    const key = route.station.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(route);
  }

  return out;
}

/**
 * Printer health ka faisla: agent "offline" bole to route ka fallback istemal ho.
 * (queue-core isi ko dobara bhejne ke liye use karta hai.)
 */
export function nextAttemptPrinter(input: {
  decision: RouteDecision;
  printers: PrinterRow[];
  routes: PrintRouteRow[];
}): PrinterRow | null {
  if (!input.decision.usedFallback) {
    const route = input.routes.find(
      (r) => r.station.toLowerCase() === input.decision.station.toLowerCase(),
    );
    if (route?.fallbackPrinterId) {
      const fallback = input.printers.find((p) => p.id === route.fallbackPrinterId && p.isActive);
      if (fallback) return fallback;
    }
  }
  return null;
}

/** ESC/POS init + codepage bytes — Urdu receipt ke liye pc864. */
export function charsetBytes(charset: PrinterCharset): number[] {
  const ESC = 27;
  // PC864 = Arabic; PC437 = Latin. Printer firmware in dono ko support karta hai.
  return charset === "pc864" ? [ESC, 116, 22] : [ESC, 116, 0];
}
