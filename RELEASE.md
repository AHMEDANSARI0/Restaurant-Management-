# Release notes — restaurant POS

Generated: 2026-12-09 · 111 commits

Ye file `npm run release:notes` se banti hai — commit messages se, haath se nahi.

## Baqi commits

- **2026-12-09** `08e02d7` — chore: refresh file hashes for Phase 56
- **2026-12-09** `3eec217` — chore: refresh file hashes for Phase 55
- **2026-12-09** `d1da34b` — chore: refresh file hashes for Phase 54 (668 files)
- **2026-12-07** `01bf99d` — docs(m0): numbered phase ledger 49.1-59.2 (25 required + 2 optional), correct slice count
- **2026-12-07** `9c20839` — docs(m0): functional audit + fast delivery plan + dead-UI/surface scanners
- **2026-12-07** `ff87fef` — docs(m0): preflight report + ADR 0001 scope decisions + ADR 0002 billing verdict
- **2026-12-05** `f26211f` — chore: manifest refresh
- **2026-12-05** `5424466` — 48.7 fix: optional single-choice modifier ab toggle hai (radio nahi)
- **2026-12-05** `d37fbe5` — chore: manifest refresh (575 -> naye files)
- **2026-12-04** `334499b` — feat(qr): signed /t/<token> table route, rounds, order-again with refill policy, staff approval, abuse limits; old /m table cards retired (Phase 46.5)
- **2026-12-04** `5b91de7` — feat(ordering): busy pause, pickup slots, risk-based OTP, WhatsApp tracking, guest data export/anonymize (Phase 46.4)
- **2026-12-04** `dfe08bb` — feat(website): marketing site — delivery check, live menu filters, verified reviews, contact inbox, hreflang + gated rating schema (Phase 46.3)
- **2026-12-04** `ba92f26` — feat(website): theming presets, section registry v2, publish/rollback, consent + a11y gate (Phase 46.2)
- **2026-12-04** `a88f1b2` — feat(menu): dish media, variants, channel prices, allergens, reviews, contact inbox (Phase 46.1)
- **2026-12-04** `3822bd2` — feat(accounting): petty cash + fiscal invoice numbering (Phase 45.3)
- **2026-12-02** `b08ef82` — db: ek-paste file (0016+0017) + guide troubleshooting for P0001
- **2026-12-02** `b48c572` — fix(db): 0016/0017 preflight guards + db:check covers all 15 migrations (0016 se pehle 0017 chalane par saaf error)
- **2026-12-02** `2af9df6` — i18n: proper English + proper Urdu across the whole UI (no Roman Urdu), locale switcher on POS/KDS/public/auth, dictionary + tests
- **2026-12-02** `2e04821` — fix(db): supabase/grants.sql + 403/42501 diagnosis in doctor & conn; grants included in sql:all
- **2026-12-02** `8f6ab05` — feat(sql): npm run sql:all — all migrations ek file mein (SQL Editor ke liye)
- **2026-12-02** `f8c60dd` — chore(conn): clearer hint
- **2026-12-02** `106c88b` — fix(doctor): detect env file in wrong place + postgres URI in URL; add npm run conn
- **2026-12-02** `8215752` — fix(setup): friendlier hint when .env.example is renamed, always generate SESSION_SECRET
- **2026-12-01** `160be6a` — fix(setup): load root env, friendly setup page, npm run setup + doctor
- **2026-12-01** `c959ff5` — feat(discounts): coupon codes and manager-approved manual discounts
- **2026-12-01** `d43f2a9` — feat(reports): refunds, Z-report shift summary, sales reports + npm workspaces
- **2026-12-01** `4b424f7` — feat(payments): payments, cash shifts and business day close

_27 commits · 259 file changes_

## Phase 0

- **2026-12-01** `b0420c6` — Phase 0: foundation, verified

_1 commits · 87 file changes_

## Phase 1

- **2026-12-01** `0d3527b` — Phase 1: menu, billing engine, POS, offline order queue, gap-free numbering

_1 commits · 35 file changes_

## Phase 2

- **2026-12-01** `fff4d98` — Phase 2: KDS, KOT/receipt printing, menu admin with 86 control

_1 commits · 28 file changes_

## Phase 7

- **2026-12-01** `f7b934d` — Phase 7: public QR menu + guest self-ordering

_1 commits · 20 file changes_

## Phase 8

- **2026-12-01** `acffbc8` — Phase 8: inventory, recipes and cost control

_1 commits · 13 file changes_

## Phase 9

- **2026-12-01** `1714441` — Phase 9: customers, loyalty points and owner daily summary

_1 commits · 14 file changes_

## Phase 10

- **2026-12-02** `d33556c` — Phase 10: CSV import wizard + full tenant export

