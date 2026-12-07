# Billing engine — `packages/billing`

Yeh document batata hai ke paisa kaise banta hai, kaunsi setting kahan se aati hai, aur rules kyun aise hain.
Master prompt §5 ka implementation: **v2** (`computeOrderV2`), version tag ke sath.

---

## 1. Versioning (purane orders kabhi nahi badalte)

| | v1 | v2 |
|---|---|---|
| Function | `computeOrder` | `computeOrderV2` |
| Deals / combos | nahi | haan |
| Time-window pricing | nahi | haan |
| Fees (packaging/delivery) | nahi | haan |
| `billingVersion` | — | **2** |
| Kahan store | `orders` columns | `order_billing_snapshots` (JSONB, **immutable**) |

Naya order banne par server `order_billing_snapshots` mein poora result likhta hai: `billing_version`,
`totals`, `settings` (us waqt ki settings ka snapshot), `lines`. Us row par `UPDATE`/`DELETE` trigger error deta hai.
Purane orders ke paas snapshot row nahi hoti — unka hisaab `orders` ke apne columns se aata hai aur **dobara
compute nahi hota**. Engine badalne se purana bill nahi badalta; correction ka raasta refund/credit note hai.

## 2. Order of operations (fixed — spec §5.1)

1. **Line gross** = `unit price × quantity` + modifier deltas (quantity milli-units mein, `mulDivRound`).
2. **Deals** — precedence: `combo_fixed` → `buy_x_get_y` → `bundle_price` → `time_window`.
   - Ek line sirf **ek** deal mein khatam hoti hai.
   - Tie: best customer value pehle, phir `deal.id` (deterministic).
   - Har deal ka discount uske component lines par largest-remainder se distribute hota hai, taake tax aur
     reports line-accurate rahein.
3. **Line discounts** — line gross se zyada nahi (warna error, silently clamp nahi).
4. **Order discount** — eligible lines (gross − deal − line discount) par proportional, largest remainder.
5. **Net** = gross − (deal + line + order discount).
6. **Service charge** = `percentBps` × base (`net_after_discount` default, ya `subtotal`), `waived` se band,
   per line allocate (split-by-item ke liye zaroori).
7. **Tax** — per line by category/rate. Exclusive: add. Inclusive: `tax = net × bps / (10000 + bps)`,
   `net = base − tax`. `taxComputation: "per_line"` (default) ya `"per_invoice"` — snapshot par store hota hai.
   Service charge taxable/non-taxable setting se.
8. **Fees** — packaging / delivery apni tax treatment ke sath alag lines.
9. **Tip** — tax ke baad, na tax lagta hai na discount.
10. **Cash rounding** — sirf cash-payable amount par (`roundingScope: "cash_only"` default),
    `roundingUnitMinor`: `0/1` = koi nahi, `100` = Rs 1, `500` = Rs 5, `1000` = Rs 10.
    Explicit line: `roundingMinor`. Non-cash tender **exact** (`nonCashPayableMinor`).
11. **Result** mein har component integer paisa mein + settings snapshot + `stages[]` (audit trace).

## 3. Settings (kuch bhi hard-coded nahi)

| Setting | Default | Kahan se |
|---|---|---|
| `serviceCharge.percentBps` | 0 | tenant settings |
| `serviceCharge.base` | `net_after_discount` | engine default (settable) |
| `serviceCharge.taxRate` | null | tenant settings |
| `taxComputation` | `per_line` | engine default (settable) |
| `roundingUnitMinor` | 0 | tenant settings |
| `roundingScope` | `cash_only` | engine default (settable) |
| Tax rates | **koi default nahi** | har item/category ki tax row |

16% / 5% sirf test inputs hain. Pakistan mein sales tax aur provincial rates badalte rehte hain —
code mein koi rate likha hua nahi hai.

## 4. Invariants (har result par check hote hain)

`assertTotalsConsistentV2()` yeh sabit karta hai:

- components (lines + service charge + service-charge tax + fees + tip + rounding) = `cashPayableMinor`
- har deal ke shares uske discount ke barabar
- line deal-shares = total deal discount; service shares = service charge; order shares = order discount
- tax breakdown = line tax + service-charge tax + fee tax
- koi line ya order negative nahi, koi discount gross se bada nahi

## 5. Splits aur refunds (spec §5.2)

- `splitEqual(total, parts)` — largest remainder, stable order: Rs 1,000 / 3 = 333.34, 333.33, 333.33.
- `reverseLineQuantity(line, qty)` — return/partial refund ka proportional reversal: gross, discount, net,
  service charge share, tax share. Refund + remaining = original, hamesha.

## 6. Saboot (spec §5.4)

| Proof | File | Runs |
|---|---|---|
| Golden examples (§5.3) | `tests/unit/billing-v2.test.ts` | 4 examples + 20 edge cases |
| Property tests | `tests/unit/billing-v2.property.test.ts` | CI 100,000 · nightly 1,000,000 (`BILLING_PROP_RUNS`) |
| Independent oracle (decimal.js) | `tests/unit/billing-v2.oracle.test.ts` | CI 100,000 · local 2,000 |
| UI-to-total | `tests/unit/ui-to-total.test.ts` + `tests/e2e/pos-day.spec.ts` | — |
| Snapshot immutability + idempotency | `tests/security/billing_v2.sql` | — |

Property tests yeh assert karte hain: totals exactly reconcile, allocations exactly sum, splits exactly sum,
refund + remainder = original, koi total negative nahi, rounding idempotent, non-cash exact, client = server.

## 7. Rounding rules (documented defaults)

- Cash rounding `roundToNearest` (half up) — Rs 1 default jab owner `100` set kare.
- Har percent operation `mulDivRound` (half up) — ek hi jagah define, dobara nahi likha.
- Inclusive tax: `mulDivRound(base, bps, 10000 + bps)` — spec ka exact formula.
- Largest-remainder allocation: fractions descending, tie par original order.

## 8. Kya nahi hai (honest)

- **Deals ka admin UI** abhi nahi — engine + tests mojood hain, UI Phase 52 (M3) mein aata hai.
- **Per-seat split** Phase 51/57 mein (seat model ke sath).
- **Refund workflow** (credit note banane ka screen) Phase 52; engine ka reversal function ab mojood hai.
- Nightly 1,000,000 run CI mein scheduled nahi (nightly job Phase 58 mein add hoga); command documented hai.
