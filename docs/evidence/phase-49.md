# Phase 49 (M0) — evidence pack

Date: 2026-12-05 · Repo HEAD before phase: `f26211f` (+ docs `9c20839`) · Sandbox gates all green.

## What M0 required (spec §13) and where it stands

| M0 item | Status | Evidence |
|---|---|---|
| Preflight (§0.2) | ✅ | `docs/M0-PREFLIGHT.md` — tsc 0, eslint 0, 1,385/1,385 tests, 46/46 SQL |
| Functional Audit Report + repair-or-rebuild verdicts | ✅ | `docs/FUNCTIONAL-AUDIT.md` |
| Migrations 0050 + 0051 applied | ✅ | 51 → now 52 migrations, `all-migrations.sql` regenerated |
| Docker compose + hosted profile | ✅ authored / ⏳ unproven | `deploy/docker-compose.yml` (6 services, YAML parse OK), `deploy/Caddyfile`, `deploy/web.Dockerfile`, `docs/LOCAL-FIRST.md`. No Docker daemon here → proof in Phase 55 |
| Service-role inventory + allowlist test | ✅ | `scripts/service-role-allowlist.json` (107 files, each with a reason), `scripts/check-service-role.mjs`, `tests/unit/service-role-allowlist.test.ts` (4 tests) |
| Module registry + entitlements on existing plans | ✅ | `supabase/migrations/0052_modules.sql`, `apps/web/lib/modules/{registry,access}.ts`, `tests/security/modules.sql` (47th suite), `tests/unit/modules.test.ts` (15 tests) |
| CSRF | ✅ | `apps/web/lib/http/origin.ts`; guard applied to 11 mutating handlers (`/api/pos/*`, `/api/kds/*`, `/api/print/escpos`); `tests/unit/origin.test.ts` (9 tests) |
| Dead-UI detector harness | ✅ | `scripts/audit-ui.mjs` — 406 interactive elements, 0 dead, 0 fake markers |
| CLI | ✅ | `npm run cli -- modules \| service-role \| counts \| demo` |
| Real Playwright setup | ✅ authored / ⏳ owner run | `tests/e2e/pos-day.spec.ts` (6 checks incl. blind count + CSRF 403) |
| CI | ✅ | `.github/workflows/ci.yml` = lint, typecheck, test, **audit**, **service-role**, psql suites, build |

**M0 ke extra do fixes** (audit defects #4 and the a11y smell):
- **Blind count** — `loadShiftSummary` ab khuli shift par `expectedMinor = null` bhejta hai; panel count se pehle figure na dikhaye.
- `<Button>`-in-`<Link>` — Phase 49 mein **nahi** hua, Phase 52.4 (a11y pass) mein jayega; defect list mein khula hai.

## Counters (before → after)

| Counter | Before | After |
|---|---|---|
| Migrations | 51 | **52** |
| SQL suites | 46 | **47** (all pass) |
| Unit tests | 1,385 | **1,413** (78 files) |
| Dead controls | not measured | **0** of 406 |
| Service-role files | 106 (unlisted) | **107, all allowlisted with reasons** |
| Mutating routes with CSRF guard | 0 | **11** |
| e2e specs | 1 | **2** (authored; run on owner machine) |
| Modules in registry | 0 | **22** (7 core, 8 feature, 7 frozen) |

## Proofs that ran here vs on the owner machine

| Proof | Where |
|---|---|
| `tsc --noEmit`, `eslint .` | ✅ here (0 errors) |
| `npm test` 1,413 | ✅ here |
| `npm run check:service-role` | ✅ here (107/107) |
| `npm run audit` | ✅ here (406 / 0 dead) |
| `tests/security/modules.sql` via PGlite | ✅ here (47/47) |
| `playwright test pos-day` | ⏳ owner machine (needs DB + browser) |
| `docker compose up` | ⏳ owner machine (Phase 55) |

## Honest gaps

1. Playwright spec **likhi** hai magar yahan chali nahi — is liye "POS flow saboot ke sath chalta hai" ka dawa abhi nahi.
2. Entitlements **library + DB + tests** ke sath mojood hain; nav/route par enforce karna Phase 52/56 mein hota hai (POS-only tenant ke liye `khata` aur frozen modules tab tak UI se hide nahi hue).
3 `.env.example` mein JWT keys placeholder hain — asli keys generate karne ka tareeqa `docs/LOCAL-FIRST.md` mein likha, magar chala kar nahi dekha.
