# Phase 50 (M1) — evidence pack: billing engine v2

Date: 2026-12-05 · Sandbox gates green · Migration 0053 · 82 test files / 1,456 unit tests · 48 SQL suites

## Spec §5 — har item ka status

| §5 requirement | Status | Evidence |
|---|---|---|
| Pure functions, no I/O, shared by server and client | ✅ | `packages/billing/src/v2.ts`; POS terminal aur API dono `priceCartV2/priceLines` use karte hain |
| Integer paisa, basis points, no floats | ✅ | `@restaurant/money`; **allocate ab BigInt-exact** (oracle ne float bug pakda) |
| Every rounding rule explicit + documented | ✅ | `docs/billing.md` §7 |
| Existing orders keep their snapshot; engine versioned | ✅ | `order_billing_snapshots` (immutable trigger), `billingVersion: 2` |
| 5.1 order of operations (11 steps) | ✅ | `computeOrderV2` + `stages[]` trace |
| Deals: fixed combo → bxgy → bundle → time window | ✅ | precedence + tie-break + one-line-one-deal tests |
| Deal price distributed across component lines | ✅ | `deals[].shares` + invariant |
| Item discounts never below zero | ✅ | throws on excess (no silent clamping) |
| Order discount largest-remainder allocation | ✅ | `money.allocate` (BigInt) + property test |
| Service charge per order type, waivable, per-line allocated | ✅ | `serviceCharge.base/waived`, `lines[].serviceChargeMinor` |
| Tax per line by category, inclusive formula, per-line/per-invoice toggle | ✅ | both modes tested |
| Service charge taxable by setting | ✅ | `serviceCharge.taxRate` |
| Packaging / delivery fees with own tax | ✅ | `fees[]` |
| Tip after tax, never taxed | ✅ | test |
| Cash rounding on cash-payable only, explicit line | ✅ | `roundingMinor`, `cashPayableMinor`, `nonCashPayableMinor` |
| Result has every component + settings snapshot | ✅ | `settings` block in result and in the DB snapshot |
| 5.2 splits / partial refunds sum exactly | ✅ | `splitEqual`, `reverseLineQuantity` + property tests |
| 5.3 golden examples (4) | ✅ | `tests/unit/billing-v2.test.ts` — exact paisa |
| 5.4 golden + named edge-case table | ✅ | 20 edge cases (zero price, 100% discount, negative modifier, mixed modes, qty 1000, waived SC, tip + rounding …) |
| 5.4 property tests 100k CI / 1M nightly | ✅ | **100,000 run locally, passed**; nightly workflow `nightly-billing.yml` = 1,000,000 |
| 5.4 independent oracle | ✅ | decimal.js, separate code path, **100,000 comparisons passed** |
| 5.4 ledger invariants | ⏳ | double-entry journal = Phase 54 (M5); snapshot totals already stored per order |
| 5.4 idempotency | ✅ | `billing_idempotency` + SQL suite (replay → 1 row) |
| 5.4 concurrency (gap-free numbers, conflicts) | ⏳ | Phase 51 (M2) `row_version` + lock leases |
| 5.4 UI-to-total | ✅ unit / ⏳ browser | `ui-to-total.test.ts` (client = engine = payload = snapshot replay); browser version in `pos-day.spec.ts` |

## Bug jo proof ne pakda (documented, fixed)

`money.allocate()` float division `(total × weight) / sum` use kar raha tha. 100,000 oracle runs ke **run 40,665**
par 1 paisa ka farq aaya. Ab allocation **BigInt** se exact hai — koi float nahi. Yehi wajah hai ke spec
independent oracle maangta hai.

## Counters

| Counter | Before (Phase 49) | After (Phase 50) |
|---|---|---|
| Unit tests | 1,413 | **1,456** (+43) |
| SQL suites | 47 | **48** |
| Migrations | 52 | **53** |
| Property runs (local) | 0 | 100,000 (carts) + 100,000 (oracle) |
| Billing version | — | 2 (snapshot stored) |
| Dead controls | 0 | 0 (no UI added) |

## Kya abhi nahi (honest)

1. **Deals ka admin UI nahi** — engine + tests mojood; screen Phase 52.
2. **Per-seat split, split-by-item UI** Phase 51/57; engine ka allocation ab mojood hai.
3. **Browser-level UI-to-total** (Playwright) aap ki machine par chalega — yahan DB/browser nahi.
4. **Journal invariants** (trial balance zero, per-tender reconciliation) Phase 54.
5. Snapshot purane orders ke liye backfill **nahi** kiya gaya — jaan boojh kar (spec: purane orders dobara compute nahi).
