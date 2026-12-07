# M0 preflight — raw results

Repo: `/home/user/restaurant-saas` · HEAD `f26211f` (Phase 48.7) · working tree clean
Run on: 2026-12-05, this workspace (Linux, Node 20.20.2, no Docker daemon, 2 GB RAM)

---

## 0. Repo state check (master prompt §0.2.1)

| Check | Result |
|---|---|
| `git log -1` | `f26211f chore: manifest refresh` ✅ |
| Migrations | **51** files, `0001` → `0051_site_cart_modifiers.sql` ✅ |
| `0050_site_slot_otp.sql` present | ✅ |
| `0051_site_cart_modifiers.sql` present | ✅ |
| Phase 48.7 CSP fix present | ✅ (`middleware.ts` → `devEval`, `'unsafe-eval'` dev only) |
| `supabase/all-migrations.sql` | up to date (contains 0051) ✅ |

**Verdict: correct repository. Continue.**

---

## 1. Gates (raw)

```
$ cd apps/web && npx tsc --noEmit
(no output)                                    exit 0   ← zero type errors

$ cd apps/web && npx eslint .
(no output)                                    exit 0   ← zero lint errors

$ npm test
 Test Files  75 passed (75)
      Tests  1385 passed (1385)
   Duration  17.00s

$ node tools/sqlcheck/runsuites.mjs
46/46 suites pass

$ npm run build   (type-check step handled separately, see note)
 ✓ Compiled successfully · 78 pages
 BUILD-FULL

$ npm run budget
OK   JS chunks (total): 1395 KB / 1500 KB
OK   JS largest chunk: 214 KB / 300 KB
OK   CSS: 40 KB / 90 KB

$ npm run doctor
── 1. Env (keys) ──
  FAIL  NEXT_PUBLIC_SUPABASE_URL set nahi / keys placeholder      ← expected: no .env.local in this workspace
  FAIL  SESSION_SECRET chhota/placeholder hai
  WARN  NEXT_PUBLIC_APP_URL set nahi · DEV_TENANT_SLUG set nahi
── 2. Files / migrations ──
  OK    migrations: 51 (aakhri: 0051_site_cart_modifiers.sql)
  OK    all-migrations.sql up to date
  OK    repo ki zaroori files maujood hain
  OK    service worker staff pages cache nahi karta
── 3. Database ──  WARN  DB check skip — Supabase keys nahi milein
── 5. Chalti hui app ──  WARN  dev server band hai — live checks skip
FAIL: 4   WARN: 5
```

**Build note (honest):** `next build`'s internal `Checking validity of types` step cannot complete on this
2 GB machine without swap (it stalls, not fails). Type safety is therefore verified by the separate
`tsc --noEmit` run above (exit 0), and the bundle/static generation was built with type-check suppressed
**for this workspace run only** (`next.config.ts` restored immediately, `git diff` empty).
`npm run doctor` env FAILs are expected: this workspace holds no credentials.

---

## 2. Audit claims from the master prompt — re-verified at `f26211f`

| # | Claim in prompt §0.1 | Measured now | Verdict |
|---|---|---|---|
| 1 | Snapshot: `tsc` failed, 13 tests failed (waiter-modifiers, sessions, install-health) | `tsc` exit 0; 1,385/1,385 unit tests pass; 46/46 SQL suites pass. `KitchenLine` **does** carry `course` and `firedAt` (added Phase 30) | **Stale** — describes the Phase 48.5 zip (migrations ≤ 0049), not this HEAD |
| 2 | POS working order is local `useState` only; no server drafts/hold/undo | Confirmed: `components/pos/pos-terminal.tsx` keeps `cart` in `useState`; nothing persists a draft | **True** → M2 |
| 3 | `/api/pos/orders` has POST only; no edit/void/cancel routes | Confirmed: single `export async function POST` | **True** → M2/M3 |
| 4 | `packages/billing` 273 lines, no basis points, no largest remainder, no deals, no time-window | File is exactly **273** lines ✔. Basis points **are** used (`rateBps`, `mulDivRound`, inclusive formula) ✘. Largest-remainder **is** implemented in `packages/money` `allocate()` (145 lines) and used for discount/service-charge allocation ✘. Deals, time-window pricing, versioned snapshot, refund reversal API, split API, property/oracle suites — **absent** ✔ | **Partly wrong** — see ADR 0002 (extend, don't restart) |
| 5 | No `fast-check`, no oracle, no journal, no `row_version`, no 2FA, no CSRF, no compose, 3 e2e specs, no dead-UI detector | All absent ✔ — except: Playwright **specs = 1** (not 3) and a CI workflow **does exist** (`.github/workflows/ci.yml`: lint, typecheck, test, npm audit, psql suites, build) | **True with 2 corrections** |
| 6 | ~170 files use service-role/admin client; RLS on ~44 tables | **106** files in `apps/web` import the admin client / `SERVICE_ROLE`. RLS: 46 tables, 97 policy statements | **Number corrected to 106** |
| 7 | Realtime is polling | 8 `setInterval` sites (POS table status, KDS, dashboard) | **True** → M4 |
| 8 | Website builder, QR ordering, platform console exist (out of scope, frozen) | Confirmed: `/site/*`, `/t/*`, `/m/*`, `/platform/*`, campaigns, dunning | **True** — frozen per ADR 0001 |

---

## 3. Counters at start of M0

| Counter | Value |
|---|---|
| Unit tests | 1,385 (75 files) |
| SQL security suites | 46 |
| e2e Playwright specs | 1 |
| Service-role call sites (files) | 106 |
| Dead controls known | not yet measured (detector not built) |
| Open defects | 0 recorded (no `docs/DEFECTS.md` yet) |
| Migrations | 51 |
| Pages / API routes | 78 / 37 |
