# Phase 52.1 — repair patcher (drift fix)

**Problem (client machine, 2026-12-07):** `npm run typecheck` → 27 errors, `npm test` → 14 failures.

Three files were still the old Phase 2 / Phase 27 versions while the components next to them were
Phase 30+:

| File | Client had | Needed |
|---|---|---|
| `apps/web/lib/pos/waiter.ts` | Phase 27 (no `WaiterModifier`, `groupsForItem`, `defaultSelection`, `validateSelection`, `selectionToModifiers`, `lineTotalMinor`) | Phase 31+ modifier-aware version |
| `apps/web/lib/kds/data.ts` | Phase 2 (`KitchenLine` without `course`/`firedAt`) | Phase 30 course-aware version |
| `apps/web/app/(pos)/waiter/page.tsx` | Phase 27 (no `serviceRequests`) | Phase 29 version |

Plus two repo-health items: `supabase/demo-saas-seed.sql` missing (manifest test) and a stale allowlist
entry for `apps/web/app/api/site/otp/route.ts` (the file on disk was older than the allowlist).

**Why it happened:** each phase patcher replaces only the files it carries. If an early patcher carried an
old copy of a lib file, and a later phase only carried the component that consumes it, the repo ends up
half-new/half-old. Nothing detected it because every patcher was verified against *this* repo, not the
client's.

**Fix in this phase:**

1. Repair patcher restores the authoritative copies (with backups).
2. **Drift guard**, so this class of bug cannot come back silently:
   - `scripts/file-hashes.json` — sha256 (16 chars) of all 648 tracked files.
   - `npm run hashes:make` — regenerate (every phase patcher runs the builder that refreshes it).
   - `npm run check:drift` — prints `GHAYAB` (missing) and `PURANI / BADLI HUI` (changed) files, exit 1.
   - `tests/unit/drift.test.ts` — 4 tests: manifest complete, every file present and matching, tools
     present, generator still uses `git ls-files`.

**Verification done here:** the exact broken state was reproduced in a scratch clone (files restored from
`e3dd4f9` for `waiter.ts`, `fff4d98` for `kds/data.ts`, demo seed deleted, stale allowlist entry added) —
`tsc` failed with the same 27 errors. After running `phase-52.1.mjs` the same clone: `tsc` 0, `npm test`
85 files / 1,505 pass, `check:drift` clean, `check:service-role` OK.