_1 commits · 14 file changes_

## Phase 10.1

- **2026-12-02** `0eca80d` — Phase 10.1: Excel (.xlsx) import + ghalat-rows CSV download

_1 commits · 7 file changes_

## Phase 11

- **2026-12-02** `0b9652e` — Phase 11: expenses + profit & loss + tax summary + dashboard munafa card

_1 commits · 15 file changes_

## Phase 12

- **2026-12-02** `28727c7` — Phase 12: WhatsApp/SMS notifications (outbox, templates en/ur, dispatch cron, admin page)

_1 commits · 25 file changes_

## Phase 13

- **2026-12-02** `eadf4a7` — Phase 13: multi-branch — branch switcher, branch management, branch_members, per-branch P&L comparison (0015_branches.sql)

_1 commits · 22 file changes_

## Phase 15

- **2026-12-02** `8bb108f` — Phase 15: campaigns — segments/consent snapshot, bulk WhatsApp/SMS via outbox, cron route, admin page

_1 commits · 19 file changes_

## Phase 16

- **2026-12-02** `e3bb62f` — Phase 16: owner-friendly admin — grouped plain-language nav + card dashboard (8 cards, alerts, technical tucked away)

_1 commits · 7 file changes_

## Phase 16.1

- **2026-12-02** `5f37a0a` — Phase 16.1: emoji hata kar SVG icons — har icon apne hi label ke saath (35 icons, 18 tests, 0 emoji in UI)

_1 commits · 17 file changes_

## Phase 17

- **2026-12-02** `0bbdb9a` — Phase 17: har page par ek line 'ye page kya karta hai' (24 pages, sidebar se match) + POS aasan (sirf Subtotal/Discount/Total, tax-service-rounding band, quick-buttons hataye)

_1 commits · 29 file changes_

## Phase 18

- **2026-12-02** `cb0e01d` — Phase 18: halka minimal shell — chhoti icon-only sidebar (descriptions hata kar dropdowns), mobile menu, light/minimal default theme, aur role gate (waiter/kitchen sirf POS/KDS, admin band)

_1 commits · 15 file changes_

## Phase 19

- **2026-12-02** `86bb6b8` — Phase 19: POS phone-friendly — cart slide-up sheet (ek hi panel), bottom total + View cart bar, Esc/scroll lock, compact header, bare tap targets

_1 commits · 4 file changes_

## Phase 20

- **2026-12-02** `a855082` — Phase 20: PWA offline — sw v3 (pages network-first + /offline fallback, API never cached), install prompt, offline banner, asli icons + manifest, POS menu IndexedDB cache

_1 commits · 16 file changes_

## Phase 21

- **2026-12-02** `0843a7e` — Phase 21: hardening — audit viewer, rate limits, backup/restore runbook, load test

_1 commits · 17 file changes_

## Phase 22

- **2026-12-02** `74812e3` — Phase 22: dine-in tables + har table ka QR

_1 commits · 20 file changes_

## Phase 23

- **2026-12-02** `b301e27` — Phase 23: table service — waiter assignment, table move / merge

_1 commits · 12 file changes_

## Phase 24

- **2026-12-03** `7c05293` — Phase 24: ek bill kai log — split bill + table bill screen

_1 commits · 7 file changes_

## Phase 25

- **2026-12-03** `78e7b6c` — Phase 25: install verify — tests generated files par depend nahi, missing file check

_1 commits · 6 file changes_

## Phase 26

- **2026-12-03** `c7f654a` — Phase 26: repair installer + expected files list (poori copy jaanch)

_1 commits · 5 file changes_

## Phase 27

- **2026-12-03** `aac4eef` — Phase 27: waiter ka phone view — mez chuno, item tap, kitchen bhejo

_1 commits · 9 file changes_

## Phase 28

- **2026-12-03** `2c67459` — Phase 28: "No intl context found" crash fix

_1 commits · 7 file changes_

## Phase 29

- **2026-12-03** `3082659` — Phase 29: item-wise split — har guest apni cheez ka paisa

_1 commits · 14 file changes_

## Phase 30

- **2026-12-03** `e3dd4f9` — Phase 30: course timing — starters pehle, mains fire karne par

_1 commits · 17 file changes_

## Phase 31

- **2026-12-03** `be17308` — Phase 31: waiter screen par modifiers (size, extra cheese)

_1 commits · 6 file changes_

## Phase 32

- **2026-12-03** `0337127` — Phase 32: waiter ka offline queue — net jaye to order zaya nahi

_1 commits · 5 file changes_

## Phase 33

- **2026-12-03** `54a062a` — Phase 33: ek line do-tin logon mein — aadhi plate ka hissa

_1 commits · 5 file changes_

## Phase 34

