import { computeOrder, type BillingLineInput, type OrderTotals, type TaxRule } from "@restaurant/billing";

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

export function priceCart(cart: readonly CartLine[], context: PricingContext): OrderTotals {
  const lines = buildBillingInput(cart, context);
  return computeOrder({
    lines,
    orderDiscountMinor: context.orderDiscountMinor ?? 0,
    serviceCharge:
      context.serviceChargePercentBps && context.serviceChargePercentBps > 0
        ? {
            percentBps: context.serviceChargePercentBps,
            taxRate: context.serviceChargeTaxRule ?? null,
          }
        : null,
    tipMinor: context.tipMinor ?? 0,
    roundingUnitMinor: context.roundingUnitMinor ?? 1,
  });
}
