import Decimal from "decimal.js";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { computeOrderV2, type TaxRule } from "@restaurant/billing";

/**
 * Master prompt §5.4 — independent reference oracle.
 *
 * Yeh doosri implementation sirf Decimal arithmetic se likhi gayi hai (packages/billing se kuch share nahi karti:
 * na `allocate`, na `mulDivRound`, na `percentOf`). Randomized carts par har paisa match karna chahiye.
 *
 * Scope: lines (modifiers ke baghair), order discount, service charge, exclusive/inclusive tax per line,
 * cash rounding — yani woh raasta jahan hal chalne wala paisa sab se zyada hai.
 */
Decimal.set({ rounding: Decimal.ROUND_HALF_UP, precision: 40 });

const RUNS = Number(process.env.BILLING_ORACLE_RUNS ?? (process.env.CI ? 100_000 : 2_000));

type OracleLine = { unitPriceMinor: number; quantityMilli: number; rateBps: number; inclusive: boolean };

type OracleInput = {
  lines: OracleLine[];
  orderDiscountBps: number;
  serviceChargeBps: number;
  roundingUnitMinor: number;
};

function roundToInteger(value: Decimal): number {
  return value.toDecimalPlaces(0, Decimal.ROUND_HALF_UP).toNumber();
}

/** Largest-remainder allocation, dobara likhi gayi (Decimal fractions par). */
function spread(totalMinor: number, weights: number[]): number[] {
  const weightSum = weights.reduce((sum, weight) => sum + weight, 0);
  if (weightSum === 0) return weights.map(() => 0);
  const exact = weights.map((weight) => new Decimal(totalMinor).mul(weight).div(weightSum));
  const floored = exact.map((value) => value.floor().toNumber());
  let remainder = totalMinor - floored.reduce((sum, value) => sum + value, 0);
  const order = exact
    .map((value, index) => ({ index, fraction: value.minus(value.floor()).toNumber() }))
    .sort((a, b) => b.fraction - a.fraction || a.index - b.index);
  const result = [...floored];
  for (const entry of order) {
    if (remainder <= 0) break;
    result[entry.index] = (result[entry.index] ?? 0) + 1;
    remainder -= 1;
  }
  return result;
}

function oracle(input: OracleInput, orderDiscount: number) {
  const gross = input.lines.map((line) => new Decimal(line.unitPriceMinor).mul(line.quantityMilli).div(1000));

  const subtotal = gross.reduce((sum, value) => sum.add(value), new Decimal(0));
  const discountShares = spread(
    orderDiscount,
    gross.map((value) => value.toNumber()),
  );
  const nets = gross.map((value, index) => value.minus(discountShares[index] ?? 0));
  const netSum = nets.reduce((sum, value) => sum.add(value), new Decimal(0));

  const serviceCharge = roundToInteger(netSum.mul(input.serviceChargeBps).div(10_000));

  const taxPerLine = input.lines.map((line, index) => {
    const net = nets[index] ?? new Decimal(0);
    if (line.rateBps <= 0) return new Decimal(0);
    if (line.inclusive) return net.mul(line.rateBps).div(new Decimal(10_000).plus(line.rateBps));
    return net.mul(line.rateBps).div(10_000);
  });
  const taxTotal = taxPerLine.reduce((sum, value) => sum.add(roundToInteger(value)), new Decimal(0));

  const lineTotals = input.lines.map((line, index) => {
    const net = nets[index] ?? new Decimal(0);
    const tax = roundToInteger(taxPerLine[index] ?? new Decimal(0));
    return line.inclusive ? net : net.plus(tax);
  });

  const beforeRounding = lineTotals
    .reduce((sum, value) => sum.add(value), new Decimal(0))
    .plus(serviceCharge)
    .add(taxTotal)
    .minus(taxTotal); // line totals mein tax already shamil hai; service charge alag

  const preRound = roundToInteger(beforeRounding);
  const unit = input.roundingUnitMinor;
  const cashPayable =
    unit > 1 ? Math.round(preRound / unit) * unit : preRound;

  return {
    subtotalMinor: roundToInteger(subtotal),
    orderDiscountMinor: orderDiscount,
    netSumMinor: roundToInteger(netSum),
    serviceChargeMinor: serviceCharge,
    taxMinor: taxTotal.toNumber(),
    nonCashTotalMinor: preRound,
    cashPayableMinor: cashPayable,
    roundingMinor: cashPayable - preRound,
  };
}

const lineArb = fc.record({
  unitPriceMinor: fc.integer({ min: 0, max: 400_000 }),
  quantityMilli: fc.integer({ min: 1, max: 12 }).map((n) => n * 1000),
  rateBps: fc.constantFrom(0, 100, 500, 1600, 1700),
  inclusive: fc.boolean(),
});

const inputArb = fc.record({
  lines: fc.array(lineArb, { minLength: 1, maxLength: 5 }),
  orderDiscountBps: fc.integer({ min: 0, max: 2500 }),
  serviceChargeBps: fc.constantFrom(0, 500, 1000),
  roundingUnitMinor: fc.constantFrom(0, 100, 500, 1000),
});

describe("billing v2 — decimal.js oracle", () => {
  it(`engine aur oracle har paisa par match karte hain (${RUNS.toLocaleString()} runs)`, { timeout: 240_000 }, () => {
    fc.assert(
      fc.property(inputArb, (input) => {
        const lines = input.lines.map((line, index) => ({
          itemId: `item${index}`,
          name: `Item ${index}`,
          unitPriceMinor: line.unitPriceMinor,
          quantityMilli: line.quantityMilli,
          tax:
            line.rateBps > 0
              ? ({
                  rateId: `rate${line.rateBps}${line.inclusive ? "i" : "e"}`,
                  name: `Rate ${line.rateBps}`,
                  rateBps: line.rateBps,
                  mode: (line.inclusive ? "inclusive" : "exclusive") as "inclusive" | "exclusive",
                } satisfies TaxRule)
              : null,
        }));

        const subtotal = lines.reduce((sum, line) => sum + line.unitPriceMinor * (line.quantityMilli / 1000), 0);
        const orderDiscountMinor = Math.floor((subtotal * input.orderDiscountBps) / 10_000);

        const engine = computeOrderV2({
          lines,
          orderDiscountMinor,
          settings: {
            serviceCharge: input.serviceChargeBps > 0 ? { percentBps: input.serviceChargeBps } : null,
            roundingUnitMinor: input.roundingUnitMinor,
          },
        });

        const expected = oracle(input, orderDiscountMinor);

        expect(engine.subtotalMinor).toBe(expected.subtotalMinor);
        expect(engine.orderDiscountMinor).toBe(expected.orderDiscountMinor);
        expect(engine.serviceChargeMinor).toBe(expected.serviceChargeMinor);
        expect(engine.taxMinor).toBe(expected.taxMinor);
        expect(engine.nonCashPayableMinor).toBe(expected.nonCashTotalMinor);
        expect(engine.cashPayableMinor).toBe(expected.cashPayableMinor);
        expect(engine.roundingMinor).toBe(expected.roundingMinor);
      }),
      { numRuns: RUNS },
    );
  });
});
