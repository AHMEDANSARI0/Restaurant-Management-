# Pre-production cross-check — Phase 48.7

**Tareekh:** 2026-12-05 · **HEAD:** 48.6 ke baad · 51 migrations · 46 SQL suites · 1,385 tests

Is round mein 3 kaam kiye: (1) website cart mein item modification, (2) POS ki asli kharabi dhoond kar theek ki, (3) poore system ka cross-check + `npm run doctor` file jo aap khud chala kar report bhej sakein.

---

## 1. POS kaam kyun nahi kar raha tha — asli wajah mil gayi

Aap ne theek kaha: POS mein sab dikhta tha, item add nahi hota tha. Ye "data" ka masla nahi tha — **page hydrate hi nahi ho raha tha**.

**Reproduction (asli browser, headless Chromium):**
- `npm run dev` par `/pos` khula → item buttons the (7), click kiya → cart khaali, koi visible error nahi.
- Browser console mein aik hi error:
  `EvalError: Evaluating a string as JavaScript violates the following Content Security Policy directive ... 'unsafe-eval' is not an allowed source of script`
- Matlab: `middleware.ts` har page par sakht CSP bhej rahi thi (`script-src 'self' 'nonce-…'`), magar **dev mode mein Next.js ka runtime `eval` use karta hai** (source maps + Fast Refresh). CSP ne usay block kiya → React hydrate nahi hua → **poora app, har page, har button dead** (POS, admin, website cart — sab).

**Fix:** CSP mein `'unsafe-eval'` sirf dev ke liye (`NODE_ENV !== "production"`). Production CSP sakht hi rehti hai.

**Fix ke baad wohi test:** item add hua (`Chicken Karahi ×1`, Total Rs 1,800), modifier sheet khuli, console saaf. Aur `next build && next start` (production) par bhi wohi test pass — strict CSP ke saath bhi POS theek chalta hai.

> Sabak: POS ka code theek tha; sirf dev server par CSP ne JS rok di thi. Agar aap dobara aisa kuch dekhein → F12 → Console mein pehla error dekhein.

---

## 2. Website cart mein item modification (48.7) — mukammal

Pehle website cart sirf "dish + half/full" janta tha. Ab:

| Cheez | Kahan |
|---|---|
| Menu ke saath options aate hain (`site_menu` ab `modifiers` bhi deta hai) | `0051_site_cart_modifiers.sql` |
| Guest options chunta hai (radio/checkbox, min/max, live price) | `components/public/website/site-cart.tsx` (`SiteModifierSheet`) |
| Cart mein maujood line ko **badla** ja sakta hai ("Badlein") | same file, `SiteCartBar` |
| Aik hi dish do options ke saath = do alag lines; bilkul same options = quantity barhti hai | `lib/website/cart.ts` (`lineKey`, `modifierSignature`, `replaceLine`) |
| Server **khud** check karta hai: option usi tenant ka, available, usi dish ka, min/max poora, duplicate nahi | `site_place_order` |
| Price delta **server** par judta hai (browser ki bat par bharosa nahi); `order_item_modifiers` mein likha jata hai → KDS/bill par wohi nazar aata hai | same |
| Checkout par har line ke neeche options + sahi total | `site-checkout.tsx` |
| Naye strings en + ur | `messages/ui.json` (1,967 keys) |

**Tests:** `tests/security/site_cart_modifiers.sql` (8 scenarios) + `tests/unit/site-cart-modifiers.test.ts` (21 assertions).

**Asli browser par verify (production build, headless Chromium):**
- sheet khuli → bina lazmi choice ke save button **disabled** (order nahi banta)
- "Teekha" + "Extra cheese" chuna → sheet par price `PKR 2,750` (2,600 + 150)
- add → cart bar `Cart · 1  PKR 2,750`
- cart mein **Badlein** → cheese hata diya → total wapas `PKR 2,600`, line par `Teekha` reh gaya
- localStorage: `{"itemId":"i2",…,"modifiers":[{"optionId":"o2","name":"Teekha",…}]}` · console **saaf**

Isi test ne aik chhoti magar asli kharabi pakri: optional (non-required) single-choice group `radio` ban raha tha, jis se guest apni choice **wapas nahi hata sakta tha**. Ab radio sirf lazmi groups par; optional toggle hai.

---

## 3. Cross-check: kya nikla

### Theek kiya is round mein
1. **CSP → hydration** (upar) — P0.
2. **Service worker staff pages cache kar raha tha.** `/admin`, `/pos`, `/kds` ka HTML cache mein ja raha tha. Shared tablet par logout ke baad purane bills/customers cache se khul sakte thay, aur numbers bhi purane. Ab ye pages **kabhi cache nahi** hote (offline par sirf offline shell). `sw.js` v3 → v4.
3. **`scripts/doctor.mjs` purana tha** — migrations ki list Phase 15 par rukhi hui thi (0017 tak), is liye wo "sab theek" keh deta tha jabke 30+ migrations aur baqi thay. Naya doctor poora check karta hai.
4. **`scripts/expected-files.json` stale tha** — 48.6 ki 4 files us mein nahi thay (installer/verify inhein nahi dhoondta tha). `npm run manifest` se refresh.

