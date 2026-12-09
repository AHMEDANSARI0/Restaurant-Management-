# DEPLOY — restaurant POS ko chalana

Ye document **kaam karne wale tareeqe** ke baare mein hai: 3 raaste hain, aur teeno ke
saath kya cheez chahiye. Yahan koi marketing nahi.

| Raasta | Kis ke liye | Waqt | Kya chahiye |
|---|---|---|---|
| **1. Supabase cloud + Vercel/local Node** | jab internet theek ho aur owner laptop par server na chalaye | 1–2 ghante | Supabase account, Node 20, domain (ya `*.vercel.app`) |
| **2. Restaurant machine (docker compose)** | LAN par chalna, internet band ho to bhi POS chale | 1 din | Mini PC/desktop (8 GB RAM), printer, LAN, static IP |
| **3. Sirf local (developer)** | test/dev | 10 minute | Node 20 |

Teeno mein **ek hi code** chalta hai; farq sirf env aur DB ka hai.

---

## 0. Pehle: kya cheez lazmi hai (har raaste mein)

```bat
npm install
npm run setup          :: .env.local banana (keys poochta hai)
npm run sql:all        :: supabase/all-migrations.sql (ek file, 61 migrations)
npm run verify         :: poora gate — sab OK ho tab aage barhein
```

`npm run verify` fail ho to aage na barhein. Ye 9 checks chalata hai (files, migrations,
tsc, eslint, allowlist, drift, tests, dead UI, release files) aur aakhir mein table deta hai.

**Env ki kam az kam keys** (`apps/web/.env.local`):

| Key | Kahan se |
|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | Supabase → Settings → API |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | wahi |
| `SUPABASE_SERVICE_ROLE_KEY` | wahi (ye **sirf server** par; browser mein kabhi nahi) |
| `SESSION_SECRET` | `npm run setup` khud banata hai (32+ chars) |
| `NEXT_PUBLIC_APP_URL` | `https://pos.aapkadomain.com` ya `http://localhost:3000` |
| `DEV_TENANT_SLUG` | local par `demo` |

---

## 1. Supabase cloud + Node/Vercel

1. **DB**: Supabase project banayein → SQL Editor → `supabase/all-migrations.sql` ka poora
   content paste → Run → "Success. No rows returned". Phir `npm run conn` (connection + grants
   check karta hai; 403/42501 par seedha batata hai).
2. **Tenant**: `npm run tenant:create -- --name "Karahi House" --slug karahi-house --city Karachi --owner-email owner@example.com`
   (tenant + branch + payment methods + default modules + owner profile).
3. **Build**: `npm run build` → `npm run start`. Vercel par: repo import karein, env keys
   daalein, root directory repo root rakhein (`npm run build` workspace chalata hai).
4. **Domain**: `pos.aapkadomain.com` → app. Tenant `karahi-house` → `karahi-house.aapkadomain.com`
   (wildcard DNS + Next middleware slug se tenant pakadta hai).
5. **Pehla din**: `/onboarding` (6 qadam) → menu import (`/admin/import`) → staff PIN
   (`/admin/staff`) → printers (`/admin/print`) → tables/QR (`/admin/tables`, `/admin/qr`).

**Vercel par dhyan**: `SUPABASE_SERVICE_ROLE_KEY` sirf server-side env mein rakhein;
`PRINT_AGENT_URL` public nahi hota (print agent LAN par hota hai, is liye cloud par
printing sirf browser print se — asli ESC/POS ke liye docker raasta behtar hai).

---

## 2. Restaurant machine (docker compose, LAN)

```bat
cd deploy
copy .env.example .env        :: passwords badlein (POSTGRES_PASSWORD, JWT_SECRET, ANON_KEY, …)
docker compose up -d --build
docker compose ps             :: db healthy, web up, caddy up
```

Kya chalta hai: `db` (Postgres 15 + `all-migrations.sql`), `auth` (GoTrue), `rest`
(PostgREST), `web` (Next), `print-agent` (ESC/POS), `caddy` (LAN HTTPS).

- **Tablets/cashier** `https://pos.local` (ya machine ka IP) par jaate hain. Caddy ka
  internal CA hai — har device par ek dafa root certificate install karna parta hai
  (tareeqa: `docs/LOCAL-FIRST.md`).
- **Backup**: `docker compose exec db pg_dump -U postgres > backup.sql` **ya**
  `npm run backup` (tenant-wise JSON + manifest, verify ke saath: `npm run verify:backup`).
- **Update**: `git pull` → `docker compose up -d --build` → migrations khud chalti hain
  (entrypoint initdb sirf pehli dafa; naye migrations ke liye `psql -f` — RUNBOOK dekhein).

**Sach**: docker is workspace mein nahi chalta — yani ye compose file **aap ki machine par**
pehli dafa chal kar test hogi. Jo cheez yahan verify hui: `all-migrations.sql` (PGlite par
57 SQL suites), `deploy/*` ke paths, aur env keys ki list.

---

## 3. Sirf local (developer)

```bat
npm install
npm run setup
npm run sql:all
npm run verify -- --quick
npm run dev            :: http://localhost:3000/pos  (PIN 1234, tenant demo)
npm run test:e2e       :: Playwright (pehle: npx playwright install chromium)
```

---

## Deploy ke baad ki 7 cheezein (checklist)

1. `npm run verify` — green.
2. `/api/health` — `{ ok: true }`.
3. Owner login + **2FA on** (`/admin/settings/security`).
4. Staff PINs (4–6 digit) — har banda apna, shared nahi.
5. Printer test: `/admin/print` → "Save printers" → POS se test receipt (ESC/POS) ya
   browser print (receipt page).
6. Backup: `npm run backup` + `npm run verify:backup` → `backups/<stamp>/` mein manifest OK.
7. Day close: `/admin/day-close` — pehla din band karein, X/Z report check karein.

Kuch bhi ghalat ho: `docs/RUNBOOK.md` (problem → jawab), aur "kya nahi hota":
`docs/LIMITS.md`.
