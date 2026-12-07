import { allocate, mulDivRound, percentOf, roundToNearest, sumMinor } from "@restaurant/money";
import type { BillingModifier, TaxMode, TaxRule } from "./index";

/**
 * Billing engine v2 — master prompt §5.1 ka fixed order of operations.
 *
 * v1 (`computeOrder`) waise hi rehta hai: purane orders apna snapshot rakhte hain aur dobara compute nahi hote.
 * v2 sirf naye orders par lagta hai aur har result `billingVersion: 2` ke sath aata hai.
 *
 * Sab kuch integer paisa + basis points. Koi float nahi.
 */

export const BILLING_VERSION = 2;

export type DealKind = "combo_fixed" | "buy_x_get_y" | "bundle_price" | "time_window";

const DEAL_PRECEDENCE: Record<DealKind, number> = {
  combo_fixed: 1,
  buy_x_get_y: 2,
  bundle_price: 3,
  time_window: 4,
};

export type DealWindow = {
  /** Branch ke local time mein minutes (0 = raat 12:00). */
  fromMinute: number;
  toMinute: number;
  /** 0 = Itwaar … 6 = Hafta. Khali/undefined = har din. */
  days?: readonly number[];
};

export type DealComponent = { itemId: string; quantityMilli: number };

export type DealInput = {
  id: string;
  name: string;
  kind: DealKind;
  components: readonly DealComponent[];
  /** combo_fixed / bundle_price / time_window ka target price (paisa). */
  priceMinor?: number;
  /** buy_x_get_y: kitni units muft. */
  freeQuantityMilli?: number;
  window?: DealWindow | null;
  orderTypes?: readonly OrderType[];
};

export type OrderType = "dine_in" | "takeaway" | "delivery" | "online";

export type DealContext = {
  orderType: OrderType;
  /** Branch ke local time ke minutes (0..1439) — time-window deals ke liye. */
  localMinute?: number;
  /** 0 = Itwaar … 6 = Hafta. */
  weekday?: number;
};

export type FeeInput = {
  id: string;
  name: string;
  amountMinor: number;
  tax?: TaxRule | null;
};

export type ServiceChargeConfig = {
  percentBps: number;
  /** Default `net_after_discount` (spec §5.1 step 6). */
  base?: "net_after_discount" | "subtotal";
  taxRate?: TaxRule | null;
  waived?: boolean;
};

export type BillingSettings = {
  taxComputation?: "per_line" | "per_invoice";
  serviceCharge?: ServiceChargeConfig | null;
  fees?: readonly FeeInput[];
  tipMinor?: number;
  /** 0 ya 1 = koi rounding nahi. Warna 100 (Rs 1), 500 (Rs 5), 1000 (Rs 10). */
  roundingUnitMinor?: number;
  /** Default `cash_only` — spec §5.1 step 10. */
  roundingScope?: "cash_only" | "all_tenders";
};

export type BillingLineInput2 = {
  itemId: string;
  name: string;
  unitPriceMinor: number;
  quantityMilli: number;
  modifiers?: readonly BillingModifier[];
  tax?: TaxRule | null;
  lineDiscountMinor?: number;
  notes?: string;
  /** Kaunsa menu category — deals category ke hisab se lag sakti hain (optional). */
  categoryId?: string | null;
};

export type BillingInput2 = {
  lines: readonly BillingLineInput2[];
  deals?: readonly DealInput[];
  dealContext?: DealContext;
  orderDiscountMinor?: number;
  settings?: BillingSettings;
};

export type LineResult = {
  itemId: string;
  name: string;
  unitPriceMinor: number;
  quantityMilli: number;
  modifiers: readonly BillingModifier[];
  tax: TaxRule | null;
  grossMinor: number;
  dealDiscountMinor: number;
  lineDiscountMinor: number;
  orderDiscountMinor: number;
  discountMinor: number;
  netMinor: number;
  serviceChargeMinor: number;
  taxMinor: number;
  totalMinor: number;
  consumedByDealIds: readonly string[];
};

export type DealApplication = {
  dealId: string;
  name: string;
  kind: DealKind;
  discountMinor: number;
  shares: readonly { itemId: string; amountMinor: number }[];
};