- **2026-12-03** `bf93e11` — Phase 34+35: POS course chips + do reports (waiter performance, tax summary)

_1 commits · 10 file changes_

## Phase 36

- **2026-12-03** `f487321` — Phase 36: ESC/POS direct print — printer se seedha, browser dialog ke baghair

_1 commits · 10 file changes_

## Phase 37

- **2026-12-03** `111f506` — Phase 37: autostart + roz ka backup + delivery tracking aur WhatsApp bot

_1 commits · 26 file changes_

## Phase 38

- **2026-12-03** `9d1dd4c` — Phase 38: table session, guest session, QR risk confirmation aur service requests

_1 commits · 23 file changes_

## Phase 39

- **2026-12-03** `44d2bab` — Phase 39: group cart (ek table, kai phone) aur guest-wise bill split

_1 commits · 21 file changes_

## Phase 40

- **2026-12-03** `18b9ed5` — Phase 40: reservations aur waiting list (seated par session khud khulti hai)

_1 commits · 17 file changes_

## Phase 41

- **2026-12-03** `a1943ea` — Phase 41: customer website (pages, sections, SEO, sitemap)

_1 commits · 21 file changes_

## Phase 42

- **2026-12-03** `042da40` — Phase 42: delivery zones, fee/minimum aur checkout

_1 commits · 18 file changes_

## Phase 43

- **2026-12-03** `d655599` — Phase 43: add-on order after payment (second round on the same table)

_1 commits · 14 file changes_

## Phase 44

- **2026-12-04** `06d606c` — Phase 44: supplier payables — bills, payments and ageing

_1 commits · 13 file changes_

## Phase 45

- **2026-12-04** `998a4ca` — Phase 45: accounting close-out (locked periods + cash book ledger with CSV export)

_1 commits · 14 file changes_

## Phase 45.1

- **2026-12-04** `a27fbfb` — Phase 45.1: table bill payment claim — customer pays, staff verifies

_1 commits · 18 file changes_

## Phase 45.2

- **2026-12-04** `a807373` — Phase 45.2: credit notes + recurring expenses

_1 commits · 19 file changes_

## phase 46.6

- **2026-12-04** `9b592cd` — phase 46.6: website admin W4 — branding, publish/rollback + versions, reviews, inbox, recipe link

_1 commits · 20 file changes_

## phase 46.7

- **2026-12-04** `893bdfb` — phase 46.7: demo sites — 3 seed sites (demo, demo-desi, demo-cafe), reset RPC + admin demo card

_1 commits · 11 file changes_

## phase 47.1

- **2026-12-04** `2c762cc` — phase 47.1: plans + limits + enforcement (trigger, read-only guard), tenant billing page, platform plan desk + support tickets

_1 commits · 19 file changes_

## phase 47.2

- **2026-12-04** `75b90cc` — phase 47.2: subscription invoices + dunning + MRR (generate, pay, reminders, past_due cron)

_1 commits · 12 file changes_

## phase 47.3

- **2026-12-04** `80dcd08` — phase 47.3: support replies (owner <-> platform), announcements + tenant help desk, growth metrics

_1 commits · 17 file changes_

## phase 47.4

- **2026-12-04** `e0b75d3` — phase 47.4: onboarding checklist (6 steps, real data) + platform tenant-health / churn panel

_1 commits · 14 file changes_

## phase 47.5

- **2026-12-04** `607266d` — phase 47.5: credit notes (refund/discount), tenant data export (JSON) + offboarding (anonymise / wipe)

_1 commits · 17 file changes_

## phase 47.6

- **2026-12-05** `982044e` — phase 47.6: demo SaaS seed (3 pilot tenants, invoices, dunning, tickets, announcements) + cleanup RPC

_1 commits · 2 file changes_

## phase 48.1

- **2026-12-05** `ef8c9fc` — phase 48.1: khata (customer credit ledger) — limit, charge, recovery, writeoff, FIFO aging + register UI

_1 commits · 14 file changes_

## phase 48.2

- **2026-12-05** `7550f43` — phase 48.2: dish depth — photo upload (menu-media), half/full variants, channel price, tags + allergens, site photo/variant render

_1 commits · 17 file changes_

## phase 48.3

- **2026-12-05** `b328342` — phase 48.3: website cart + checkout — site_order_context/quote/place_order (server-side pricing), cart bar, checkout page, order confirmation

_1 commits · 16 file changes_

## phase 48.4

- **2026-12-05** `985444a` — phase 48.4: online payment (honest) — site_payment_view (online methods only), website order claim form, admin queue shows source + phone; no gateway claimed

_1 commits · 11 file changes_

## phase 48.5

- **2026-12-05** `c231da6` — phase 48.5: site order CTA + polish for the website cart flow

