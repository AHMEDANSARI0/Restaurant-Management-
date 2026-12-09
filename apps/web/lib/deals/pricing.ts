/**
 * Phase 58 — deals: combo bundles aur happy hour (pure math).
 *
 * Rule (owner ka): **paisa server par**. Screen sirf dikhati hai; discount yahan
 * banta hai aur order ke POST par server isi function se dobara nikalta hai.
 *
 * Do qism:
 *   combo      — "2 zinger + 1 drink = Rs 950". Basket mein deal ke items hon to
 *                bundle ki qeemat lagti hai; bachat = items ki normal qeemat - deal price.
 *                Bundle ek dafa lagta hai per "set" (qty ke hisaab se).
 *   happy_hour — "Mon–Fri 3–6 baje 20% off in items". Sirf window ke andar.
 *
 * Bachat kabhi total se zyada nahi hoti (negative bill nahi).
 */

export type DealKind = "combo" | "happy_hour";

export type DealItem = { itemId: string; qty: number };

export type Deal = {
  id: string;
  name: string;
  kind: DealKind;
  priceMinor: number | null;
  percentBps: number | null;
  weekday: number | null;
  startsMinute: number | null;
  endsMinute: number | null;
  isActive: boolean;
  items: DealItem[];
};

export type CartLine = {
  itemId: string;
  qty: number;
  unitPriceMinor: number;
  /** Line par pehle se lagaya hua discount (coupon/manual) — uske upar nahi lagate. */
  discounted?: boolean;
};

export type DealResult = {
  dealId: string;
  dealName: string;
  kind: DealKind;
  /** Kitna discount lagega (paisa, >= 0). */
  discountMinor: number;
  /** Kis wajah se 0 hai (UI isi se "kyun nahi laga" batati hai). */
  reason:
    | "applied"
    | "not_in_window"
    | "items_missing"
    | "already_discounted"
    | "nothing_to_discount"
    | "inactive";
};

/** Minute-of-day aur weekday nikalo — timezone ke hisaab se. */
export function localClock(now: Date, timeZone: string): { weekday: number; minute: number } {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(now);

  const short = parts.find((p) => p.type === "weekday")?.value ?? "Sun";
  const hour = Number(parts.find((p) => p.type === "hour")?.value ?? "0");
  const minute = Number(parts.find((p) => p.type === "minute")?.value ?? "0");

  const days = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const weekday = Math.max(0, days.indexOf(short));

  return { weekday, minute: hour * 60 + minute };
}

/**
 * Window ke andar hai? Raat bhar wali window (22:00–02:00) bhi theek chalti hai:
 * `ends < starts` ka matlab window agle din tak jati hai.
 */
export function isInWindow(
  deal: Pick<Deal, "weekday" | "startsMinute" | "endsMinute">,
  clock: { weekday: number; minute: number },
): boolean {
  if (deal.weekday === null || deal.startsMinute === null || deal.endsMinute === null) return false;
  if (deal.startsMinute === deal.endsMinute) return false;

  const crossesMidnight = deal.endsMinute < deal.startsMinute;

  if (!crossesMidnight) {
    if (clock.weekday !== deal.weekday) return false;
    return clock.minute >= deal.startsMinute && clock.minute < deal.endsMinute;
  }

  // 22:00–02:00: aaj shaam ka hissa, ya kal subah ka hissa (kal = weekday+1)
  if (clock.weekday === deal.weekday && clock.minute >= deal.startsMinute) return true;
  const nextDay = (deal.weekday + 1) % 7;
  return clock.weekday === nextDay && clock.minute < deal.endsMinute;
}

/** Basket mein deal ke items kitne "sets" banate hain. */
export function dealSetCount(deal: Deal, lines: CartLine[]): number {
  if (deal.items.length === 0) return 0;

  const available = new Map<string, number>();
  for (const line of lines) {
    available.set(line.itemId, (available.get(line.itemId) ?? 0) + line.qty);
  }

  let sets = Infinity;
  for (const need of deal.items) {
    const have = available.get(need.itemId) ?? 0;
    sets = Math.min(sets, Math.floor(have / need.qty));
  }

  return Number.isFinite(sets) ? sets : 0;
}