export type TaxBucketResult = {
  rateId: string;
  name: string;
  rateBps: number;
  mode: TaxMode;
  taxableBaseMinor: number;
  taxMinor: number;
};

export type FeeResult = {
  id: string;
  name: string;
  amountMinor: number;
  taxMinor: number;
  totalMinor: number;
};

export type StageTrace = { stage: string; amountMinor: number };

export type OrderTotals2 = {
  billingVersion: 2;
  lines: readonly LineResult[];
  deals: readonly DealApplication[];
  fees: readonly FeeResult[];
  subtotalMinor: number;
  dealDiscountMinor: number;
  lineDiscountMinor: number;
  orderDiscountMinor: number;
  discountMinor: number;
  serviceChargeMinor: number;
  serviceChargeTaxMinor: number;
  taxMinor: number;
  feeTaxMinor: number;
  feesMinor: number;
  tipMinor: number;
  roundingMinor: number;
  totalMinor: number;
  cashPayableMinor: number;
  nonCashPayableMinor: number;
  taxBreakdown: readonly TaxBucketResult[];
  stages: readonly StageTrace[];
  settings: Required<Pick<BillingSettings, "taxComputation" | "roundingUnitMinor" | "roundingScope">> & {
    serviceChargePercentBps: number;
    serviceChargeBase: "net_after_discount" | "subtotal";
    serviceChargeWaived: boolean;
    tipMinor: number;
    orderType: OrderType | null;
  };
};

export class BillingV2Error extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BillingV2Error";
  }
}

function assertInteger(value: number, label: string): void {
  if (!Number.isInteger(value)) throw new BillingV2Error(`${label} must be an integer in minor units`);
  if (!Number.isSafeInteger(value)) throw new BillingV2Error(`${label} is out of safe integer range`);
}

export function isWindowActive(window: DealWindow | null | undefined, context: DealContext | undefined): boolean {
  if (!window) return true;
  if (!context || context.localMinute === undefined) return false;
  if (window.days && window.days.length > 0) {
    if (context.weekday === undefined || !window.days.includes(context.weekday)) return false;
  }
  const minute = context.localMinute;
  const { fromMinute, toMinute } = window;
  if (fromMinute === toMinute) return true;
  if (fromMinute < toMinute) return minute >= fromMinute && minute < toMinute;
  return minute >= fromMinute || minute < toMinute;
}

function lineGross(line: BillingLineInput2): number {
  const modifiers = line.modifiers ?? [];
  const perUnit = sumMinor(modifiers.map((m) => m.priceDeltaMinor * m.quantity));
  const base = mulDivRound(line.unitPriceMinor, line.quantityMilli, 1000);
  const mods = mulDivRound(perUnit, line.quantityMilli, 1000);
  return base + mods;
}

function unitGross(line: BillingLineInput2): number {
  const modifiers = line.modifiers ?? [];
  const perUnit = sumMinor(modifiers.map((m) => m.priceDeltaMinor * m.quantity));
  return line.unitPriceMinor + perUnit;
}

type Candidate = {
  deal: DealInput;
  discountMinor: number;
  shares: { itemId: string; amountMinor: number }[];
  lineIndexes: number[];
};

