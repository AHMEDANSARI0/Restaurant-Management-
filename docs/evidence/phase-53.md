# Phase 53 (M4) — evidence pack: live kitchen (KDS) + realtime

Date: 2026-12-09 · Migration 0056 · 86 test files / 1,518 unit tests · 51 SQL suites · 47 API routes

## Spec §6.3 — item by item

| Requirement | Status | Evidence |
|---|---|---|
| Tickets per station routed by the dish's station | ✅ | `menu_items.station` (kitchen/grill/fry/drinks/dessert, CHECK enforced), `lib/kds/stations.ts`, station tabs with counts in the board |
| Realtime tickets | ✅ | `GET /api/kds/stream` (SSE, 4 s server poll, heartbeat, 25 min cap); board falls back to 5 s polling on any stream error, badge shows Live / Polling |
| Timers | ✅ | `ticketAgeMinutes` + 15 s tick; per-ticket minutes |
| Late alerts (threshold from settings) | ✅ | `urgency()`: warn at 60 %, late at 100 %, critical at 200 % of `lateAlertMinutes`; card border colour + badge + late counter |
| Priority / rush flags | ✅ | `orders.kds_priority` + `kds_set_priority()` + audited route; rush tickets sort first |
| Allergy flags shown prominently | ✅ | `menu_item_allergens` joined per line, red badge on the line |
| Bump | ✅ | existing advance flow (status route), unchanged |
| Recall | ✅ | `POST /api/kds/orders/[id]/stage` with `recallTarget()`; invalid transitions 409 |
| Course firing | ✅ (Phase 30) | unchanged, still tested |
| Grouping by round | ⏳ partial | rounds live on the working order (`sent_round`, Phase 52); the KDS reads `orders`, so it groups by **course** today — round display lands with the order-send rework in Phase 56 (local-first queue) |
| Sound alert | ✅ | WebAudio chime on new ticket ids, preference stored in `localStorage` |
| Server-enforced state machine | ✅ | `lib/kds/stage.ts` (received→accepted→preparing→ready→served/out_for_delivery→completed, +cancelled); server rejects anything else with 409 |
| Every transition logged | ✅ | `order_status_events` (append-only, already existed) + audit entry `kds.stage_changed` |
| Status flows live to POS | ✅ | POS polls `/api/kds/health` every 60 s and shows the downtime banner |
| KDS unreachable → printer fallback + POS downtime state | ✅ (manual print) | banner tells staff to print; the ESC/POS KOT route already exists and is one tap away. **Automatic** re-route on outage is Phase 57 (printer routing) and is listed as a gap |
| Big touch targets, i18n | ✅ | 44 px controls, 29 new en+ur strings |

## Bugs the gates caught during this phase

1. `kds_station_load` view bypassed RLS (views run as owner) → SQL proof showed 1 row with no session.
   Fixed with `security_invoker = true`; suite now asserts 0 rows.
2. `order_status_events` has `changed_by`, not `created_by` → insert would have failed at runtime.
3. New audit actions `kds.stage_changed` / `kds.rush_on` / `kds.rush_off` were missing labels → the
   audit-trail test (built in an earlier phase) failed until they were added.

## Counters

| Counter | P52 | P53 |
|---|---|---|
| Unit tests | 1,501 | **1,518** (+13 kds-live, +4 drift) |
| SQL suites | 50 | **51** |
| Migrations | 55 | **56** |
| API routes | 43 | **47** (stream, health, stage, priority) |
| Controls | 418 | **~430**, dead **0** |
| Allowlisted service-role files | 110 | **113** |

## Honest limits

1. **SSE, not Postgres logical replication.** Each KDS screen polls the DB server-side every 4 s. It works
   on any host (multi-instance included) and needs no Realtime publication, but it is 4 s fresh, not
   instant. Supabase Realtime can be added later behind the same hook.
2. **Printer fallback on outage is manual** (banner + direct print button), not automatic.
3. **Round grouping** on the KDS is course-based today (see table).
4. **No per-station printer**: printing still goes to the default station printer.
5. **Playwright KDS spec not written here** (no browser in the sandbox); scheduled for Phase 59.
