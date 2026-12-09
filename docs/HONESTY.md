# HONESTY — v1.0 ka sach (har hissa: kya hai, kya nahi)

Ye file **marketing nahi** hai. Har line ka saamne saboot (test, file, command) likha hai.
Jahan kuch nahi chala, wahan saaf "nahi chala" likha hai.

Aakhri update: Phase 60 (v1.0 tag).

---

## 1. POS / order

| Cheez | Haal | Saboot |
| --- | --- | --- |
| Dine-in, takeaway, delivery order | Chalta hai | `tests/unit/order-*`, `runsuites.mjs` SQL suites |
| Split bill, merge, shift table | Chalta hai | `tests/security/*.sql` |
| Hold / course fire (KOT) | Chalta hai | `lib/print/*` tests |
| Offline order queue (ek browser) | Chalta hai, 200 order tak smoke | `docs/LIMITS.md` |
| **500+ offline order** | **Test nahi hua** | — |
| Gift card / khata offline | **Nahi chalta** (by design) | LIMITS |

## 2. Paisa

| Cheez | Haal | Saboot |
| --- | --- | --- |
| Cash / card / split payment, tip, discount | Chalta hai | `tests/security/payments*.sql` |
| Refund, credit note, void | Chalta hai (record hota hai) | SQL suites |
| **Online gateway (JazzCash/Stripe)** | **Nahi hai** | LIMITS |
| **Double-entry GL / trial balance** | **Nahi hai** | LIMITS |

## 3. Print

| Cheez | Haal | Saboot |
| --- | --- | --- |
| Browser receipt / A4 invoice | Chalta hai | `tests/unit/print-documents.test.ts` |
| ESC/POS receipt + KOT, routing per station | Bytes bante hain, agent ko jate hain | `tests/unit/escpos.test.ts` |
| Urdu item naam printer par (pc864) | Chalta hai — Phase 60 mein `order_items.name_ur` snapshot wire hua | `tests/unit/stock-print-60.test.ts` |
| **Asli printer par chhapna** | **Yahan test nahi hua** (hardware nahi) | — |
| **PDF mein Urdu** | **Nahi** — PDF ASCII/roman hai | LIMITS |
| **Adobe/real PDF viewer par visual check** | **Nahi chala** | — |

## 4. Stock (Phase 60)

| Cheez | Haal | Saboot |
| --- | --- | --- |
| Confirm par recipe se auto-deduct, void par reverse | Chalta hai | `tests/security/stock60.sql` |
| Wastage log (wajah + note, month totals, CSV) | Chalta hai | `tests/unit/costing-wastage-60.test.ts` |
| Low-stock alert + severity (out / critical / low / days-of-cover) | Chalta hai | `tests/unit/low-stock-60.test.ts` |
| Auto-86 (stock 0 = item band), stock wapas = khud on | Chalta hai | `stock60.sql` + `inventory_auto86_view` |
| Variance (theoretical vs ginti) | Chalta hai | `tests/security/stock60.sql` |
| Recipe costing + suggested price | Chalta hai | `costing-wastage-60.test.ts` |
| CSV reports (5) | Chalta hai | `app/api/admin/inventory/export/route.ts` |
| **Purchase order / GRN approval** | **Nahi hai** — purchase ek movement entry hai | LIMITS |
| **Batch / expiry lot (FEFO), barcode scan** | **Nahi hai** | LIMITS |
| **Multi-warehouse transfer** | **Nahi hai** | LIMITS |

## 5. Reports / accounting

| Cheez | Haal | Saboot |
| --- | --- | --- |
| Sales, tax, discount, shift, tip, delivery reports | Chalta hai | `app/(admin)/admin/reports/*` |
| CSV export (sab reports) | Chalta hai | `app/api/admin/export/route.ts` |
| **FBR / fiscal submission** | **Nahi hai** — sirf fiscal number local | LIMITS |
| **BI connector / pivot / Excel template** | **Nahi hai** | LIMITS |

## 6. Multi-tenant / access / security

| Cheez | Haal | Saboot |
| --- | --- | --- |
| RLS har table par (tenant + branch scope) | Chalta hai | `tests/security/` (233 policy checks, simulate-RLS) |
| Role per branch, 2FA (TOTP), recovery codes | Chalta hai | `tests/unit/*auth*` |
| Audit trail append-only | Chalta hai | SQL suites |
| Service-role key sirf server par | Chalta hai | `npm run check:service-role` |
| **SMS/WhatsApp OTP** | **Nahi hai** | LIMITS |
| **Penetration test / external security audit** | **Nahi hua** | — |

## 7. Deploy / ops

| Cheez | Haal | Saboot |
| --- | --- | --- |
| `npm run verify` (9 checks) | Chalta hai, yahan chala | aakhri run log |
| Migrations apply (fresh + upgrade) | Chalta hai (pglite par) | `tools/sqlcheck/runsuites.mjs` |
| Backup + verify script | Chalta hai (script), **asli restore nahi kiya** | LIMITS/RESTORE |
| **`docker compose up` yahan** | **Nahi chala** (sandbox mein docker nahi) | — |
| **Playwright e2e yahan** | **Nahi chala** (browser/image nahi) | — |
| **Load test (`--run`) yahan** | **Nahi chala** — sirf dry smoke | — |
| **Asli Postgres/Supabase par suite** | **Nahi chala** — pglite (WASM Postgres) par chala | — |

---

## Sab se ahem 6 baatein jo user ko pata honi chahiye

1. **Suite pglite par chalti hai**, asli Supabase/Postgres par nahi. SQL dialect wahi hai,
   magar extension/role behaviour asli server par thora mukhtalif ho sakta hai.
2. **Printer aur e2e hardware/browser ke baghair verify nahi hue** — sirf bytes aur unit tests.
3. **PDF Urdu nahi likhta.** Urdu receipt ESC/POS ya browser print par.
4. **Stock v1 hai** — PO/GRN workflow, batch/expiry, multi-warehouse nahi.
5. **Koi gateway aur koi GL nahi** — paisa record hota hai, move nahi hota.
6. **Har "nahi hua" cheez `docs/LIMITS.md` mein bhi likhi hai** — ye file usi ka
   mukhtasar, saboot ke sath version hai.
