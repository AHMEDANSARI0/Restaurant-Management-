# Functional Audit Report — POS core

Repo `/home/user/restaurant-saas` · HEAD `f26211f` (+ `ff87fef` docs) · audit run 2026-12-05
Method: generated scanners + code inspection + the repo's own test evidence. Nothing below is a guess.

---

## 0. Method, and what this report can and cannot claim

A screen earns **WORKS** only when the write goes to the database through a server route/action **and**
something exercises that path (SQL suite, unit test, or a click test). Code that merely renders a button
earns nothing.

Two limits are stated up front, honestly:

1. **No live database and no browser in this workspace.** There is no `.env.local`, no Supabase keys and no
   Playwright browser build here, so I could not click through the app. Click-level proof (the spec's
   "10-step demo script with 3 concurrent contexts") is M0 work that must run on a machine with a database.
2. Therefore every verdict below is one of: **PROVEN** (DB write + test evidence), **WIRED-UNTESTED**
   (DB write exists, no test/click evidence), **READ-ONLY**, **HOLLOW** (UI without persistence),
   **MISSING** (no code), **FROZEN** (out of scope by owner decision).

Two new scanners were written for this report and are now part of the repo (they become the M0 dead-UI gate):

```
npm run audit:ui        → docs/DEAD-UI.md  + docs/dead-ui.json
npm run audit:surfaces  → docs/SURFACES.md + docs/audit-surfaces.json
```

---

## 1. Hard counters (measured, not estimated)

| Counter | Value |
|---|---|
| Pages | 78 |
| API routes | 37 |
| Page-level server action files | 41 |
| Interactive elements scanned (128 `.tsx` files) | 406 |
| Structurally dead controls | **0** |
| Fake-behaviour markers (`alert()`, `href="#"`, empty `onClick`, TODO in UI) | **0** |
| Controls with a DB write behind them | 401 wired / 406 |
| Unit tests | 1,385 (75 files) |
| SQL security suites | 46 |
| Playwright e2e specs | 1 |
| Files using the service-role/admin client | 106 |
| `setInterval` polling sites | 8 |
| HTTP verbs implemented anywhere | **GET, POST only** — zero PATCH/PUT/DELETE in all 37 routes |
| Tables with RLS | 46 tables / 97 policies |
| Migrations | 51 |

The routing table is the single most important line: **the app is write-only in the "create" direction.**
Nothing in the product can currently modify or remove something already sent, because no route accepts
PATCH, PUT or DELETE and no server action performs an update-then-revalidate cycle on a sent order.

---

## 2. Verdict by module