### Jo check hua aur theek mila
- `tsc --noEmit` clean · `eslint .` clean · bundle budget OK (1,395/1,500 KB, largest chunk 214/300 KB)
- **1,385 unit tests** (75 files) · **46/46** SQL suites PGlite par
- 51 migrations, `supabase/all-migrations.sql` up to date, har migration idempotent order mein
- RLS: 46 tables par `enable row level security`, 97 policy statements — koi naya table RLS ke baghair nahi
- Public API routes: `/api/site/otp` rate-limited (8/10min), QR order 8/10min, WhatsApp webhook verify-token + rate limit
- Cookies: `httpOnly` + `SameSite=Lax` + production mein `Secure` (PIN session 12h)
- Server actions (Next) → built-in origin check; cookieSameSite=Lax ki wajah se cross-site POST se session nahi jata
- `console.log` sirf 1 jagah, `TODO/FIXME` 0, khaali `catch {}` 0, secrets repo mein nahi
- Production build: compile + 32 static pages OK, clicks kaam karte hain (browser test)

### Jaan boojh kar abhi bhi adhoora (production se pehle jaanna zaroori)
| # | Cheez | Halat | Sach |
|---|---|---|---|
| 1 | **Payment gateway** | nahi hai | Merchant account + keys ke baghair nahi banaya. "Paid" sirf cash/claim/proof se. |
| 2 | **Email/SMS bhejna** | nahi hai | OTP/notifications sirf `notifications` outbox mein banti hain. Koi provider (Twilio/Resend) nahi jura. Yani **guest ko OTP khud nahi jayega** — degraded mode mein order restaurant ki manzoori par jata hai. |
| 3 | **2FA (owner)** | nahi hai | Phase 54/55. Abhi PIN + password. |
| 4 | **PDF invoice** | nahi hai | Fiscal invoice ka record banta hai, PDF print nahi. |
| 5 | **POS udhaar/khata button** | aap ke kehne par chhora | DB (khata) mojood hai, POS par button nahi. |
| 6 | **Item modifiers: POS ↔ website** | dono chalte hain | Magar POS ka modifier sheet aur website ka alag UI hai (dono aik hi DB groups use karte hain). |
| 7 | **e2e suite** | likhi hui hai, is sandbox mein nahi chali | `tests/e2e/smoke.spec.ts` + `npm run test:e2e` — aap ke machine par chalayein. |
| 8 | **Load test / backup restore** | scripts hain (`load:test`, `backup`) | asli DB par verify nahi huye. |
| 9 | **Custom domain** | skip (aap ka faisla) | tenant slug + subdomain hi. |
| 10 | **Photo upload** | storage bucket chahiye | `menu-media` bucket migration banati hai; Supabase par storage on hona lazmi. |

---

## 4. Aap ke liye: `npm run doctor`

Repo mein naya file: **`scripts/doctor.mjs`** → `npm run doctor`.

Ye kya check karta hai (kuch likhta nahi, sirf parhta hai):
1. Node version, `.env.local` sahi jagah, keys (placeholder/adhoori?), `SESSION_SECRET`, `DEV_TENANT_SLUG`
2. Migrations ki ginti + `all-migrations.sql` up to date + zaroori files
3. Supabase: connection, key sahi?, **grants missing?** (403/42501 par seedha bata deta hai), schema ke naye columns (`orders.requested_for`, `ordering_settings.otp_threshold_minor`, modifiers)
4. Us tenant ka data: branch + online ordering, dishes, tables, payment methods, staff
5. Website ka DB raasta: `site_menu`, `site_order_context`, `site_order_slots` RPCs chalti hain?
6. Chalti hui app: `/api/health`, `/pos` (login par redirect normal), client JS chunks, **CSP + hydration** (wohi bug jo abhi theek hua)

Chalane ka tareeqa:

```bash
npm install
npm run doctor                 # server band ho to bhi chalta hai
npm run dev                    # doosre terminal mein
npm run doctor                 # live checks ke saath
```

Aakhir mein `doctor-report.txt` banta hai → **wohi file mujhe bhej dein**. Us mein secrets nahi hote (URL mask hota hai, keys sirf length batati hain).

Options: `npm run doctor -- --port 3100 --slug pilot-karahi`

---

## 5. Agla qadam (meri tajweez)
1. Aap `npm run doctor` chala kar report bhejein — main usi ke mutabiq aap ke DB ka haal dekh kar baqi cheezein pakka karunga.
2. Phir: email/SMS provider (OTP asli mein jaye) — warna website order ka OTP adhoora hai.
3. Phir: production deploy checklist (env, backups, `test:e2e`, uptime monitoring).
