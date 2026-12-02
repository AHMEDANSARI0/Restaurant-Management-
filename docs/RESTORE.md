# Backup & restore runbook

Kuch bhi ghalat ho jaye (galti se delete, server down, account band) — aapka data
wapas laane ka tareeqa yahan hai. **Har hafte ek backup** lein aur usay apne laptop
ya Google Drive par bhi rakhein (sirf usi machine par nahi).

---

## 1. Backup lena (2 minute)

```bash
cd restaurant-saas
npm run backup                       # sab tenants
npm run backup -- --tenant demo      # sirf ek tenant
```

- Files: `backups/<tareekh-ghanta>/<table>.json` + `manifest.json`
- `manifest.json` mein har table ki row count aur checksum hota hai — restore se
  pehle milaa lein ke file pooree hai.
- Script sirf **padhta** hai (koi delete/update nahi). Sensitive fields
  (`pin_hash`, `ip`, `user_agent`) `***` ban kar jate hain — backup share karne ke
  liye mehfooz hai.

Backup liye baghair DB badalna **mana** hai (migration, bulk import, restore).

---

## 2. Restore — ek tenant ka data (sab se aam)

> Ye tab hai jab schema theek hai magar data ghalat ho gaya (galti se delete).

1. **Supabase → SQL Editor** kholein aur balla hissa `truncate` chalayein **sirf us tenant ka**:

```sql
-- pehle backup wali values
select id from tenants where slug = 'demo';

-- phir us tenant ka data hataayein (FK order: bachon se shuru)
delete from notifications_outbox where tenant_id = '<tenant-id>';
delete from payments            where tenant_id = '<tenant-id>';
delete from order_items         where tenant_id = '<tenant-id>';
delete from orders              where tenant_id = '<tenant-id>';
-- … baqi tables bhi isi tarah (backup folder ki list = delete ki list)
```

2. **`tenants` aur `branches` ko chhore dein** (un par baqi sab depend karta hai).
3. Supabase → **Table Editor** → table kholein → **Insert** → *Import from CSV*.
   `backups/.../<table>.json` ko pehle CSV mein badal lein:

```bash
node -e "
const fs = require('fs');
const rows = JSON.parse(fs.readFileSync(process.argv[1], 'utf8'));
if (!rows.length) process.exit(0);
const cols = Object.keys(rows[0]);
const esc = (v) => v === null || v === undefined ? '' : '\"' + String(v).replace(/\"/g, '\"\"') + '\"';
fs.writeFileSync(process.argv[2], [cols.join(','), ...rows.map(r => cols.map(c => esc(r[c])).join(','))].join('\n'));
" backups/<stamp>/orders.json backups/<stamp>/orders.csv
```

4. Import order (FK): `tenants` → `branches` → `profiles` → `menu_categories` →
   `menu_items` → `ingredients` → `customers` → `orders` → `order_items` →
   `payments` → `refunds` → `expenses` → `discounts` → `campaigns` → `audit_log`.

---

## 3. Restore — poora database (naya Supabase project)

1. Naya project banayein, `apps/web/.env.local` mein naye URL/keys daalein.
2. Schema:
   - **Aasan tareeqa:** `supabase/all-migrations.sql` (ek hi paste) — `npm run sql:all` se dobara ban jati hai.
   - Ya migrations ek ek kar ke (0001 → 0021) chalayein.
3. `npm run db:check` — saari migrations ✔ aana chahiye.
4. Data: upar wale steps (har table CSV import) — ya `tenants`/`branches` phir baqi.
5. `npm run doctor` — env, connection, grants sab check karta hai.
6. App kholein → login → dashboard par aaj ki sale/orders dikhein = restore theek.

---

## 4. Restore ke baad ki jaanch (5 minute)

| Kya dekhein | Kahan |
|---|---|
| Aaj ke orders aur total | Dashboard |
| Menu items aur prices | Menu |
| Stock aur kam stock list | Stock |
| Kaun ne kya badla (aakhri 100) | **Audit log** (`/admin/audit`) |
| Purane din ka hisaab | Reports (kal / is hafte) |
| Cash shift aur din band | Day close |

Kuch bhi mismatch ho to **backup dobara na chalayein** — pehle `audit_log` dekhein
ke kis waqt kya hua.

---

## 5. Kitna data kho sakta hai (RPO) aur kitni der band (RTO)

| Cheez | Target | Kaise |
|---|---|---|
| RPO (kitna data ja sakta hai) | **24 ghante** | roz `npm run backup` (cron ya reminder) |
| RTO (wapas aane mein) | **1 ghante** | upar wale steps (tested) |
| Backup kahan | laptop + cloud drive | script ka output folder copy kar dein |
| Kitne din rakhein | 30 din | purane folders delete kar dein |

---

## 6. Load test (kab aur kaise)

```bash
npm run load:test -- --base https://your-domain.com --path /api/health --concurrency 20 --seconds 30
```

- Threshold: **p95 ≤ 800 ms**, error rate **≤ 1%** — fail ho to exit code 1.
- Peak se pehle (Eid, shaadi season) ek dafa chala lein.
- Slow ho to pehle `UPSTASH_REDIS_REST_URL` set karein (rate limit Redis par jaye,
  in-memory fallback se behtar), phir DB indexes (`audit_log_tenant_created_idx` wagaira).

---

## 7. Emergency contacts / checklist

- [ ] Supabase project ref + owner email kahin likha hua hai
- [ ] `CRON_SECRET`, `SESSION_SECRET` ka backup (password manager)
- [ ] Aakhri backup ki tareekh yaad hai
- [ ] Naya banda aaye to usay **owner** na dein — `manager`/`waiter` role dein
- [ ] Audit log har hafte ek dafa dekhein (ghalat entry foran pakri jaye)