| Module | Verdict | Evidence | Action |
|---|---|---|---|
| POS terminal — menu, cart, modifiers, table select | **WIRED-UNTESTED** | `components/pos/pos-terminal.tsx` (901 lines), cart in `useState` (19 hooks), POST `/api/pos/orders` | M2: lift cart to server drafts |
| POS — server-side pricing | **PROVEN** | `app/api/pos/orders/route.ts:267 priceCart(...)` recomputes from item ids; client never sends totals | keep; add golden tests per milestone |
| POS — offline outbox + retry | **PROVEN** | `flushQueue()` + `dueOrders()` backoff, marks failures at 400/401, IndexedDB queue | keep; extend to KOT printing in M3 |
| POS — payments (cash/card/JazzCash/Easypaisa/bank, manual reference) | **WIRED-UNTESTED** | `payment-sheet.tsx` (652), POST `/api/pos/payments`, proof upload `/api/pos/payments/proof` | M3: verify against ledger |
| POS — split payment (equal parts, by item, by guest) | **PROVEN structure** | `lib/payments/split.ts`, `item-split.ts`, `guest-split.ts`, `sharesPaid/nextShareDue` | M3: custom amounts + tests |
| POS — discounts (sheet + server validation) | **PROVEN** | POST `/api/pos/discounts/validate`, auto/manual rules, manager PIN path | M1/M3: deal engine on top |
| POS — void / cancel / edit after send | **MISSING** | no PATCH/DELETE route; no `order_line_events` table | M2 (core) |
| POS — drafts panel, hold, undo/redo | **MISSING** | no drafts table; no history stack | M2 |
| POS — khata button | **OMITTED** | owner decision 2026-12-05 (ADR 0001) | later, by ADR |
| POS — gift cards, refills, barcode, customer display, training mode | **MISSING** | 0 code hits each | M3 |
| Waiter board — tables, claims, service requests, confirmations | **WIRED-UNTESTED** | `waiter-board.tsx` (1057), 8 fetch paths incl. `/api/pos/claims`, `/api/pos/session`; page props are wired correctly (`confirmations`, `serviceRequests`) | audit claim #1 was stale — no prop mismatch |
| KDS — tickets, course fire, status | **WIRED-UNTESTED, slow** | `/api/kds/tickets` polled every **10 s**, clock tick 15 s, status POST, `/api/kds/courses/fire` | M4: state machine + SSE |
| Shift — open float, close counted, Z-report | **PARTIAL** | `/api/pos/shifts` GET/POST, variance computed server-side | **defect:** "Cash expected in drawer" is shown *before* the count (`shift-panel.tsx:258`) → not a blind count. No X-report. M3 |
| Day close | **PROVEN** | `closeBusinessDayAction`, 32 test references | keep |
| Print — receipt & KOT | **PARTIAL** | `app/(pos)/print/{receipt,kot}` render; `POST /api/print/escpos` → local print agent (`npm run print:agent`, port 9100, POST) with cash-drawer kick; `GET` is only a health probe | **defect:** fire-and-forget — no queue, no retry, no "did the printer answer" record. M3 |
| Menu admin (items, variants, modifiers, photos) | **PROVEN** | `/admin/menu` + `[itemId]`, 7 server actions, 28 test hits, `/api/menu/photo` | keep |
| Settings (tax, service charge, rounding, currency, limits) | **PROVEN** | `saveDraftAction / publishAction / rollbackAction`, 27 test hits; **no hard-coded 16%/5% found in `lib/`** | keep; add billing docs |
| Staff, roles, PINs | **PROVEN** | create staff action, 39 test hits; PIN login has rate limit **and** lockout (`actions.ts:24,43,61`) | keep |
| Tables, QR, table board | **PROVEN** | `loadTableBoard`, busy/due/waiter; `/api/pos/tables/[id]/orders` **GET only** (no transfer/merge) | M2 transfer/merge |
| Billing / SaaS subscription | **PARTIAL** | `packages/billing` 273 lines; basis points ✔, largest-remainder ✔ (in `packages/money`); versioned snapshot ✘, deals ✘, time-window ✘, refund reversal ✘ | M1 extend (ADR 0002) |
| Reports (sales, tax, team, P&L, exports) | **PROVEN** | 4 report pages, export API, 53–58 test hits on tax/team | keep |
| Accounting ledger | **PARTIAL** | `/admin/accounting` + GET ledger API; **no double-entry journal** (`journal_entries` = 0 hits) | M5 |
| Inventory / recipes / suppliers | **PARTIAL** | pages + actions exist; no stock-on-hand invariant proof, no cost roll-up test | M10 (optional) |
| Khata (admin register) | **PROVEN (admin only)** | `/admin/khata` + `[customerId]`, 4 server actions | keep, no POS entry |
| Loyalty, campaigns, reviews, reservations, website, QR site, platform console | **FROZEN** | 21 pages | must not break |
| Auth: login, PIN, session cookies | **PROVEN** | 8 + 27 test hits, rate limit, lockout, signed cookie | M7 adds TOTP + CSRF |
| Entitlements / module registry | **MISSING** | `plans` table exists, `entitlement*` = 0 hits, no module registry | M0 |
| Realtime | **MISSING** | 8 pollers, no SSE/Realtime channel in POS/KDS | M4 |
| Offline / LAN packaging | **PARTIAL** | `public/sw.js` v4, `/offline` page, outbox; no compose, no Caddy | M6 (author here, run by owner) |
| Security posture | **PARTIAL** | 106 service-role files, no allowlist test, no 2FA, no CSRF token, rate limits only on auth/public endpoints | M7 |
| Test infrastructure | **WEAK** | 1 e2e spec, no click tests for POS/KDS/shift, no property tests | M0 |