/** Basket mein deal ke items ki normal qeemat (ek set). */
function setNormalPrice(deal: Deal, lines: CartLine[]): number {
  let total = 0;
  for (const need of deal.items) {
    const line = lines.find((l) => l.itemId === need.itemId);
    if (!line) return 0;
    total += line.unitPriceMinor * need.qty;
  }
  return total;
}

function cartTotal(lines: CartLine[]): number {
  return lines.reduce((sum, line) => sum + line.unitPriceMinor * Math.max(0, line.qty), 0);
}

/**
 * Ek deal evaluate karo. `now` aur `timeZone` window ke liye.
 * `cartLines` server ke priced lines hain (unit price server se, browser se nahi).
 */
export function evaluateDeal(input: {
  deal: Deal;
  lines: CartLine[];
  now: Date;
  timeZone: string;
}): DealResult {
  const { deal, lines } = input;
  const base = (reason: DealResult["reason"]): DealResult => ({
    dealId: deal.id,
    dealName: deal.name,
    kind: deal.kind,
    discountMinor: 0,
    reason,
  });

  if (!deal.isActive) return base("inactive");
  if (lines.some((line) => line.discounted)) return base("already_discounted");

  if (deal.kind === "happy_hour") {
    const clock = localClock(input.now, input.timeZone);
    if (!isInWindow(deal, clock)) return base("not_in_window");

    if (!deal.percentBps || deal.percentBps <= 0) return base("nothing_to_discount");

    const inDeal = lines.filter((line) =>
      deal.items.some((item) => item.itemId === line.itemId),
    );
    const pool = inDeal.length > 0 ? inDeal : lines;
    const poolMinor = cartTotal(pool);
    if (poolMinor <= 0) return base("nothing_to_discount");

    const discount = Math.floor((poolMinor * deal.percentBps) / 10_000);
    if (discount <= 0) return base("nothing_to_discount");

    return { ...base("applied"), discountMinor: Math.min(discount, cartTotal(lines)) };
  }

  // combo
  if (!deal.priceMinor || deal.priceMinor <= 0) return base("nothing_to_discount");

  const sets = dealSetCount(deal, lines);
  if (sets <= 0) return base("items_missing");

  const normal = setNormalPrice(deal, lines);
  const bundle = deal.priceMinor;
  if (normal <= bundle) return base("nothing_to_discount");

  const discount = Math.min((normal - bundle) * sets, cartTotal(lines));
  if (discount <= 0) return base("nothing_to_discount");

  return { ...base("applied"), discountMinor: discount };
}

/** Sab active deals mein se sab se bara discount (double discount na lage). */
export function bestDeal(input: {
  deals: Deal[];
  lines: CartLine[];
  now: Date;
  timeZone: string;
}): DealResult | null {
  const results = input.deals
    .map((deal) => evaluateDeal({ deal, lines: input.lines, now: input.now, timeZone: input.timeZone }))
    .filter((result) => result.discountMinor > 0)
    .sort((a, b) => b.discountMinor - a.discountMinor);

  return results[0] ?? null;
}

/** "2 Zinger + 1 Drink — Rs 950" (combo), "Happy hour 20% (15:00–18:00)". */
export function dealSummary(deal: Deal, formatMoney: (minor: number) => string): string {
  if (deal.kind === "combo") {
    const parts = deal.items.map((item) => `${item.qty}× ${item.itemId.slice(0, 4)}`).join(" + ");
    return `${parts || deal.name} — ${formatMoney(deal.priceMinor ?? 0)}`;
  }

  const percent = ((deal.percentBps ?? 0) / 100).toFixed(0);
  const from = minutesToClock(deal.startsMinute ?? 0);
  const to = minutesToClock(deal.endsMinute ?? 0);
  return `${percent}% off · ${from}–${to}`;
}

export function minutesToClock(minute: number): string {
  const m = Math.max(0, Math.min(1440, Math.trunc(minute)));
  const hh = String(Math.floor(m / 60)).padStart(2, "0");
  const mm = String(m % 60).padStart(2, "0");
  return `${hh}:${mm}`;
}

export function clockToMinutes(value: string): number | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(value.trim());
  if (!match) return null;
  const hh = Number(match[1]);
  const mm = Number(match[2]);
  if (hh > 24 || mm > 59) return null;
  return hh * 60 + mm;
}
