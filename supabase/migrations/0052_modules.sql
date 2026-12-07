-- 0052_modules.sql
-- Phase 49 (M0): module registry + entitlements.
--
-- Design:
--   * `modules`          : product ka master module list (code, naam, kind, frozen flag, default).
--   * `plan_modules`     : kaunsa plan kis module ko include karta hai (defaults).
--   * `tenant_modules`   : per-tenant override (on/off) — kis ne badla (`source`) wo bhi record hota hai.
--   * `tenant_has_module`: **ek hi sach** jo server code use karta hai. Tarteeb:
--                          tenant override -> plan default -> module ka default -> false.
--   * Purani `plans` table ko chhua nahi gaya — sirf mapping add hui (expand only).
--   * Frozen modules (owner decision 2026-12-05) registry mein `is_frozen = true` hain: website, QR,
--     platform console, campaigns, reviews, loyalty campaigns, reservations. Yeh "band" nahi kiye ja rahe —
--     sirf POS-only tenant par default off hain, taake POS UX mein leak na hon.
--   * Khata module maujood hai magar POS-only plans mein default off (owner: "abhi ke liye omit").

-- ---------- 0. preflight ----------
do $$
begin
  if to_regclass('public.plans') is null then
    raise exception '0001_foundation.sql pehle chalayein — plans table mojood nahi' using hint = 'migrations tarteeb se chalayein.';
  end if;
  if to_regclass('public.tenants') is null then
    raise exception '0001_foundation.sql pehle chalayein — tenants table mojood nahi' using hint = 'migrations tarteeb se chalayein.';
  end if;
end
$$;

-- ---------- 1. modules ----------
create table if not exists public.modules (
  code text primary key,
  name text not null,
  kind text not null default 'feature' check (kind in ('core', 'feature', 'frozen')),
  description text,
  is_frozen boolean not null default false,
  default_enabled boolean not null default true,
  sort_order smallint not null default 100,
  created_at timestamptz not null default now()
);

-- ---------- 2. plan_modules ----------
create table if not exists public.plan_modules (
  plan_id uuid not null references public.plans (id) on delete cascade,
  module_code text not null references public.modules (code) on delete cascade,
  enabled boolean not null default true,
  created_at timestamptz not null default now(),
  primary key (plan_id, module_code)
);

-- ---------- 3. tenant_modules ----------
create table if not exists public.tenant_modules (
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  module_code text not null references public.modules (code) on delete cascade,
  enabled boolean not null,
  source text not null default 'owner' check (source in ('owner', 'platform', 'plan', 'system')),
  note text,
  updated_at timestamptz not null default now(),
  primary key (tenant_id, module_code)
);

