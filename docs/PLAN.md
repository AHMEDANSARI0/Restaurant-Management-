# Delivery plan — fast track

Spec: `MASTER-PROMPT-v3.md`. Audit: `docs/FUNCTIONAL-AUDIT.md`. Decisions: `docs/adr/0001`, `docs/adr/0002`.
Owner constraint: **speed**, no clarification round-trips, everything lands in one pass.

---

## 1. Speed doctrine (what makes this fast, and what it costs)

| Rule | Why it is fast | Cost we accept |
|---|---|---|
| **One turn = one milestone slice + one commit** (`phase X.Y: …`) | no context switching, everything is reversible | slices are bigger than usual |
| **Gates batched, not per-edit**: `tsc` → `eslint` → `vitest` → SQL suites → build/budget run once per slice | 5 gate runs × 20 slices = 40 min saved | a broken intermediate state exists for minutes |
| **Template-first migrations**: expand-and-contract, SQL suite + unit test generated from the same template | 20 min → 6 min per table | boilerplate is repetitive |
| **One demo script per milestone** (Playwright, 3 concurrent contexts) instead of per-page e2e | 1 script proves the whole flow | coarse failure messages |
| **Independent tracks run in parallel inside one turn** (e.g. billing engine ∥ draft schema) | two workstreams, one gate run | bigger diffs to review |
| **Frozen areas get zero attention** except a smoke test | 21 pages not touched | website/QR/platform stale until unpaused |
| **Owner-machine proofs batched**: docker/LAN/offline run **once**, at the end of M6 | no waiting between milestones | offline claim stays "authored, unproven" until then |
| **Decisions come from ADRs, not questions** — anything ambiguous defaults to the stricter money/security option and is written down | no blocking | a wrong default costs one revert |
| **Quick wins absorbed into the next slice** rather than separate commits | fewer gate runs | unrelated lines in one commit (documented) |

Non-negotiables that slow us down on purpose: server recalculates every price, applied migrations are never
edited, no test is deleted or loosened, no control is hidden to get green.

---

## 2. Order of work and why this order

```
M0  foundation (audit gates, registry, security floor, compose authoring)
 └── M1 billing engine  ──┐
        (money must be provable before POS hardens on top of it)
 └── M2 working order  ───┤  (M1 and M2 schema work are independent → run in parallel)
        (the order record; blocks every M3 feature)
M3  POS completion (deals, split, returns, print queue, blind count, X/Z, history)
M4  KDS + realtime (kill 8 pollers)
M5  ledger + dashboard + reports (auditable numbers)
M6  local-first + offline (author here, prove on owner machine)
M7  security (RLS-from-user, cross-tenant matrix, 2FA, CSRF, secrets)
M8  advanced (spec §6.8)
M9  delivery readiness (docs, UAT, handover, adversarial review)
M10 stock (optional, only if the rest is green)
```

M1 before M3 because deals compute money; M5 after M3 because the journal needs final payment shapes;
M6 last-but-one because packaging needs a stable feature set.

---

## 3. Slice-by-slice plan (each line = one turn, one commit, gates green)

### M0 — foundation (3 slices)
| Slice | Deliverable | Gate |
|---|---|---|
| **M0.1** | Dead-UI gate into CI (`audit:ui`, `audit:surfaces`), quick wins: blind count (API stops returning `expectedMinor` for an open shift), print durability stub, `<Button>`-in-`<Link>` cleanup | tsc/lint/test/SQL |
| **M0.2** | Module registry + entitlements mapped onto existing `plans`/`plan_limits`; server-side gate used by POS nav; `module_registry` seeded; tests per module | + SQL suite |
| **M0.3** | Security floor: service-role inventory → allowlist test (`106` files audited, each justified or converted), CSRF double-submit for `/api/pos/*`, docker compose + hosted profile **authored** | + compose lint |

### M1 — billing (2 slices)
| Slice | Deliverable |
|---|---|
| **M1.1** | Stage pipeline (deals → discounts → service charge → tax → fee → rounding), `billingVersion`, deal + time-window pricing, golden examples from spec §5.3, `docs/billing.md` |
| **M1.2** | Property tests (fast-check 100k CI / 1M nightly), decimal.js oracle, ledger/idempotency/concurrency proofs, UI-to-total click test |

### M2 — working order (3 slices)
| Slice | Deliverable |
|---|---|
| **M2.1** | `order_drafts` + `order_line_events` + `row_version`, drafts API (POST/PATCH/DELETE first), server-side draft from first tap |
| **M2.2** | Drafts panel, undo/redo from line events, lock lease (table + draft), recovery after refresh |
| **M2.3** | Void-after-send with reason + manager PIN, cancel ticket, rounds/courses end-to-end |

### M3 — POS completion (4 slices, ~2 features each)
M3.1 deals in POS + gift cards · M3.2 returns/credit note from POS + refills · M3.3 print queue + retry +
blind count + X/Z · M3.4 order history, barcode, training mode, customer display.

### M4 — KDS + realtime (2 slices)
M4.1 state machine + transition guard + outbox resume · M4.2 SSE/Realtime replacing all 8 pollers.

### M5 — ledger (2 slices) · M6 — offline/packaging (2) · M7 — security (2) · M8 — advanced (2) · M9 — delivery (3) · M10 — stock (2, optional)

**Total: 25 slices** (23 without M10) — see `docs/PHASES-PLAN.md` for the numbered ledger (49.1 … 59.2).
At one slice per working day that is ~5 weeks wall-clock; compressed ≈ **3 weeks**.

---

## 4. What only the owner can do (3 items, batched)

1. **One `.env.local` run** on your machine at the end of M2: `npm run verify` + the M2 demo script, output
   pasted back. Without it, UI-level claims stay "wired, unproven".
2. **One Docker proof** at the end of M6: `docker compose up`, LAN HTTPS, cable-pull. You run, I read the log.
3. **One UAT pass** at the end of M9 with a real waiter on a tablet (spec §14 script).

Everything else — code, migrations, tests, docs, scans — runs here.

---

## 5. Evidence produced per milestone (spec §15)

Each milestone ends with a table in `docs/evidence/Mx.md`:
feature matrix delta · billing counts (golden/property/oracle tests, paisa mismatches = 0) · dead-UI report
(controls, dead = 0) · demo script result · counters (unit / SQL / e2e, service-role files, open defects).
`docs/DEFECTS.md` is the single register; a defect only closes with a test that reproduces it first.

---

## 6. Risk register (top 5) and mitigation

| Risk | Mitigation |
|---|---|
| Money drift between client preview and server total | single `priceCart` path server-side + oracle test; client display is advisory only |
| Draft/order record half-migrated (both `useState` and DB alive) | M2.1 ships with the old path removed in the same commit, guarded by a feature flag defaulting to new |
| Pollers → realtime flips at once and breaks KDS | M4.2 runs both transports one day with a counter comparing payloads, then deletes polling |
| Docker proof arrives wrong → M6 rework | compose is authored against the hosted profile first, so the offline path is the same code with a different URL |
| 106 service-role files hide a tenant leak | allowlist test fails on any new unlisted file; cross-tenant matrix in M7 is the second net |
