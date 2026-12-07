# Local-first install (authored in Phase 49, proven in Phase 55)

**Honest status:** yeh files likh di gayi hain aur YAML parse hota hai, magar **is workspace mein Docker nahi hai** —
is liye "chala kar dekha" ka dawa nahi kiya ja sakta. Asli proof (docker up, LAN HTTPS, cable-pull) **Phase 55**
mein aap ki machine par hoga. Jab tak wo proof na aaye, yeh sab "authored, unproven" hai.

## Stack

| Service | Kaam |
|---|---|
| `db` | Supabase Postgres; pehli baar `supabase/all-migrations.sql` khud apply karta hai |
| `auth` | GoTrue (login/session) |
| `rest` | PostgREST (Supabase ka data API) |
| `web` | Next.js app (production build) |
| `print-agent` | thermal printer bridge (port 9100) |
| `caddy` | LAN HTTPS + reverse proxy (`pos.local` / LAN IP) |

## Chalane ke steps (owner machine, Windows + Docker Desktop ya Ubuntu)

```bash
cd restaurant-saas/deploy
cp .env.example .env          # passwords aur JWT/anon/service keys bharein
docker compose --env-file .env up -d --build
docker compose ps             # sab healthy hone chahiye
```

Phir: `https://pos.local` (ya `https://<LAN-IP>`) → Caddy ka internal CA certificate har device par install karein:
- Windows: `docker compose cp caddy:/data/caddy/pki/authorities/local/root.crt .` → double-click → Trusted Root
- Android/iPad: same `root.crt` → Settings → Security → Install certificate

## Cable-pull test (Phase 55 mein chalega)

1. `docker compose stop web` — app band.
2. Tablet par POS par 2 orders banayein → "offline" badge dikhna chahiye, orders queue mein.
3. `docker compose start web` — 30 second mein queue flush, dono orders DB mein.
4. `psql` se ginti: dono orders mojood, duplicate nahi.

## Backup / restore

- Backup: `npm run backup` (host par, `pg_dump` ke zariye) — roz 5:00 AM business day close ke baad.
- Restore drill: Phase 55 mein `docs/RESTORE.md` ke sath **actually chala kar** dikhaya jayega.

## Known gaps (Phase 49 tak)

- `web.Dockerfile` mein `npm ci` pehli build par slow hai — Phase 55 mein layer cache + offline registry dekha jayega.
- GoTrue migrations khud nahi lagta; `db` service ka image supabase/postgres hai jo auth schema pehle se rakhta hai.
- Let's Encrypt nahi (LAN only) — custom domain owner decision se skip hai.
