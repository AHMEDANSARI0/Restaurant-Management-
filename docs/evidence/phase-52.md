# Phase 52 (M3) — evidence pack: POS completion

Date: 2026-12-05 · Migration 0055 · 84 test files / 1,501 unit tests · 50 SQL suites · 43 API routes · 80 pages

## Spec §6.2 — what this phase closed

| Requirement | Status | Evidence |
|---|---|---|
| Send to kitchen in rounds, per course/seat | ✅ | `draft_send_round()` (round number, per-line `sent_at`), `planSendRound()`; "Kitchen bhejein (n)" button in the cart |
| Edit before send (qty/remove with undo) | ✅ | `editPolicy()` = `editable`; Phase 51 undo history |
| Edit after send blocked | ✅ | `editPolicy()` = `void_only`; `assertEditable()` throws `line_already_sent`; SQL: double send → `23505` |
| Void after send with reason (+ manager PIN) | ✅ | `draft_void_line()` (Phase 51) + `void_only` policy; audited |
| Clear order with confirmation | ✅ | `draft_clear_order()` + dialog; refuses silently removing sent lines (returns `blocked`) |
| Order history: number, table, customer, phone, amount, date | ✅ | `/pos/history` + `GET /api/pos/orders/history`; `parseHistoryFilters()` (strict validation) |
| Reprint from history | ✅ | links to `/print/receipt/[id]` and `/print/kot/[id]` |
| Second display (customer-facing) | ✅ | `/display/[token]` + `GET /api/pos/display/[token]` (token only, `no-store`, no writes, no customer data) |
| Training mode (writes nothing real) | ✅ (order-level) | `orders.is_training` + `orders_sale` view + banner; training orders hidden in history by default |
| Barcode scanner input | ✅ | keystroke buffer → SKU match → cart line; ignores inputs/selects |
| Live status of the order (paid vs open) | ✅ | history shows paid/refunded per order from `order_payments`/`refunds` |
| Split bill (equal/by item/by seat/custom) | ⏳ | Phase 53/54 with the ledger rework — **not done here** |
| Deals/combos, coupons engine, utensil/quick keys | ⏳ | Phase 54 (billing/deals) |
| Gift cards, khata at POS | ❌ by decision | khata omitted at POS (owner decision), gift cards not in scope |

## Counters

| Counter | P51 | P52 |
|---|---|---|
| Unit tests | 1,480 | **1,501** (+21 send-rules) |
| SQL suites | 49 | **50** |
| Migrations | 54 | **55** |
| API routes | 40 | **43** |
| Pages | 78 | **80** |
| Interactive controls | 413 | **418**, dead **0** |
| Allowlisted service-role files | 108 | **110** |

## Honest limits (stated, not hidden)

1. **Training mode is order-level, not a separate database sandbox.** The order row is real but flagged;
   `orders_sale` excludes it. The dashboard/report queries still read `orders` directly — switching every
   report to `orders_sale` lands with the ledger phase (54). Until then a training order can appear in
   dashboard totals. **This is the one claim I will not inflate.**
2. **Split bill is not in this phase.** Table bill (multiple orders on one table) exists from Phase 24;
   equal/by-item/by-seat split needs the ledger rework.
3. **Second display shows the latest open order for the tenant**, not a per-terminal pairing. Per-terminal
   routing needs a device↔display mapping (Phase 54 settings work).
4. **Barcode scanning matches `menu_items.sku`.** Items without a SKU cannot be scanned.
5. **No Playwright spec for the new screens in this sandbox** (no browser/DB here); `pos-day.spec.ts` still
   covers the day flow. `drafts.spec.ts` / `pos-completion.spec.ts` are scheduled for the delivery-readiness
   phase so they can run against the owner's Supabase.
6. **Kitchen tickets still print per order**, not per round; round data is stored (`sent_round`) and the
   ticket can group by it in the KDS phase (53).