function buildCandidate(
  deal: DealInput,
  lines: readonly BillingLineInput2[],
  gross: readonly number[],
  context: DealContext | undefined,
): Candidate | null {
  if (deal.orderTypes && deal.orderTypes.length > 0) {
    if (!context || !deal.orderTypes.includes(context.orderType)) return null;
  }
  if (!isWindowActive(deal.window, context)) return null;

  const lineIndexes: number[] = [];
  for (const component of deal.components) {
    const index = lines.findIndex((line, i) => line.itemId === component.itemId && (gross[i] ?? 0) > 0);
    if (index === -1) return null;
    lineIndexes.push(index);
  }

  const normalMinor = sumMinor(
    deal.components.map((component, i) => {
      const index = lineIndexes[i] ?? -1;
      const line = lines[index];
      if (!line) return 0;
      return mulDivRound(unitGross(line), component.quantityMilli, 1000);
    }),
  );

  let discountMinor = 0;
  if (deal.kind === "buy_x_get_y") {
    const freeMilli = deal.freeQuantityMilli ?? 0;
    if (freeMilli <= 0) return null;
    const cheapest = Math.min(
      ...deal.components.map((component, i) => {
        const index = lineIndexes[i] ?? -1;
        const line = lines[index];
        return line ? unitGross(line) : 0;
      }),
    );
    discountMinor = mulDivRound(cheapest, freeMilli, 1000);
  } else {
    if (deal.priceMinor === undefined) return null;
    discountMinor = normalMinor - deal.priceMinor;
  }

  if (discountMinor <= 0) return null;

  const weights = deal.components.map((component, i) => {
    const index = lineIndexes[i] ?? -1;
    const line = lines[index];
    return line ? mulDivRound(unitGross(line), component.quantityMilli, 1000) : 0;
  });
  const parts = allocate(discountMinor, weights);
  const shares = deal.components.map((component, i) => ({
    itemId: component.itemId,
    amountMinor: Math.min(parts[i] ?? 0, gross[lineIndexes[i] ?? -1] ?? 0),
  }));
  const trimmed = sumMinor(shares.map((s) => s.amountMinor));
  if (trimmed <= 0) return null;

  return { deal, discountMinor: trimmed, shares, lineIndexes: [...new Set(lineIndexes)] };
}