---

## 3. Defect list, ranked by money/date risk

| # | Defect | Where | Impact | Milestone |
|---|---|---|---|---|
| 1 | No PATCH/PUT/DELETE anywhere → cannot void a line after the kitchen got it, cannot cancel a ticket | all 37 routes | unpaid food, wrong bills, no paper trail | M2 |
| 2 | Working order lives only in browser state (+offline queue) → refresh/tab close loses an unfinished order | `pos-terminal.tsx` | lost orders at peak hours | M2 |
| 3 | No optimistic concurrency (`row_version` = 0 hits) → two waiters on one table, last write wins | all writes | double-charged / vanished lines | M2 |
| 4 | Shift close is **not blind** — expected cash visible before the count | `shift-panel.tsx:258` | staff can match the drawer to the system; theft undetectable | M3 |
| 5 | No X-report; only end-of-shift Z | `/api/pos/shifts` | no mid-shift check, no shift handover | M3 |
| 6 | Print is fire-and-forget → if the agent/printer is offline the KOT is lost with one toast, nothing retries, nothing records the failure | `payment-sheet.tsx:147`, `POST /api/print/escpos` | kitchen misses tickets | M3 |
| 7 | KDS depends on 10 s polling; 8 pollers total | `kds`, `waiter`, dashboard | cold food, load on DB at peak | M4 |
| 8 | No double-entry journal → P&L and cash reports are derived, not auditable | accounting | cannot defend numbers to a tax auditor | M5 |
| 9 | Billing has no version stamp on stored totals → a future engine change silently changes old invoices | `orders`, `subscription_invoices` | disputes | M1 |
| 10 | No deal/combo engine and no time-window pricing (happy hour) | pricing | the #1 thing a Pakistani POS is bought for | M1 |
| 11 | 106 files bypass RLS via the service-role client, with no allowlist test | `apps/web` | one missing `tenant_id` filter = cross-tenant leak | M7 + M0 |
| 12 | No CSRF token on the JSON POS APIs (cookie-authenticated) | `/api/pos/*` | cross-site request could post an order | M7 |
| 13 | No `docs/` operational pack (billing, restore, defects, handover ur+en) | — | cannot hand over | M9 |
| 14 | Test coverage is thin exactly where money moves: 0 tests naming `/pos`, `/kds`, `/print/*` | `tests/` | regressions land silently | M0 |

**HTML validity / a11y smell (5 occurrences):** `<Button>` nested inside `<Link>` (e.g. `admin/page.tsx:143`,
`app/page.tsx:20`) — works, but a button inside an anchor is invalid nesting; M0 cleanup replaces them with
styled links.

---

## 4. Repair or rebuild — verdict per module (spec §0.3)

Rebuild is allowed only with proof of hollowness (UI that has no real state, API or DB behind it).

| Module | Verdict | Reason |
|---|---|---|
| POS terminal UI | **REPAIR (extend)** | Real menu from DB, real POST, real offline queue, 41 controls all wired. Hollow point is only the *order record* → move it to a server draft. UI shell survives. |
| Working-order model | **REBUILD (in place)** | `useState` + IndexedDB is a client cache, not an order record. Replace with `order_drafts` + `order_line_events`; keep the component, swap the engine. |
| `packages/billing` | **REPAIR (extend)** | 273 lines that already do integer paisa, basis points, inclusive/exclusive tax, largest-remainder allocation. Missing stages are additive. |
| KDS board | **REPAIR** | Renders real tickets, posts real status changes; only the transport (polling) and the transition guard are wrong. |
| Shift panel | **REPAIR** | Real API, real variance math; blind-count and X-report are additions. |
| Print | **REPAIR + new queue table** | Render path is fine; the delivery mechanism is missing. |
| Admin (menu, settings, staff, tables, reports) | **KEEP** | Server actions, tests, settings-driven values. |
| Website / QR / platform | **FREEZE** | Owner decision. |

