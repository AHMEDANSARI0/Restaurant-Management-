# ADR 0002 — Billing engine: extend, do not rewrite blind (2026-12-05)

Status: accepted (evidence-based verdict, pending M1)

## Context
Audit claim: `packages/billing/src/index.ts` is "about 273 lines with no basis-point arithmetic and no
largest-remainder allocation". Verified against HEAD `f26211f`:

- `packages/billing/src/index.ts` — 273 lines. ✔ matches
- Basis points: used (`rateBps`, `mulDivRound`, inclusive formula `gross * bps / (10000 + bps)`). ✘ claim wrong
- Largest remainder: implemented in `packages/money/src/index.ts` `allocate()` (145 lines), called by billing
  for order-level discount and service-charge allocation. ✘ claim wrong
- Missing for real: versioned engine (`billingVersion` on the order snapshot), deal/combo engine,
  time-window pricing, per-tender cash rounding as an explicit ledger line, refund/return proportional
  reversal API, split (equal / by item / by seat / custom) as a first-class API, property + oracle suites,
  `docs/billing.md`.

## Decision
M1 **extends** `packages/billing` behind a version tag rather than restarting from zero: keep the proven
`@restaurant/money` primitives, add the missing stages (deals → discounts → service charge → tax → fees →
rounding), make every allocation explicit and property-tested, and keep old orders on their stored snapshot.

## Consequences
- Existing totals stay byte-identical for old orders (no recompute).
- New engine must reproduce the section 5.3 golden examples exactly; any paisa difference blocks the milestone.