export function computeOrderV2(input: BillingInput2): OrderTotals2 {
  if (input.lines.length === 0) throw new BillingV2Error("an order needs at least one line");

  const settings = input.settings ?? {};
  const taxComputation = settings.taxComputation ?? "per_line";
  const roundingUnit = settings.roundingUnitMinor ?? 0;
  const roundingScope = settings.roundingScope ?? "cash_only";
  if (![0, 1, 5, 10, 100, 500, 1000].includes(roundingUnit)) {
    throw new BillingV2Error(`unsupported rounding unit: ${roundingUnit}`);
  }

  // 1. line gross
  const gross = input.lines.map((line) => {
    const value = lineGross(line);
    assertInteger(value, `line gross for ${line.name}`);
    if (value < 0) throw new BillingV2Error(`line ${line.name} has a negative gross amount`);
    return value;
  });

  // 2. deals (deterministic precedence, one line consumed by one deal)
  const candidates = (input.deals ?? [])
    .map((deal) => buildCandidate(deal, input.lines, gross, input.dealContext))
    .filter((candidate): candidate is Candidate => candidate !== null)
    .sort((a, b) => {
      const rank = DEAL_PRECEDENCE[a.deal.kind] - DEAL_PRECEDENCE[b.deal.kind];
      if (rank !== 0) return rank;
      if (b.discountMinor !== a.discountMinor) return b.discountMinor - a.discountMinor;
      return a.deal.id < b.deal.id ? -1 : a.deal.id > b.deal.id ? 1 : 0;
    });

  const consumed = new Set<number>();
  const appliedDeals: DealApplication[] = [];
  const dealDiscountByLine: number[] = input.lines.map(() => 0);
  const consumedDealsByLine: string[][] = input.lines.map(() => []);

  for (const candidate of candidates) {
    if (candidate.lineIndexes.some((index) => consumed.has(index))) continue;
    for (const index of candidate.lineIndexes) consumed.add(index);
    for (const share of candidate.shares) {
      const index = input.lines.findIndex((line) => line.itemId === share.itemId);
      if (index === -1) continue;
      dealDiscountByLine[index] = (dealDiscountByLine[index] ?? 0) + share.amountMinor;
      consumedDealsByLine[index]?.push(candidate.deal.id);
    }
    appliedDeals.push({
      dealId: candidate.deal.id,
      name: candidate.deal.name,
      kind: candidate.deal.kind,
      discountMinor: candidate.discountMinor,
      shares: candidate.shares,
    });
  }

  // 3. line discounts (never below zero)
  const lineDiscounts = input.lines.map((line, index) => {
    const requested = line.lineDiscountMinor ?? 0;
    if (!Number.isInteger(requested) || requested < 0) {
      throw new BillingV2Error(`line discount for ${line.name} must be a non-negative integer`);
    }
    const available = (gross[index] ?? 0) - (dealDiscountByLine[index] ?? 0);
    if (requested > available) {
      throw new BillingV2Error(`line discount for ${line.name} exceeds the line total`);
    }
    return requested;
  });

  // 4. order-level discount, largest remainder across eligible lines
  const orderDiscountRequested = input.orderDiscountMinor ?? 0;
  if (!Number.isInteger(orderDiscountRequested) || orderDiscountRequested < 0) {
    throw new BillingV2Error("order discount must be a non-negative integer");
  }
  const weights = gross.map((value, index) =>
    Math.max(value - (dealDiscountByLine[index] ?? 0) - (lineDiscounts[index] ?? 0), 0),
  );
  const available = sumMinor(weights);
  if (orderDiscountRequested > available) {
    throw new BillingV2Error(`order discount ${orderDiscountRequested} exceeds the discountable amount ${available}`);
  }
  const orderShares =
    orderDiscountRequested > 0 ? allocate(orderDiscountRequested, weights) : input.lines.map(() => 0);

  // 5. nets
  const nets = gross.map((value, index) =>
    Math.max(value - (dealDiscountByLine[index] ?? 0) - (lineDiscounts[index] ?? 0) - (orderShares[index] ?? 0), 0),
  );

  // 6. service charge, allocated per line
  const serviceChargeConfig = settings.serviceCharge ?? null;
  const serviceChargeWaived = serviceChargeConfig?.waived === true;
  const serviceChargePercentBps = serviceChargeConfig?.percentBps ?? 0;
  const serviceChargeBaseMode = serviceChargeConfig?.base ?? "net_after_discount";
  let serviceChargeMinor = 0;
  let serviceShares: number[] = input.lines.map(() => 0);

  if (serviceChargeConfig && !serviceChargeWaived && serviceChargePercentBps > 0) {
    const baseMinor = serviceChargeBaseMode === "subtotal" ? sumMinor(gross) : sumMinor(nets);
    serviceChargeMinor = percentOf(baseMinor, serviceChargePercentBps);
    if (serviceChargeMinor > 0) serviceShares = allocate(serviceChargeMinor, nets);
  }

  // 7. tax per line (or per invoice), inclusive/exclusive
  const taxBpsBuckets = new Map<string, TaxBucketResult>();
  const lineTax: number[] = input.lines.map(() => 0);
  let lineTaxTotal = 0;

  const taxBaseFor = (index: number): number => nets[index] ?? 0;

  if (taxComputation === "per_line") {
    input.lines.forEach((line, index) => {
      if (!line.tax || line.tax.rateBps <= 0) return;
      const base = taxBaseFor(index);
      const tax =
        line.tax.mode === "inclusive"
          ? mulDivRound(base, line.tax.rateBps, 10_000 + line.tax.rateBps)
          : percentOf(base, line.tax.rateBps);
      lineTax[index] = tax;
      lineTaxTotal += tax;
      const existing = taxBpsBuckets.get(line.tax.rateId);
      const taxableBase = line.tax.mode === "inclusive" ? base - tax : base;
      if (existing) {
        existing.taxableBaseMinor += taxableBase;
        existing.taxMinor += tax;
      } else {
        taxBpsBuckets.set(line.tax.rateId, {
          rateId: line.tax.rateId,
          name: line.tax.name,
          rateBps: line.tax.rateBps,
          mode: line.tax.mode,
          taxableBaseMinor: taxableBase,
          taxMinor: tax,
        });
      }
    });
  } else {
    const grouped = new Map<string, { rule: TaxRule; baseMinor: number }>();
    input.lines.forEach((line, index) => {
      if (!line.tax || line.tax.rateBps <= 0) return;
      const entry = grouped.get(line.tax.rateId);
      if (entry) entry.baseMinor += taxBaseFor(index);
      else grouped.set(line.tax.rateId, { rule: line.tax, baseMinor: taxBaseFor(index) });
    });
    for (const { rule, baseMinor } of grouped.values()) {
      const tax =
        rule.mode === "inclusive" ? mulDivRound(baseMinor, rule.rateBps, 10_000 + rule.rateBps) : percentOf(baseMinor, rule.rateBps);
      lineTaxTotal += tax;
      const taxableBase = rule.mode === "inclusive" ? baseMinor - tax : baseMinor;
      taxBpsBuckets.set(rule.rateId, {
        rateId: rule.rateId,
        name: rule.name,
        rateBps: rule.rateBps,
        mode: rule.mode,
        taxableBaseMinor: taxableBase,
        taxMinor: tax,
      });
    }
  }

  let serviceChargeTaxMinor = 0;
  const serviceTaxRule = serviceChargeConfig?.taxRate ?? null;
  if (serviceTaxRule && serviceTaxRule.rateBps > 0 && serviceChargeMinor > 0 && !serviceChargeWaived) {
    serviceChargeTaxMinor =
      serviceTaxRule.mode === "inclusive"
        ? mulDivRound(serviceChargeMinor, serviceTaxRule.rateBps, 10_000 + serviceTaxRule.rateBps)
        : percentOf(serviceChargeMinor, serviceTaxRule.rateBps);
    const existing = taxBpsBuckets.get(serviceTaxRule.rateId);
    const taxableBase =
      serviceTaxRule.mode === "inclusive" ? serviceChargeMinor - serviceChargeTaxMinor : serviceChargeMinor;
    if (existing) {
      existing.taxableBaseMinor += taxableBase;
      existing.taxMinor += serviceChargeTaxMinor;
    } else {
      taxBpsBuckets.set(serviceTaxRule.rateId, {
        rateId: serviceTaxRule.rateId,
        name: serviceTaxRule.name,
        rateBps: serviceTaxRule.rateBps,
        mode: serviceTaxRule.mode,
        taxableBaseMinor: taxableBase,
        taxMinor: serviceChargeTaxMinor,
      });
    }
  }

  // 8. fees (packaging / delivery) with their own tax treatment
  const fees: FeeResult[] = (settings.fees ?? []).map((fee) => {
    assertInteger(fee.amountMinor, `fee ${fee.name}`);
    if (fee.amountMinor < 0) throw new BillingV2Error(`fee ${fee.name} cannot be negative`);
    let taxMinor = 0;
    if (fee.tax && fee.tax.rateBps > 0 && fee.amountMinor > 0) {
      taxMinor =
        fee.tax.mode === "inclusive"
          ? mulDivRound(fee.amountMinor, fee.tax.rateBps, 10_000 + fee.tax.rateBps)
          : percentOf(fee.amountMinor, fee.tax.rateBps);
      const existing = taxBpsBuckets.get(fee.tax.rateId);
      const taxableBase = fee.tax.mode === "inclusive" ? fee.amountMinor - taxMinor : fee.amountMinor;
      if (existing) {
        existing.taxableBaseMinor += taxableBase;
        existing.taxMinor += taxMinor;
      } else {
        taxBpsBuckets.set(fee.tax.rateId, {
          rateId: fee.tax.rateId,
          name: fee.tax.name,
          rateBps: fee.tax.rateBps,
          mode: fee.tax.mode,
          taxableBaseMinor: taxableBase,
          taxMinor,
        });
      }
    }
    return {
      id: fee.id,
      name: fee.name,
      amountMinor: fee.amountMinor,
      taxMinor,
      totalMinor: fee.tax?.mode === "exclusive" ? fee.amountMinor + taxMinor : fee.amountMinor,
    };
  });

  const feesMinor = sumMinor(fees.map((fee) => fee.amountMinor));
  const feeTaxMinor = sumMinor(fees.map((fee) => fee.taxMinor));

  // 9. tip — after tax, never taxed, never discounted
  const tipMinor = settings.tipMinor ?? 0;
  if (!Number.isInteger(tipMinor) || tipMinor < 0) throw new BillingV2Error("tip must be a non-negative integer");

  // lines
  const lines: LineResult[] = input.lines.map((line, index) => {
    const grossMinor = gross[index] ?? 0;
    const dealDiscountMinor = dealDiscountByLine[index] ?? 0;
    const lineDiscountMinor = lineDiscounts[index] ?? 0;
    const orderDiscountMinor = orderShares[index] ?? 0;
    const discountMinor = dealDiscountMinor + lineDiscountMinor + orderDiscountMinor;
    const baseMinor = nets[index] ?? 0;
    const taxMinor = lineTax[index] ?? 0;
    // Inclusive: gross mein tax shamil hai, is liye net = gross - tax (spec §5.1 step 7).
    const netMinor = line.tax?.mode === "inclusive" ? baseMinor - taxMinor : baseMinor;
    const totalMinor = line.tax?.mode === "inclusive" ? baseMinor : baseMinor + taxMinor;
    return {
      itemId: line.itemId,
      name: line.name,
      unitPriceMinor: line.unitPriceMinor,
      quantityMilli: line.quantityMilli,
      modifiers: line.modifiers ?? [],
      tax: line.tax ?? null,
      grossMinor,
      dealDiscountMinor,
      lineDiscountMinor,
      orderDiscountMinor,
      discountMinor,
      netMinor,
      serviceChargeMinor: serviceShares[index] ?? 0,
      taxMinor,
      totalMinor,
      consumedByDealIds: consumedDealsByLine[index] ?? [],
    };
  });

  // `taxMinor` sirf lines ka tax hai; buckets mein service charge aur fees ka tax bhi shamil hai.
  const taxMinor = lineTaxTotal;
  const subtotalMinor = sumMinor(gross);
  const dealDiscountMinor = sumMinor(appliedDeals.map((deal) => deal.discountMinor));
  const lineDiscountTotal = sumMinor(lineDiscounts);
  const orderDiscountTotal = sumMinor(orderShares);

  const beforeRounding = sumMinor([
    ...lines.map((line) => line.totalMinor),
    serviceChargeMinor,
    serviceChargeTaxMinor,
    ...fees.map((fee) => fee.totalMinor),
    tipMinor,
  ]);

  // 10. cash rounding
  // Sirf cash-payable amount round hota hai; non-cash tender exact rehta hai (spec §5.1 step 10).
  const cashTarget = roundingUnit > 1 ? roundToNearest(beforeRounding, roundingUnit) : beforeRounding;
  const roundingMinor = cashTarget - beforeRounding;
  const cashPayableMinor = beforeRounding + roundingMinor;
  const nonCashPayableMinor = roundingScope === "cash_only" ? beforeRounding : cashPayableMinor;
  const totalMinor = nonCashPayableMinor;

  const stages: StageTrace[] = [
    { stage: "subtotal", amountMinor: subtotalMinor },
    { stage: "deal_discount", amountMinor: -dealDiscountMinor },
    { stage: "line_discount", amountMinor: -lineDiscountTotal },
    { stage: "order_discount", amountMinor: -orderDiscountTotal },
    { stage: "service_charge", amountMinor: serviceChargeMinor },
    { stage: "service_charge_tax", amountMinor: serviceChargeTaxMinor },
    { stage: "tax", amountMinor: taxMinor },
    { stage: "fees", amountMinor: feesMinor },
    { stage: "fee_tax", amountMinor: feeTaxMinor },
    { stage: "tip", amountMinor: tipMinor },
    { stage: "cash_rounding", amountMinor: roundingMinor },
  ];

  return {
    billingVersion: BILLING_VERSION,
    lines,
    deals: appliedDeals,
    fees,
    subtotalMinor,
    dealDiscountMinor,
    lineDiscountMinor: lineDiscountTotal,
    orderDiscountMinor: orderDiscountTotal,
    discountMinor: dealDiscountMinor + lineDiscountTotal + orderDiscountTotal,
    serviceChargeMinor,
    serviceChargeTaxMinor,
    taxMinor,
    feeTaxMinor,
    feesMinor,
    tipMinor,
    roundingMinor,
    totalMinor,
    cashPayableMinor,
    nonCashPayableMinor,
    taxBreakdown: [...taxBpsBuckets.values()],
    stages,
    settings: {
      taxComputation,
      roundingUnitMinor: roundingUnit,
      roundingScope,
      serviceChargePercentBps,
      serviceChargeBase: serviceChargeBaseMode,
      serviceChargeWaived,
      tipMinor,
      orderType: input.dealContext?.orderType ?? null,
    },
  };
}

