# Phase ledger — 49.1 se aage (serial, numbered)

Spec: `MASTER-PROMPT-v3.md` · Audit: `docs/FUNCTIONAL-AUDIT.md` · Decisions: `docs/adr/0001`, `docs/adr/0002`
Repo ab Phase **48.7** par hai, is liye numbering **49** se shuru hoti hai aur milestones ke andar chalti hai.

**Total: 25 laazmi phases + 2 optional (stock) = 27.**
(Neeche wazeh kiya gaya hai ke pehle likhe "22 slices" ghalat ginti thi — sahi 25 hain.)

Har phase ek **installer script** ki shakal mein aayega — jaisa `phase-47-complete.mjs` / `phase-48.1.mjs` tha.
Koi zip nahi.

---

## 0. Delivery format (har phase aisa aayega)

```
phase-49.1.mjs          <- aap chalayein: node phase-49.1.mjs   (repo root se)
PHASE-49.1.md           <- kya badla, kaunsi files, kaise verify, kaise rollback
```

Installer 4 kaam karta hai, is order mein:

1. **Files likhta hai** (nayi files add, mojooda files patch — patch tab hi jab exact anchor mile, warna "anchor not found" keh kar ruk jata hai; andha overwrite nahi).
2. **Migration likhta hai** `supabase/migrations/00XX_*.sql` mein — applied migration ko chhoota nahi (expand-and-contract).
3. **SQL suite + unit test** usi phase mein aate hain, taake phase green hi land ho.
4. **Verify output print karta hai**: `npm run typecheck && npm run lint && npm test && npm run audit` chalane ki hidayat + har file ka sha256, taake aap confirm kar sakein ke file waqai badli.

Rollback: har phase ke saath `git diff` clean commit ban jata hai, is liye `git revert <sha>` kafi hai. Aap ke machine par git nahi bhi ho to `PHASE-x.md` mein "purani file wapas" block hota hai.

**Proof kahan hota hai:**

| Kaam | Yahan (sandbox) | Aap ki machine |
|---|---|---|
| Code, migration, tests, scanners, docs | ✅ main chalata hoon | — |
| `npm test`, `tsc`, `eslint`, SQL suites | ✅ main | aap verify kar sakte hain |
| Asli browser + DB ke click tests | ✗ (yahan DB/browser nahi) | ✅ aap ek dafa chalayenge |
| Docker / LAN HTTPS / cable-pull | ✗ | ✅ M6 ke aakhir par ek dafa |

---

## 1. Phase list (25 laazmi + 2 optional)

### M0 — Foundation (spec §13 M0)

| Phase | Naam | Kya banega | Saboot |
|---|---|---|---|
| **49.1** | Quick wins + audit gate | Shift **blind count** (open shift par API `expectedMinor` na de), print **queue + retry** (`print_jobs` table + agent failure record + reprint), 5 jagah `<Button>`-in-`<Link>` saaf, dead-UI gate CI mein, POS→pay→shift→day-close ke **5 click tests** | yahan: tsc/lint/test/SQL · aap: click tests |
| **49.2** | Module registry + entitlements | `modules` + `tenant_modules` + `plan_modules`, seed, **server-side** guard, nav gating, POS-only tenant par frozen modules band, per-module tests | yahan |
| **49.3** | Security floor + packaging authored | 106 service-role files ka inventory + **allowlist test** (naya file bina justification = fail), `/api/pos/*` par **CSRF double-submit**, POS APIs par rate limits, `docker-compose.yml` + profiles + Caddy authored | yahan: tests · aap: compose (M6 mein) |

### M1 — Billing (spec §5, §13 M1) — *yeh green hone tak aage kuch nahi*

| Phase | Naam | Kya banega | Saboot |
|---|---|---|---|
| **50.1** | Billing engine v2 | Stage pipeline (deal → discount → service charge → tax → fee → rounding), **deals/combos**, **time-window pricing**, `billingVersion` snapshot, spec §5.3 ke golden examples, `docs/billing.md` | yahan |
| **50.2** | Proofs | **fast-check** property (CI 100k / nightly 1M), **decimal.js oracle**, idempotency + concurrency, refund reversal (proportional), UI-to-total test | yahan |

### M2 — Working order (spec §6.1, §13 M2) — *POS ka dil*

| Phase | Naam | Kya banega | Saboot |
|---|---|---|---|
| **51.1** | Order record | `order_drafts` + `order_line_events` + `row_version` + lock lease; drafts API ka **PATCH/DELETE** (app mein pehla), pehle tap se server draft | yahan + aap: click |
| **51.2** | Drafts UI | Drafts panel, undo/redo (line events se), refresh ke baad recovery, lock conflict message | yahan + aap: click |
| **51.3** | Void / cancel / rounds | Void-after-send (reason + manager PIN + audit entry), cancel ticket, rounds & courses end-to-end | yahan + aap: click |

### M3 — POS completion (spec §6.2, §13 M3)

| Phase | Naam | Kya banega |
|---|---|---|
| **52.1** | Deals + gift cards | POS mein deals/combos lagana, gift card issue/redeem with ledger |
| **52.2** | Returns + refills | POS se return → credit note (honest-money rule), refill flow |
| **52.3** | Print + shift | Print queue ka UI (status, retry, reprint), shift **denominations + blind count**, **X-report**, Z-report, day-close integration |
| **52.4** | History + extras | Order history screen, barcode/shortcut mode, training mode, customer display |

### M4 — KDS + realtime (spec §6.3, §13 M4)

