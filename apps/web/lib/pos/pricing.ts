import {
  computeOrderV2,
  type BillingLineInput,
  type BillingLineInput2,
  type BillingSettings,
  type OrderTotals,
  type OrderTotals2,
  type TaxRule,
} from "@restaurant/billing";

export type MenuPricingRow = {
  itemId: string;
  name: string;
  basePriceMinor: number;
  taxRateId: string | null;
  taxName: string | null;
  taxRateBps: number | null;
  taxInclusive: boolean;
};

export type CartModifier = {
  optionId: string;
  name: string;
  priceDeltaMinor: number;
  quantity: number;
};

export type CartLine = {
  lineId: string;
  itemId: string;
  quantityMilli: number;
  modifiers: CartModifier[];
  lineDiscountMinor?: number;
};

export type PricingContext = {
  menu: ReadonlyMap<string, MenuPricingRow>;
  orderDiscountMinor?: number;
  serviceChargePercentBps?: number;
  serviceChargeTaxRule?: TaxRule | null;
  tipMinor?: number;
  roundingUnitMinor?: number;
};

export class PricingError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PricingError";
  }
}

function taxRuleFor(row: MenuPricingRow): TaxRule | null {
  if (!row.taxRateId || row.taxRateBps === null || !row.taxName) return null;
  return {
    rateId: row.taxRateId,
    name: row.taxName,
    rateBps: row.taxRateBps,
    mode: row.taxInclusive ? "inclusive" : "exclusive",
  };
}

export function buildBillingInput(cart: readonly CartLine[], context: PricingContext): BillingLineInput[] {
  if (cart.length === 0) throw new PricingError("cart is empty");

  return cart.map((line) => {
    const row = context.menu.get(line.itemId);
    if (!row) throw new PricingError(`unknown menu item: ${line.itemId}`);
    if (!Number.isInteger(line.quantityMilli) || line.quantityMilli <= 0) {
      throw new PricingError(`invalid quantity for ${row.name}`);
    }

    return {
      itemId: line.itemId,
      name: row.name,
      unitPriceMinor: row.basePriceMinor,
      quantityMilli: line.quantityMilli,
      modifiers: line.modifiers.map((m) => ({
        id: m.optionId,
        name: m.name,
        priceDeltaMinor: m.priceDeltaMinor,
        quantity: m.quantity,
      })),
      tax: taxRuleFor(row),
      lineDiscountMinor: line.lineDiscountMinor ?? 0,
    };
  });
}

/** v2 engine ke settings — server route aur POS terminal dono yehi banate hain (client == server). */
export function billingSettingsFor(context: PricingContext): BillingSettings {
  return {
    serviceCharge:
      context.serviceChargePercentBps && context.serviceChargePercentBps > 0
        ? { percentBps: context.serviceChargePercentBps, taxRate: context.serviceChargeTaxRule ?? null }
        : null,
    tipMinor: context.tipMinor ?? 0,
    roundingUnitMinor: context.roundingUnitMinor ?? 1,
  };
}

/**
 * v2 result ka "legacy view" — purana payload/screens waise hi kaam karte rehte hain.
 * `totalMinor` woh raqam hai jo customer deta hai (cash par rounded), kyunke POS wahi collect karta hai;
 * v2 ka poora breakdown `priceCartV2` se milta hai.
 */
export function toOrderTotals(totals: OrderTotals2): OrderTotals {
  return {
    lines: totals.lines.map((line) => ({
      itemId: line.itemId,
      name: line.name,
      unitPriceMinor: line.unitPriceMinor,
      quantityMilli: line.quantityMilli,
      modifiers: line.modifiers,
      tax: line.tax,
      grossMinor: line.grossMinor,
      discountMinor: line.discountMinor,
      netMinor: line.netMinor,
      taxMinor: line.taxMinor,
      totalMinor: line.totalMinor,
    })),
    subtotalMinor: totals.subtotalMinor,
    discountMinor: totals.discountMinor,
    serviceChargeMinor: totals.serviceChargeMinor,
    serviceChargeTaxMinor: totals.serviceChargeTaxMinor,
    taxMinor: totals.taxMinor + totals.feeTaxMinor,
    tipMinor: totals.tipMinor,
    roundingMinor: totals.roundingMinor,
    totalMinor: totals.cashPayableMinor,
    taxBreakdown: totals.taxBreakdown,
  };
}

export function priceCartV2(cart: readonly CartLine[], context: PricingContext): OrderTotals2 {
  const lines = buildBillingInput(cart, context);
  return computeOrderV2({
    lines,
    orderDiscountMinor: context.orderDiscountMinor ?? 0,
    settings: billingSettingsFor(context),
  });
}

export function priceCart(cart: readonly CartLine[], context: PricingContext): OrderTotals {
  return toOrderTotals(priceCartV2(cart, context));
}

/** POS terminal ke liye: pehle se bane lines par hisaab (wahi engine). */
export function priceLines(lines: readonly BillingLineInput2[], context: PricingContext): OrderTotals {
  return toOrderTotals(
    computeOrderV2({
      lines,
      orderDiscountMinor: context.orderDiscountMinor ?? 0,
      settings: billingSettingsFor(context),
    }),
  );
}
