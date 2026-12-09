# RUNBOOK — jab kuch ghalat ho

Har masla: **kya dikhta hai → pehle kya check karein → hal → kab owner ko bulayein**.
Ye document restaurant ke banday ke liye likha gaya hai, developer ke liye nahi.

---

## 1. POS par item add nahi ho raha / button kaam nahi kar raha

**Dikhta hai:** menu dikhta hai, tap karte hain, cart khali.

1. **F12 → Console** kholein. Pehla error dekhein.
   - `Content Security Policy` / `unsafe-eval` → build/dev ka masla hai, page reload se theek
     hota hai. Baar baar ho to `npm run verify` chalayein.
   - `ChunkLoadError` → internet/local server gir gaya: `Ctrl+Shift+R`.
2. POS page purana cache: **service worker** staff pages cache nahi karta, magar purana build
   cache mein ho sakta hai — tab tak band karein jo band ho.
3. Phir bhi nahi: `/pos/offline` kholein — queue mein order pada ho to usay dekhein.

## 2. Order gaya magar KDS/kitchen screen par nahi aaya

1. `/kds` par **station** filter dekhein (kitchen/bar) — item kis station ka hai.
2. Order **draft** hai ya **sent**? POS ke "Drafts" panel mein dekhein; draft sirf is devise
   par hota hai.
3. Network band tha: `/pos/offline` par **outbox** mein order dikhega → "Sync now".
4. KDS down tha aur auto-print on hai (`/admin/print`) → ticket printer se nikla hoga.

## 3. Printer kuch nahi chhapta

| Nishani | Wajah | Hal |
|---|---|---|
| `Printer did not answer` | print agent band hai | machine par `npm run print:agent` |
| Paper nikalta hai magar khali | galat code page / kharab bytes | `/admin/print` mein printer ka **Urdu** off karein (pc437) |
| Ticket doosre station par gaya | route ghalat | `/admin/print` → station → printer |
| "?????" harf | printer Urdu nahi janta | printer profile pc437 karein (roman receipt) |
| Kuch nahi, koi error bhi nahi | koi printer active nahi | `/admin/print` mein printer **Active** karein |

ESC/POS ke baghair: receipt page kholein (`/print/receipt/<orderId>`) → `Ctrl+P`.

## 4. Cash/till ka hisaab mil nahi raha

1. `/shift` — **blind count**: counted cash pehle likhein, phir expected dikhta hai.
2. Farq ≥ Rs 200 ho to `/admin/alerts` par `drawer variance` alert aata hai — wajah numbers
   ke saath.
3. Shift band karte waqt variance likha jata hai (kaun, kitna, kab) — baad mein badla nahi ja
   sakta, sirf naya entry.

## 5. Refund/void "manager PIN" maang raha hai (aur manager mojood nahi)

Rule (Phase 58): refund/discount **Rs 500** se zyada, void **Rs 1000** se zyada, ya koi bhi
price change — manager ka PIN.

- Manager mojood hai: woh apna PIN daale (10 minute, ek dafa chalta hai).
- Manager nahi: **kaam rokein** — cashier khud approve nahi kar sakta (ye jaan boojh kar hai).
  Customer ko credit note ya kal ka refund dein.

## 6. Gift card kaam nahi kar raha

| Error | Matlab |
|---|---|
| "not valid" | code galat type hua (checksum) — card par se dobara padhein |
| "not in this restaurant" | doosre tenant ka card |
| "expired" | `expires_on` guzar gaya |
| "balance lower than amount" | card par itna paisa nahi — chhota amount daalein |
| "not active" (balance 0) | card khali ho gaya |

Card **kho gaya**? Plain code DB mein nahi hai (sirf hash) — naya card issue karein
(`/admin/gift-cards`), purana block kar dein.

## 7. Offline mode (internet gaya)

1. POS chalta rahega; upar **banner** dikhega ("Offline — N orders queue mein").
2. Orders/payments local queue mein jate hain — **duplicate nahi** hote (idempotency key).
3. Internet wapas: banner "Sync now" → khud replay hota hai.
4. `/pos/offline` par har entry ka halat: pending / synced / conflict. **Conflict** par order
   server par pehle se hai — "keep server" chunein (default).
5. Gift card aur khata offline nahi chalta (balance server par hai) — customer ko cash/card.

## 8. Din band (day close) nahi ho raha

1. **Open orders** baqi hain: `/admin/reports/live` — "Open orders" list.
2. **Khuli shift**: `/shift` band karein pehle.
3. Band ho gaya magar report ghalat: `/admin/reports/xz` — X (beech ka) aur Z (band) dono
   mojood; ledger se reconcile hota hai.

Din band hone ke baad koi entry badli nahi ja sakti — **correction naya entry** hota hai
(Phase 54 ka rule: paisa ka record append-only).

## 9. Login/PIN kaam nahi kar raha

- 5 galat PIN → **15 minute lock** (lock screen par countdown dikhta hai).
- Owner ka password bhool gaye: Supabase → Authentication → user → "Send recovery".
- Sab staff bahar: owner/manager ka email login hi raasta hai (`/login`).
- 2FA ka phone kho gaya: `docs/LIMITS.md` mein recovery codes ka tareeqa.

## 10. "Module off" (402) — screen khulti hi nahi

Ye plan ka masla hai, kharabi nahi. Owner: `/admin/settings` → Modules (ya
`npm run entitlement:set -- --tenant <slug> --module gift_cards --on`).
Server ka cache 30 second mein khud refresh hota hai.

---

## Emergency: poora system band

1. **Kaaghaz par** order likhna shuru karein (print kiye hue order slips rakhein).
2. Machine: `docker compose ps` → `db healthy`? `docker compose logs web --tail 50`.
3. DB band: `docker compose restart db` (data volume `db-data` mein mehfooz hai).
4. Kuch bhi samajh na aaye: **backup** le lein pehle (`npm run backup`), phir chhedo.
5. Internet wala raasta down ho to LAN raasta (docker) chalta rehta hai — dono ek hi code.

**Data wapas laane ka tareeqa**: `docs/RESTORE.md`. Isse pehle
`npm run verify:backup` — wo batata hai backup padha ja sakta hai ya nahi.