| Phase | Naam | Kya banega |
|---|---|---|
| **53.1** | KDS state machine | Stations, explicit transitions + guard, course fire, outbox resume |
| **53.2** | Realtime | SSE/Realtime, **8 pollers delete**, reconnect/resume test, latency measurement |

### M5 — Ledger + reports (spec §6.5, §13 M5)

| Phase | Naam | Kya banega |
|---|---|---|
| **54.1** | Double-entry journal | Posting rules (payments/refunds/expenses/tips), backfill, invariant tests (debits = credits per event) |
| **54.2** | Dashboard + reports | Live dashboard, daybook, per-tender/per-branch reconciliation, exports journal se, owner summary |

### M6 — Local-first + offline (spec §9, §13 M6)

| Phase | Naam | Kya banega |
|---|---|---|
| **55.1** | Packaging | `docker-compose` (postgres + auth + rest + studio + web + print agent), Caddy LAN HTTPS, env profiles, autostart, backup |
| **55.2** | Offline + restore | Offline writes ka queue replay + conflict rules, power-loss recovery, `docs/RESTORE.md` **actually executed drill**, update/rollback procedure |

### M7 — Security (spec §10, §13 M7)

| Phase | Naam | Kya banega |
|---|---|---|
| **56.1** | RLS from user | Request paths se service-role hatao (user-scoped client), allowlist sirf justified jagah, RLS cross-tenant matrix har table × role |
| **56.2** | 2FA + rest | **TOTP 2FA**, impersonation with audit, rate limits everywhere, upload tests, dependency audit, secret scanning |

### M8 — Advanced (spec §6.8, §13 M8) — *jo waqt mile, test ke saath*

| Phase | Naam | Kya banega |
|---|---|---|
| **57.1** | Table + money advanced | Course hold-and-fire per table, seat-based ordering/per-seat bills, manager override flows, cash-in-transit handover |
| **57.2** | Ops advanced | Tip pooling + distribution report, rider cash settlement, multi-printer routing + fallback + label printing, multi-branch central menu/price overrides, fraud & anomaly alerts |

### M9 — Delivery readiness (spec §14, §13 M9)

| Phase | Naam | Kya banega |
|---|---|---|
| **58.1** | Docs pack | `docs/DEFECTS.md`, runbook, handover guides (ur + en), known-limits list, changelog, licences |
| **58.2** | Proof runs | Rush-hour sim (6 devices, 40 concurrent), wrong-configuration tests, hardware test pages (print/drawer/scanner), adversarial review 10 scenarios |
| **58.3** | UAT + handover | Day-in-the-life UAT script (3 shifts, 60 orders), final evidence pack, 10-step demo script 3 contexts |

### M10 — Stock (optional, sab green hone ke baad)

| Phase | Naam | Kya banega |
|---|---|---|
| **59.1** | Stock core | Stock on hand, sale se depletion, purchase → inventory |
| **59.2** | Stock reports | Counts, variance, recipe costing, stock reports |

---

## 2. Serial order aur dependencies (kya kya rokta hai)

```
49.1 → 49.2 → 49.3            (foundation; 49.2 ke bina entitlements kahin nahi lagte)
        ↓
      50.1 → 50.2             (billing; 50.2 green hone tak POS par deals nahi)
        ↓
      51.1 → 51.2 → 51.3      (order record; 52.x ka sab kuch isi par khara hai)
        ↓
      52.1 → 52.2 → 52.3 → 52.4
        ↓
      53.1 → 53.2
        ↓
      54.1 → 54.2
        ↓
      55.1 → 55.2   (aap ki machine par proof)
        ↓
      56.1 → 56.2
        ↓
      57.1 → 57.2   (ya "defer" likh kar 58 par jaana — spec kehta hai record karo)
        ↓
      58.1 → 58.2 → 58.3
        ↓
      59.1 → 59.2   (optional)
```

**Sirf ek jagah parallel kaam hota hai** (mere ek turn ke andar, aap ke liye serial hi rehta hai):
50.1 ki migration work aur 51.1 ka schema — dono independent hain, is liye 50.1 aur 51.1 kuch hisson mein ek hi turn
mein likhe ja sakte hain. Aap ko phase script phir bhi **alag alag** milega (audit trail saaf rahe).

**Waqt ka andaza:** 25 phases. 49.x–51.x chhote hain (1 turn each = 8 turns). 52.x sab se bhaari (4 phases × ~2 turn = 8).
Baqi 13 phases ~1 turn each. **Total ~29–30 kaam ke turns.** Roz 1 turn = ~6 hafta; roz 2 turn = ~3 hafta.

---

## 3. Correction (honesty note)

`docs/PLAN.md` mein maine "22 slices" likha tha — **woh ghalat ginti thi**. Sahi ginti: M0=3, M1=2, M2=3, M3=4,
M4=2, M5=2, M6=2, M7=2, M8=2, M9=3 → **25 laazmi**, plus M10 ke 2 optional = **27**. PLAN.md theek kar diya gaya hai.

---

## 4. Pehla phase (49.1) — aaj ka kaam

1. `print_jobs` migration + `lib/print/queue.ts` + agent retry + reprint button.
2. Shift close: `GET /api/pos/shifts` open shift ka `expectedMinor` na bheje; close hone ke baad hi variance dikhe (blind count).
3. 5 × `<Button>`-in-`<Link>` → styled `Link` (invalid nesting khatam).
4. `docs/DEAD-UI.md` CI gate (ho chuka) + 5 click tests POS→pay→shift→day-close.
5. Aakhri mein `phase-49.1.mjs` + `PHASE-49.1.md` aap ko.
