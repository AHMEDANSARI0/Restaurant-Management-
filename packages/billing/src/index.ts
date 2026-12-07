import { allocate, mulDivRound, percentOf, roundToNearest, sumMinor } from "@restaurant/money";

export type TaxMode = "inclusive" | "exclusive";

export type TaxRule = {
  rateId: string;
  name: string;
  rateBps: number;
  mode: TaxMode;
};

export type BillingModifier = {
  id?: string;
  name: string;
  priceDeltaMinor: number;
  quantity: number;
};

export type BillingLineInput = {
  itemId: string;
  name: string;
  unitPriceMinor: number;
  quantityMilli: number;
  modifiers?: readonly BillingModifier[];
  tax?: TaxRule | null;
  lineDiscountMinor?: number;
  notes?: string;
};

export type BillingLine = {
  itemId: string;
  name: string;
  unitPriceMinor: number;
  quantityMilli: number;
  modifiers: readonly BillingModifier[];
  tax: TaxRule | null;
  grossMinor: number;
  discountMinor: number;
  netMinor: number;
  taxMinor: number;
  totalMinor: number;
  notes?: string;
};

export type ServiceChargeInput = {
  percentBps: number;
  taxRate?: TaxRule | null;
};

export type BillingInput = {
  lines: readonly BillingLineInput[];
  orderDiscountMinor?: number;
  serviceCharge?: ServiceChargeInput | null;
  tipMinor?: number;
  roundingUnitMinor?: number;
};

export type TaxBucket = {
  rateId: string;
  name: string;
  rateBps: number;
  mode: TaxMode;
  taxableBaseMinor: number;
  taxMinor: number;
};

export type OrderTotals = {
  lines: readonly BillingLine[];
  subtotalMinor: number;
  discountMinor: number;
  serviceChargeMinor: number;
  serviceChargeTaxMinor: number;
  taxMinor: number;
  tipMinor: number;
  roundingMinor: number;
  totalMinor: number;
  taxBreakdown: readonly TaxBucket[];
};

export class BillingError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BillingError";
  }
}

function modifierTotalMinor(modifiers: readonly BillingModifier[], quantityMilli: number): number {
  const perUnit = sumMinor(modifiers.map((m) => m.priceDeltaMinor * m.quantity));
  return mulDivRound(perUnit, quantityMilli, 1000);
}

function taxPortion(grossMinor: number, rule: TaxRule): number {
  if (rule.rateBps <= 0) return 0;
  if (rule.mode === "inclusive") {
    return mulDivRound(grossMinor, rule.rateBps, 10_000 + rule.rateBps);
  }
  return percentOf(grossMinor, rule.rateBps);
}