_1 commits · 3 file changes_

## phase 48.6

- **2026-12-05** `e278ed5` — phase 48.6: kitchen board shows the website order's requested time
- **2026-12-05** `8e6b8c2` — phase 48.6: website order slots + OTP

_2 commits · 15 file changes_

## phase 48.7

- **2026-12-05** `287058e` — phase 48.7: website cart item modifiers + POS hydration fix (CSP)

_1 commits · 16 file changes_

## phase 49

- **2026-12-07** `7c5effc` — phase 49: M0 foundation — module registry/entitlements, service-role allowlist, CSRF, compose authored, blind count, CLI

_1 commits · 35 file changes_

## phase 50

- **2026-12-07** `10de203` — phase 50: 100k billing proof runner (cross-platform) + phase-50 patcher source
- **2026-12-07** `aa6c165` — phase 50: billing engine v2 — versioned snapshot, deals, fees, cash rounding, 100k property + 100k oracle

_2 commits · 18 file changes_

## phase 51

- **2026-12-07** `f593fdf` — phase 51: migration order list mein 0052-0054 shamil (combine-migrations warning khatam)
- **2026-12-07** `b4a8e7a` — phase 51: server-side working order — drafts, row_version, lock lease, line events, void rules

_2 commits · 19 file changes_

## phase 52

- **2026-12-07** `7980f79` — phase 52: 0055 migration order list mein (combine warning khatam)
- **2026-12-07** `de8c916` — phase 52: POS completion — kitchen rounds, edit-after-send, clear order, history, second display, training mode, barcode

_2 commits · 27 file changes_

## phase 52.1

- **2026-12-09** `3f585f7` — phase 52.1: manifest khud ko hash na kare (stable regeneration, 652 files)
- **2026-12-09** `093f01a` — phase 52.1: drift guard — file hash manifest + check:drift + repair evidence

_2 commits · 8 file changes_

## phase 53

- **2026-12-09** `2adbffe` — phase 53: generated artifacts hash manifest se bahar (jhoota drift khatam)
- **2026-12-09** `de283b8` — phase 53: hashes manifest refresh
- **2026-12-09** `e90ff15` — phase 53: live kitchen — station routing, SSE stream, stage machine, timers, rush, allergies

_3 commits · 26 file changes_

## Phase 54

- **2026-12-09** `3e4e649` — Phase 54: double-entry ledger core + neutral POS palette

_1 commits · 30 file changes_

## Phase 55

- **2026-12-09** `b8bd73e` — Phase 55: reports depth (11 kinds, X/Z, reconcile) + ledger reads + tip pool + backfill

_1 commits · 33 file changes_

## Phase 56

- **2026-12-09** `5526e7f` — Phase 56: offline day (outbox, conflicts, print queue, SW update, device lease) + KDS rounds

_1 commits · 31 file changes_

## Phase 57

- **2026-12-09** `3f0013d` — Phase 57: hashes regenerated
- **2026-12-09** `8bcf28a` — Phase 57: security hardening (idle auto-lock, lock screen + quick switch, permission matrix, TOTP 2FA, PII masking, RLS audit)

_2 commits · 42 file changes_

## Phase 58

- **2026-12-09** `bbd9629` — Phase 58 — hash manifest (774 files @ 351ff46)
- **2026-12-09** `351ff46` — Phase 58 — advanced: entitlements on every channel, printer routing, branch prices, deals, gift cards, alerts, manager overrides, scanner/RTL

_2 commits · 72 file changes_

## Phase 59

- **2026-12-09** `ee06264` — Phase 59 — hash manifest (798 files @ 4854a95)
- **2026-12-09** `4854a95` — Phase 59 — hash manifest
- **2026-12-09** `1cd07d8` — Phase 59 — delivery readiness: ek command verify, e2e specs, docs, backup proof, load smoke, PDF invoice

_3 commits · 39 file changes_

## Phase 60

- **2026-12-09** `38735e9` — Phase 60 — manifest + file hashes (810 files @ 920e23c) + release notes
- **2026-12-09** `920e23c` — Phase 60 — stock v1 (auto-deduct, wastage, auto-86, costing, CSV) + v1.0 honesty

_2 commits · 36 file changes_

---

## Kya is release mein nahi hai (jaan boojh kar)

- Payment gateway — owner ka faisla: koi gateway nahi, "paid" sirf cash/claim/proof se.
- Custom domain — tenant slug/subdomain hi.
- Email/SMS bhejna — notifications sirf outbox mein banti hain (koi provider nahi jura).
- POS par khata/udhaar button — owner ke kehne par chhora (DB mojood hai).
- Urdu item names PDF mein — PDF ka built-in font Urdu nahi likhta (A4 print page par chalti hai).