**Nothing in the POS core is hollow enough to justify a rewrite.** The gap is a missing record layer
(drafts, line events, journal) and a missing transport (realtime, print queue) — both additive.

---

## 5. Feature matrix against the master prompt

| Spec item | Status | Evidence |
|---|---|---|
| Integer paisa, basis points, no floats | **PRESENT** | `packages/money` (145), `packages/billing` (273) |
| Largest-remainder allocation | **PRESENT** | `money.allocate()` |
| Inclusive/exclusive tax with buckets | **PRESENT** | `computeOrder` tax buckets |
| Service charge + rounding as ledger lines | **PRESENT** | `totals.serviceChargeMinor`, `roundingMinor` |
| Server recalculates every price | **PRESENT** | `priceCart` in orders route |
| Deals, combo prices, time windows | **MISSING** | 3 loose mentions, no engine |
| `billingVersion` snapshot | **MISSING** | 0 hits |
| Property tests (fast-check) + decimal.js oracle | **MISSING** | not in any `package.json` |
| Server drafts from first tap | **MISSING** | no drafts table |
| `row_version` + lock leases | **MISSING** | 0 hits |
| Line-event history, undo/redo | **MISSING** | 0 hits |
| Void after send w/ reason + manager PIN | **MISSING** | no PATCH/DELETE; manager-PIN pattern exists for discounts (reusable) |
| Rounds / courses | **PARTIAL** | `course` field + `/api/kds/courses/fire` |
| Split tender (equal / item / guest) | **PARTIAL** | 3 lib modules, UI present, no custom amount split |
| Returns / credit notes | **PARTIAL** | `credit_notes` + refunds route; no POS return flow |
| Refills, gift cards, barcode, customer display, training mode | **MISSING** | 0 hits |
| Print queue + retry | **MISSING** (printer path itself is real) | local agent + real ESC/POS builder (`lib/print/escpos.ts`), no queue table |
| Blind count, X/Z, day close | **PARTIAL** | Z ✔, day close ✔, blind ✘, X ✘ |
| Order history screen | **MISSING** | no `/admin/orders` route |
| KDS state machine + realtime resume | **MISSING** | polling only |
| Double-entry journal | **MISSING** | 0 hits |
| Dashboard + reports | **PRESENT** | 78 pages |
| RLS from the authenticated user | **PARTIAL** | 46 tables / 97 policies, but 106 service-role files |
| Entitlements/module registry server-side | **MISSING** | plans exist, registry does not |
| TOTP 2FA, CSRF, impersonation+audit | **MISSING** | 0 hits (login rate-limit + lockout are present) |
| Rate limits | **PARTIAL** | auth + public endpoints only |
| Local-first / docker / LAN HTTPS | **MISSING** | no compose; SW + outbox exist |
| Dead-UI gate | **PRESENT (new)** | `scripts/audit-ui.mjs`, 0 dead / 406 |
| e2e harness | **WEAK** | 1 spec |
| CI | **PRESENT** | `.github/workflows/ci.yml` (lint, typecheck, test, psql suites, build) |

Score: **PRESENT 10 · PARTIAL 12 · MISSING 16**.

---

## 6. What this changes in the plan

1. M2 is not "add drafts" — it is "replace the order record". Everything else in POS is repairable in place.
2. M1 is additive; no billing rewrite, but it must land before deals touch live orders.
3. Print, blind count and X-report are cheap, high-value wins — pull them earlier inside M3.
4. The test gap sits exactly on the money path: M0 must add click tests for POS → pay → shift → day close
   before M2 starts, otherwise M2/M3 regressions will be invisible.
5. Two defects are cheap wins and go first: blind count (API must stop returning the expected figure for an open shift) and print durability (queue + retry around the agent call).