export function computeOrder(input: BillingInput): OrderTotals {
  if (input.lines.length === 0) throw new BillingError("an order needs at least one line");

  const grossTotals: number[] = input.lines.map(
    (line) =>
      mulDivRound(line.unitPriceMinor, line.quantityMilli, 1000) +
      modifierTotalMinor(line.modifiers ?? [], line.quantityMilli),
  );

  for (const [index, gross] of grossTotals.entries()) {
    if (gross < 0) throw new BillingError(`line ${index} has a negative gross amount`);
  }

  const lineDiscounts = input.lines.map((line) => line.lineDiscountMinor ?? 0);
  if (lineDiscounts.some((d) => d < 0)) throw new BillingError("line discounts cannot be negative");

  const explicitLineDiscounts = sumMinor(lineDiscounts);
  const orderDiscount = input.orderDiscountMinor ?? 0;
  if (orderDiscount < 0) throw new BillingError("order discount cannot be negative");

  const grossSubtotal = sumMinor(grossTotals);
  const discountableSubtotal = sumMinor(grossTotals.map((g, i) => Math.max(g - (lineDiscounts[i] ?? 0), 0)));
  if (explicitLineDiscounts + orderDiscount > discountableSubtotal) {
    throw new BillingError("discounts exceed the order subtotal");
  }

  const distributed =
    orderDiscount > 0
      ? allocate(
          orderDiscount,
          grossTotals.map((g, i) => Math.max(g - (lineDiscounts[i] ?? 0), 0)),
        )
      : grossTotals.map(() => 0);

  const lines: BillingLine[] = input.lines.map((line, index) => {
    const gross: number = grossTotals[index] ?? 0;
    const lineDiscount = lineDiscounts[index] ?? 0;
    const orderShare = distributed[index] ?? 0;
    const discount = lineDiscount + orderShare;
    const afterDiscount = gross - discount;

    if (line.tax && line.tax.mode === "inclusive") {
      const tax = taxPortion(afterDiscount, line.tax);
      return {
        itemId: line.itemId,
        name: line.name,
        unitPriceMinor: line.unitPriceMinor,
        quantityMilli: line.quantityMilli,
        modifiers: line.modifiers ?? [],
        tax: line.tax ?? null,
        grossMinor: gross,
        discountMinor: discount,
        netMinor: afterDiscount - tax,
        taxMinor: tax,
        totalMinor: afterDiscount,
        notes: line.notes,
      };
    }

    const tax = line.tax ? taxPortion(afterDiscount, line.tax) : 0;
    return {
      itemId: line.itemId,
      name: line.name,
      unitPriceMinor: line.unitPriceMinor,
      quantityMilli: line.quantityMilli,
      modifiers: line.modifiers ?? [],
      tax: line.tax ?? null,
      grossMinor: gross,
      discountMinor: discount,
      netMinor: afterDiscount,
      taxMinor: tax,
      totalMinor: afterDiscount + tax,
      notes: line.notes,
    };
  });

  const buckets = new Map<string, TaxBucket>();
  for (const line of lines) {
    if (!line.tax || line.tax.rateBps <= 0) continue;
    const existing = buckets.get(line.tax.rateId);
    const base = line.tax.mode === "inclusive" ? line.totalMinor - line.taxMinor : line.netMinor;
    if (existing) {
      existing.taxableBaseMinor += base;
      existing.taxMinor += line.taxMinor;
    } else {
      buckets.set(line.tax.rateId, {
        rateId: line.tax.rateId,
        name: line.tax.name,
        rateBps: line.tax.rateBps,
        mode: line.tax.mode,
        taxableBaseMinor: base,
        taxMinor: line.taxMinor,
      });
    }
  }

  const serviceCharge = input.serviceCharge;
  let serviceChargeMinor = 0;
  let serviceChargeTaxMinor = 0;

  if (serviceCharge && serviceCharge.percentBps > 0) {
    const base = sumMinor(lines.map((l) => l.netMinor));
    const charge = percentOf(base, serviceCharge.percentBps);
    const rule = serviceCharge.taxRate;
    if (rule && rule.rateBps > 0) {
      const tax = taxPortion(charge, rule);
      serviceChargeTaxMinor = tax;
      serviceChargeMinor = rule.mode === "inclusive" ? charge : charge;
      const bucket = buckets.get(rule.rateId);
      const taxableBase = rule.mode === "inclusive" ? charge - tax : charge;
      if (bucket) {
        bucket.taxableBaseMinor += taxableBase;
        bucket.taxMinor += tax;
      } else {
        buckets.set(rule.rateId, {
          rateId: rule.rateId,
          name: rule.name,
          rateBps: rule.rateBps,
          mode: rule.mode,
          taxableBaseMinor: taxableBase,
          taxMinor: tax,
        });
      }
    } else {
      serviceChargeMinor = charge;
    }
  }

  const tipMinor = input.tipMinor ?? 0;
  if (tipMinor < 0) throw new BillingError("tip cannot be negative");

  const taxMinor = sumMinor([...buckets.values()].map((b) => b.taxMinor));
  const preRounding = sumMinor([
    ...lines.map((l) => l.totalMinor),
    serviceChargeMinor,
    serviceChargeTaxMinor,
    tipMinor,
  ]);

  const roundingUnit = input.roundingUnitMinor ?? 1;
  const roundingMinor = roundToNearest(preRounding, roundingUnit) - preRounding;

  const subtotalMinor = grossSubtotal;

  return {
    lines,
    subtotalMinor,
    discountMinor: explicitLineDiscounts + orderDiscount,
    serviceChargeMinor,
    serviceChargeTaxMinor,
    taxMinor,
    tipMinor,
    roundingMinor,
    totalMinor: preRounding + roundingMinor,
    taxBreakdown: [...buckets.values()],
  };
}

export function assertTotalsConsistent(totals: OrderTotals): void {
  const recomputed = sumMinor([
    ...totals.lines.map((l) => l.totalMinor),
    totals.serviceChargeMinor,
    totals.serviceChargeTaxMinor,
    totals.tipMinor,
    totals.roundingMinor,
  ]);
  if (recomputed !== totals.totalMinor) {
    throw new BillingError(`totals do not reconcile: ${recomputed} vs ${totals.totalMinor}`);
  }
  const taxSum = sumMinor(totals.taxBreakdown.map((b) => b.taxMinor));
  if (taxSum !== totals.taxMinor) {
    throw new BillingError(`tax breakdown does not reconcile: ${taxSum} vs ${totals.taxMinor}`);
  }
}

export * from "./v2";