/**
 * Invariant check — har jagah isi se guzarna chahiye (tests + server).
 * Kuch bhi na mile to BillingV2Error.
 */
export function assertTotalsConsistentV2(totals: OrderTotals2): void {
  const lineSum = sumMinor(totals.lines.map((line) => line.totalMinor));
  const recomputed = sumMinor([
    lineSum,
    totals.serviceChargeMinor,
    totals.serviceChargeTaxMinor,
    sumMinor(totals.fees.map((fee) => fee.totalMinor)),
    totals.tipMinor,
  ]);
  const rounded = recomputed + totals.roundingMinor;
  if (rounded !== totals.cashPayableMinor) {
    throw new BillingV2Error(`cash payable does not reconcile: ${rounded} vs ${totals.cashPayableMinor}`);
  }
  if (sumMinor(totals.deals.map((deal) => deal.discountMinor)) !== totals.dealDiscountMinor) {
    throw new BillingV2Error("deal discount does not reconcile");
  }
  for (const deal of totals.deals) {
    if (sumMinor(deal.shares.map((share) => share.amountMinor)) !== deal.discountMinor) {
      throw new BillingV2Error(`deal ${deal.dealId} shares do not sum to its discount`);
    }
  }
  const lineDealShare = sumMinor(totals.lines.map((line) => line.dealDiscountMinor));
  if (lineDealShare !== totals.dealDiscountMinor) {
    throw new BillingV2Error(`line deal shares ${lineDealShare} do not sum to ${totals.dealDiscountMinor}`);
  }
  const serviceShares = sumMinor(totals.lines.map((line) => line.serviceChargeMinor));
  if (serviceShares !== totals.serviceChargeMinor) {
    throw new BillingV2Error(`service charge shares ${serviceShares} do not sum to ${totals.serviceChargeMinor}`);
  }
  const orderShares = sumMinor(totals.lines.map((line) => line.orderDiscountMinor));
  if (orderShares !== totals.orderDiscountMinor) {
    throw new BillingV2Error("order discount shares do not sum to the order discount");
  }
  const taxSum = sumMinor(totals.taxBreakdown.map((bucket) => bucket.taxMinor));
  if (taxSum !== totals.taxMinor + totals.serviceChargeTaxMinor + totals.feeTaxMinor) {
    throw new BillingV2Error(`tax breakdown ${taxSum} does not reconcile with the tax components`);
  }
  for (const line of totals.lines) {
    if (line.netMinor < 0 || line.totalMinor < 0) throw new BillingV2Error(`line ${line.name} went negative`);
    if (line.discountMinor > line.grossMinor) throw new BillingV2Error(`line ${line.name} discount exceeds gross`);
  }
  if (totals.totalMinor < 0) throw new BillingV2Error("order total went negative");
  if (totals.cashPayableMinor < 0) throw new BillingV2Error("cash payable went negative");
}

