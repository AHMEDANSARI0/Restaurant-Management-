# M0 audit pack — install (3 steps, ~1 minute)

Yeh pack aap ke local repo `D:\restaurant-saas` mein 7 files daalta hai + `package.json` aur CI patch karta hai.
Kuch delete nahi hota, kuch overwrite sirf in 7 files mein hota hai.

## Steps

1. Is folder ko **`D:\restaurant-saas` ke andar** rakhein (masalan `D:\restaurant-saas\m0-audit-pack\`).
2. `cmd` mein repo root par ja kar:
   ```
   cd D:\restaurant-saas
   node m0-audit-pack\install-m0-audit-pack.mjs
   ```
3. Chalayein:
   ```
   npm run audit
   ```
   Do files banengi: `docs\DEAD-UI.md` aur `docs\SURFACES.md`. Numbers wahi aane chahiye jo report mein hain
   (406 interactive elements, 0 dead, 78 pages, 37 API routes).

## Pack ke andar kya hai

| Path | Kya hai |
|---|---|
| `scripts/audit-ui.mjs` | dead-control / fake-behaviour scanner (M0 gate) |
| `scripts/audit-surfaces.mjs` | page × data × write-path × API × test scanner |
| `docs/FUNCTIONAL-AUDIT.md` | Functional Audit Report (module verdicts, 14 defects, repair-vs-rebuild) |
| `docs/PLAN.md` | 22-slice fast plan |
| `docs/M0-PREFLIGHT.md` | preflight ke raw results |
| `docs/adr/0001`, `0002` | owner decisions + billing verdict |

## Agar script na chalayein (manual)

Files manually copy kar dein (`scripts\`, `docs\`), phir `package.json` ke `scripts` mein yeh 3 lines add karein:

```json
"audit:ui": "node scripts/audit-ui.mjs",
"audit:surfaces": "node scripts/audit-surfaces.mjs",
"audit": "npm run audit:ui && npm run audit:surfaces"
```