-- ---------- 4. ek hi sach ----------
create or replace function public.tenant_has_module(p_tenant uuid, p_module text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  -- Bina tenant (bina session) par jawab hamesha false — warna auth_has_module null tenant
  -- par module ka default (true) le kar "sab allowed" ho jata (test: modules.sql #3).
  select case
    when p_tenant is null or p_module is null then false
    else coalesce(
      (select tm.enabled from public.tenant_modules tm
        where tm.tenant_id = p_tenant and tm.module_code = p_module),
      (select pm.enabled from public.plan_modules pm
         join public.tenants t on t.plan_id = pm.plan_id
        where t.id = p_tenant and pm.module_code = p_module),
      (select m.default_enabled from public.modules m where m.code = p_module),
      false
    )
  end;
$$;

create or replace function public.auth_has_module(p_module text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.tenant_has_module(public.auth_tenant_id(), p_module);
$$;

-- ---------- 5. RLS ----------
alter table public.modules enable row level security;
alter table public.plan_modules enable row level security;
alter table public.tenant_modules enable row level security;

drop policy if exists modules_select on public.modules;
create policy modules_select on public.modules for select
  using (auth.uid() is not null);

drop policy if exists plan_modules_select on public.plan_modules;
create policy plan_modules_select on public.plan_modules for select
  using (auth.uid() is not null);

drop policy if exists tenant_modules_select on public.tenant_modules;
create policy tenant_modules_select on public.tenant_modules for select
  using (tenant_id = public.auth_tenant_id() or public.is_platform_admin());

-- Writes: koi policy nahi => sirf service role. (Module badalna platform/owner ka kaam hai,
-- aur uska raasta server action hai jo audit entry likhta hai.)

-- ---------- 6. seed: master list ----------
insert into public.modules (code, name, kind, description, is_frozen, default_enabled, sort_order) values
  ('pos_core',        'POS terminal',        'core',    'Order banana, bill, payment',                    false, true,  10),
  ('kds',             'Kitchen display',     'core',    'Kitchen screen aur tickets',                     false, true,  20),
  ('printing',        'Printing',            'core',    'Receipt aur KOT print',                          false, true,  30),
  ('shifts',          'Shifts and cash',     'core',    'Shift, blind count, X/Z report',                 false, true,  40),
  ('tables',          'Dine-in tables',      'core',    'Table board, waiter',                            false, true,  50),
  ('reports',         'Reports',             'core',    'Sale, tax, team, P&L',                           false, true,  60),
  ('admin',           'Admin panel',         'core',    'Menu, staff, settings',                          false, true,  70),
  ('deals',           'Deals and combos',    'feature', 'Deal, combo, happy hour',                        false, false, 80),
  ('gift_cards',      'Gift cards',          'feature', 'Gift card issue aur redeem',                     false, false, 90),
  ('inventory',       'Inventory',           'feature', 'Stock, recipe, supplier',                        false, false, 100),
  ('delivery',        'Delivery',            'feature', 'Rider, zone, cash settlement',                   false, false, 110),
  ('khata',           'Khata (udhaar)',      'feature', 'Customer khata ledger',                          false, false, 120),
  ('multi_branch',    'Multi-branch',        'feature', 'Ek se zyada branch',                             false, false, 130),
  ('tips',            'Tips',                'feature', 'Tip pooling aur distribution',                   false, false, 140),
  ('ledger',          'Double-entry ledger', 'feature', 'Journal aur reconciliation',                      false, false, 150),
  ('ordering_online', 'Online ordering',     'frozen',  'Website se order (frozen)',                      true,  false, 900),
  ('qr_ordering',     'QR ordering',         'frozen',  'Table QR se order (frozen)',                     true,  false, 910),
  ('website_builder', 'Website builder',     'frozen',  'Public website (frozen)',                        true,  false, 920),
  ('campaigns',       'Campaigns',           'frozen',  'SMS/WhatsApp campaigns (frozen)',                true,  false, 930),
  ('reviews',         'Reviews',             'frozen',  'Customer reviews (frozen)',                      true,  false, 940),
  ('reservations',    'Reservations',        'frozen',  'Reservation aur waiting list (frozen)',          true,  false, 950),
  ('platform_console','Platform console',    'frozen',  'SaaS console (frozen)',                          true,  false, 960)
on conflict (code) do nothing;

-- ---------- 7. seed: plan defaults (purane plans par map) ----------
insert into public.plan_modules (plan_id, module_code, enabled)
select p.id, m.code,
       case
         when m.kind = 'core' then true
         when m.kind = 'frozen' then false
         when p.name = 'Trial' then false
         when p.name = 'Basic' then m.code in ('deals', 'gift_cards', 'khata', 'delivery', 'inventory')
         else true
       end
from public.plans p
cross join public.modules m
on conflict (plan_id, module_code) do nothing;

-- ---------- 8. seed: demo tenant ka khata override (server-side test ke liye) ----------
insert into public.tenant_modules (tenant_id, module_code, enabled, source, note)
select t.id, 'khata', false, 'owner', 'POS khata entry point abhi band (owner decision 2026-12-05)'
from public.tenants t
where t.slug = 'demo'
on conflict (tenant_id, module_code) do nothing;

-- ---------- 9. verification ----------
do $$
declare
  v_modules integer;
  v_unknown boolean;
begin
  select count(*) into v_modules from public.modules;
  if v_modules < 20 then
    raise exception '0052: module registry adhoori hai (% rows)', v_modules;
  end if;

  select public.tenant_has_module('11111111-1111-1111-1111-111111111111', 'aisa_module_nahi') into v_unknown;
  if v_unknown is not false then
    raise exception '0052: unknown module ka jawab false hona chahiye';
  end if;
end
$$;