/** Equal split — largest remainder, stable order (spec §5.2). */
export function splitEqual(totalMinor: number, parts: number): number[] {
  if (!Number.isInteger(parts) || parts <= 0) throw new BillingV2Error("parts must be a positive integer");
  return allocate(totalMinor, new Array<number>(parts).fill(1));
}

/**
 * Line ka proportional reversal (return / partial refund) — spec §5.2.
 * `remaining` qty ke hisab se har component share karta hai, aur refund + remaining = original.
 */
export type LineReversal = {
  grossMinor: number;
  discountMinor: number;
  netMinor: number;
  serviceChargeMinor: number;
  taxMinor: number;
  totalMinor: number;
};

export function reverseLineQuantity(line: LineResult, returnedQuantityMilli: number): LineReversal {
  if (!Number.isInteger(returnedQuantityMilli) || returnedQuantityMilli <= 0) {
    throw new BillingV2Error("returned quantity must be a positive integer (milli-units)");
  }
  if (returnedQuantityMilli > line.quantityMilli) {
    throw new BillingV2Error("returned quantity exceeds the line quantity");
  }
  const share = (amountMinor: number): number => {
    const exact = mulDivRound(amountMinor, returnedQuantityMilli, line.quantityMilli);
    return Math.min(Math.max(exact, 0), Math.abs(amountMinor));
  };
  const netMinor = share(line.netMinor);
  const taxMinor = share(line.taxMinor);
  return {
    grossMinor: share(line.grossMinor),
    discountMinor: share(line.discountMinor),
    netMinor,
    serviceChargeMinor: share(line.serviceChargeMinor),
    taxMinor,
    totalMinor: line.tax?.mode === "inclusive" ? netMinor : netMinor + taxMinor,
  };
}
