# LIMITS — jo cheez ye system nahi karta

Ye file jaan boojh kar likhi gayi hai. Har line ka matlab ye hai ke **isko expect na karein**.
Agar in mein se koi cheez chahiye to naya kaam hai, maujza nahi.

## Paisa aur payment

- **Koi online payment gateway nahi** (Stripe/JazzCash/Easypaisa/FirstPay). Order
  "paid" tab hota hai jab cashier cash/card/claim/proof record kare. Card machine alag
  chalti hai — POS sirf uski entry leta hai.
- **Card machine se koi integration nahi** — amount khud type karna parta hai.
- **Tipping/pooling ka split** sirf report hai; koi payout/tax calculation nahi.
- **Multiple currency nahi** — ek tenant = ek currency (PKR default).
- **Refund gateway par wapas nahi** jata (gateway hi nahi) — refund sirf record hota hai.

## Offline

- **Gift card offline nahi chalta** (balance server par hai) — cash/card hi.
- **Khata/udhaar offline nahi** — customer ka balance server par verify hota hai.
- **Menu/price offline par stale ho sakta hai**: cache purana ho to order purani price par
  banta hai; sync par server price se reconcile hota hai (farq report mein aata hai).
- **Offline queue ek hi browser** tak mehdood hai. Do tablets, dono offline = dono apni
  queue rakhein; merge server par order number se hota hai.
- **Roz ke 500+ offline orders** ka test nahi hua (200 tak smoke kiya gaya).

## Printing

- **PDF mein Urdu nahi** — PDF ka built-in font (Helvetica/WinAnsi) Urdu nahi likhta, is
  liye PDF ASCII hai aur Urdu item names **roman/English** mein aate hain. Urdu wala
  asli receipt ESC/POS (code page 864) aur A4 print page (browser) par chalta hai.
- **Print agent ek machine par** — do printers do IPs, magar agent ek hi host par chalta hai.
- **Koi label/barcode printer support nahi** (ZPL/TSPL nahi) — sirf ESC/POS.
- **Cloud (Vercel) par direct ESC/POS printing nahi** — LAN agent chahiye ya browser print.
- **Print queue retry 3 dafa** — uske baad ticket "failed" hai aur manually dobara chhapna
  parta hai.

## Reports aur accounting

- **Koi double-entry accounting / GL nahi.** Sales, tax, discount record hote hain, magar
  journals, chart of accounts, trial balance nahi.
- **FBR/POS integration nahi** — fiscal invoice number milta hai (`fiscal_sequences`),
  magar FBR ko bhejna nahi hota.
- **Stock v1 hai, poora ERP nahi.** Jo hai: order confirm par recipe se auto-deduct,
  void par wapsi, wastage log, low-stock alert + suger, stock khatam par auto-86,
  variance (theoretical vs ginti), recipe costing aur 5 CSV reports (Phase 60).
  Jo **nahi** hai: purchase orders/GRN approval workflow, supplier ledger with ageing,
  multi-warehouse transfer, batch/expiry lot tracking (FEFO), audit-grade barcode
  scanning, aur live "kitchen bin card". Purchase sirf ek movement entry hai.
- **Report timezone** tenant ke business day par (Asia/Karachi default); har branch ka
  alag timezone nahi.
- **Export CSV tak** — koi Excel template / pivot / BI connector nahi.
- **Stock variance ek warning hai, proof nahi**: theoretical consumption recipe lines se
  banta hai. Agar kitchen recipe ke mutabiq nahi banati (andaaz se daal deti hai), to
  variance bolega magar wajah nahi bata sakta.

## Multi-tenant / access

- **Ek user = ek role per branch** (owner/manager/cashier). Ek banda do branches par
  alag role se nahi chal sakta (Phase 57 rule).
- **Branch switch** top bar se hota hai; report kabhi "sab branches" ka combined scope
  admin-only hai (tenant-wide), branch manager ke paas nahi.
- **2FA** TOTP hai; SMS/WhatsApp OTP nahi (provider nahi).
- **Recovery codes** ek dafa dikhte hain — kho gaye to owner email se login, phir 2FA
  dobara set karein.
- **Audit trail append-only** hai: ghalat entry **delete nahi hoti**, reverse entry banti hai.
  Ye design hai, bug nahi.

## Scale (jo test hua)

- Load smoke: **100 orders/min**, p95 < 1.5 s, 0 5xx (training orders se). 300/min ka test
  nahi hua — us par queue/DB tuning chahiye hogi.
- **10,000 orders/din tak** ka data volume test nahi hua; reports index par hain magar
  bara data set benchmark nahi hua.
- **Multi-branch 20+** — code support karta hai, load test nahi hua.
- Realtime KDS: **ek branch tak** tested; har station ka websocket alag nahi.

## Platform

- **Native mobile app nahi** — PWA/browser hi.
- **Windows/macOS** par dev chalta hai; production Linux/docker ke liye likha gaya hai.
- **Koi Stripe-style billing/subscription** — entitlements manually set hote hain
  (`npm run entitlement:set`). Phase 28 ka billing ledger mojood hai, magar card charge
  nahi hota.
- **Email/SMS bhejna nahi** — notifications DB outbox mein banti hain, provider nahi jura.
- **Koi custom domain per tenant** — slug/subdomain hi.
- **Backups** local directory mein (`backups/`); cloud storage (S3/Drive) upload nahi.

## Jo cheez sirf owner machine par test hoti hai

Ye workspace Docker, asli browser, aur asli Postgres nahi chala sakta. Is liye:

- **Playwright e2e** (`tests/e2e/*.spec.ts`) likhe hue hain, magar yahan **nahi chale**.
  Owner machine par: `npx playwright install chromium && npm run test:e2e`.
- **docker compose** (`deploy/docker-compose.yml`) yahan nahi chala — pehli dafa owner
  machine par chalega.
- **ESC/POS printer** ka asli output yahan verify nahi hua (bytes/unit tests hue hain).
- SQL migration yahan **PGlite** par chalti hai, asli Supabase Postgres par nahi — magar
  57 SQL suites PGlite par pass hain.

Ye baat `PHASE-59.md` mein bhi likhi hai: jo cheez "likhi" hai aur jo "chali" hai, dono
alag alag bataye gaye hain.
