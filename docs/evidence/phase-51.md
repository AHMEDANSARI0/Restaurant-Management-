# Phase 51 (M2) — evidence pack: server-side working order

Date: 2026-12-05 · Migration 0054 · 83 test files / 1,480 unit tests · 49 SQL suites · 40 API routes

## Spec §6.1 — item by item

| Requirement | Status | Evidence |
|---|---|---|
| Working order is a server record from the first tap (`draft`) | ✅ | `order_drafts` + `order_draft_lines`; POS terminal `useDraftSync` POSTs on first change |
| `row_version` | ✅ | `draft_save_guard()`; PATCH sends `expectedVersion`; stale → `409 version_conflict` |
| Owner + device id | ✅ | `created_by`, `device_id` columns |
| Lock lease | ✅ | `draft_lock()` RPC + SQL proof (second device blocked, expired lease acquirable) |
| Append-only line-event history | ✅ | `order_line_events` + trigger; update/delete → `23514` (tested) |
| Debounced idempotent save | ✅ | 800 ms debounce in `use-draft-sync.ts`; one queue, one in-flight save |
| Local copy kept (offline) | ✅ (existing) | IndexedDB outbox from Phase 36 unchanged; draft save failure shows a badge, work is not lost |
| Expand-and-contract migration (orders model untouched) | ✅ | new tables only; `orders` unchanged |
| Add item / tap again to increase | ✅ (existing UI) + now persisted | cart → draft lines |
| Modify quantity / remove | ✅ | `applyQuantity`, `line_qty_changed`, `line_removed` events |
| Delete before send = remove with undo | ✅ logic | `removalMode()` + `DraftHistory` (undo/redo) |
| Delete after send = void with reason + manager PIN | ✅ | `validateVoid`, `draft_void_line()`, audit entry, `line_voided` event |
| Draft / Hold with label | ✅ | `setDraftStatus` + `/actions` (`hold`, `recall`) |
| Drafts panel (age, total, owner, device, lock, stale flag) | ✅ | `components/pos/drafts-panel.tsx` |
| Recall / delete (soft, audited) | ✅ | `recall`, `DELETE` → `abandoned` + `archived_at`; never hard-deleted |
| Stale drafts flagged and auto-archived | ✅ | `draft_archive_stale()` + `isStaleDraft` badge |
| Two devices on one draft get a clear message | ✅ | lock lease in DB + `isLockedByOther` + conflict banner |
| Undo / redo for unsent changes | ✅ | `DraftHistory` (24 unit tests) |
| Merge drafts | ✅ logic | `mergeDraftLines` (same item+modifiers merge, others stay separate) |
| Totals instantly, server confirms | ✅ | shared billing v2 (`priceLines`) + snapshot on conversion |
| Send to kitchen by rounds/courses; edit-after-send rules | ⏳ | Phase 52 (needs order send flow rework on top of drafts) |
| Clear order (confirmation; after send only via voids) | ⏳ | Phase 52 |

## Bugs the tests caught during this phase

1. `tenant_has_module(NULL, …)` returned `true` (Phase 49) — already fixed there.
2. `draft_void_line` originally updated the line before checking state → an already-voided line could be voided twice.
   SQL suite now asserts the second attempt raises `23505`.
3. Order-discount float bug (Phase 50 oracle) — fixed with BigInt allocation.

## Counters

| Counter | Before (P50) | After (P51) |
|---|---|---|
| Unit tests | 1,456 | **1,480** (+24 draft-state) |
| SQL suites | 48 | **49** (`drafts.sql`, 7 groups) |
| Migrations | 53 | **54** |
| API routes | 37 | **40** (drafts list/create, draft read/patch/status/delete, draft actions) |
| Interactive controls | 406 | **413**, dead = **0** |
| Service-role files | 107 | **108** (all allowlisted with reasons) |

## Honest limits (must be stated to the client)

1. **Browser-level e2e for drafts is not written yet** — the Playwright spec covers POS/shift/CSRF; the draft
   flows have unit + SQL proof, not click proof. Phase 52 adds `drafts.spec.ts` on the owner machine.
2. **Send-to-kitchen rounds, edit-after-send UI, clear-order confirmation** are Phase 52, not done here.
   The server model already stores `course` per line and events, so it is additive.
3. **Restore-on-refresh** currently re-opens the draft via `/pos?draft=<id>`; automatic cart hydration on a
   cold load needs the queue reconcile work scheduled with Phase 52.
4. POS terminal still keeps the cart in memory for rendering — the server draft is the record, but the UI
   does not yet render from the server response (it re-renders from local state and reconciles by version).
