-- 0018_tables.sql
-- Phase 22: dine-in tables + har table ka apna QR.
--
-- Design:
--   * `dining_tables` = ek asli mez (T1, T2, Terrace-3 ...). Har table ek branch ki hoti hai.
--   * Har table ka apna `qr_token` — customer table par baitha QR scan kare to menu khulta hai
--     aur order khud us table ke naam par chala jata hai (table number likhne ki zaroorat nahi).
--   * `orders.table_id` sirf dine-in orders par set hota hai; text `table_label` (Phase 1)
--     waise hi rehta hai — purane orders aur QR wale orders dono ke liye.
--   * Table **delete nahi hoti** — `is_active = false` (archive). Is liye FK `on delete restrict`:
--     jis table par purana order ho wo ghalti se bhi nahi ur sakti.
--   * Table "khali" kab hoti hai: us par koi bhi order jo abhi band nahi hua
--     (open / sent_to_kitchen / ready / served) **aur** jiska paisa baqi ho.
--     Paisa poora mil gaya => table khali (Phase 7 ka order_payment_status se hisaab).

-- ---------- 0. preflight (saaf error message) ----------
do $$
begin
  if to_regclass('public.orders') is null then
    raise exception '0004_orders.sql pehle chalayein (Phase 1) — orders table mojood nahi'
      using hint = 'supabase/migrations/0004_orders.sql chalayein, phir 0018_tables.sql dobara.';
  end if;
  if to_regclass('public.branches') is null then
    raise exception '0001_foundation.sql pehle chalayein — branches table mojood nahi'
      using hint = 'Migrations tarteeb se chalayein (0001 → 0018).';
  end if;
end
$$;

-- ---------- 1. dining_tables ----------
create table if not exists public.dining_tables (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  branch_id uuid not null,
  -- code: jo staff bolta hai ("T3", "TERRACE-2") — chhota, capital, bina space
  code text not null,
  -- name: optional aasan naam ("Window side")
  name text,
  seats smallint not null default 4,
  zone text,
  -- customer ke QR ke liye — global unique (public link par tenant ka pata nahi hota)
  qr_token text not null default replace(gen_random_uuid()::text, '-', ''),
  sort_order integer not null default 0,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, id),
  unique (tenant_id, branch_id, code),
  constraint dining_tables_code_check check (code ~ '^[A-Z0-9][A-Z0-9-]{0,11}$'),
  constraint dining_tables_name_check check (name is null or length(btrim(name)) between 1 and 40),
  constraint dining_tables_zone_check check (zone is null or length(btrim(zone)) <= 40),
  constraint dining_tables_seats_check check (seats between 1 and 99),
  constraint dining_tables_qr_check check (qr_token ~ '^[A-Za-z0-9_-]{8,40}$'),
  foreign key (tenant_id, branch_id)
    references public.branches (tenant_id, id) on delete restrict
);

-- ek token poore system mein ek hi table ka — warna QR kis table ka hai pata na chale
create unique index if not exists dining_tables_qr_token_key
  on public.dining_tables (qr_token);

create index if not exists dining_tables_branch_idx
  on public.dining_tables (tenant_id, branch_id, sort_order, code);

drop trigger if exists dining_tables_updated_at on public.dining_tables;
create trigger dining_tables_updated_at before update on public.dining_tables
  for each row execute function public.set_updated_at();

-- ---------- 2. orders.table_id ----------
alter table public.orders add column if not exists table_id uuid;

alter table public.orders drop constraint if exists orders_table_fk;
alter table public.orders
  add constraint orders_table_fk foreign key (tenant_id, table_id)
  references public.dining_tables (tenant_id, id) on delete restrict;

create index if not exists orders_table_idx
  on public.orders (tenant_id, branch_id, table_id)
  where table_id is not null;

comment on column public.orders.table_id is
  'Phase 22: dine-in table (dining_tables). NULL = takeaway/online/counter. table_label text copy rehta hai.';

-- ---------- 3. RLS ----------
alter table public.dining_tables enable row level security;

drop policy if exists dining_tables_select on public.dining_tables;
create policy dining_tables_select on public.dining_tables for select
  using (tenant_id = public.auth_tenant_id());

drop policy if exists dining_tables_write on public.dining_tables;
create policy dining_tables_write on public.dining_tables for all
  using (tenant_id = public.auth_tenant_id() and public.auth_role() in ('owner', 'manager'))
  with check (tenant_id = public.auth_tenant_id() and public.auth_role() in ('owner', 'manager'));

-- ---------- 4. grants (agar roles mojood hain) ----------
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    grant select, insert, update, delete on public.dining_tables to authenticated;
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant all privileges on public.dining_tables to service_role;
  end if;
end
$$;

-- ---------- 5. demo tenant ke liye 8 tables (sirf pehli dafa) ----------
-- Seed tab hi chalti hai jab demo tenant mojood ho aur us ki koi table na ho.
do $$
declare
  v_tenant uuid;
  v_branch uuid;
begin
  select id into v_tenant from public.tenants where slug = 'demo' limit 1;
  if v_tenant is null then
    return;
  end if;

  select id into v_branch
  from public.branches
  where tenant_id = v_tenant and is_active
  order by created_at, id
  limit 1;

  if v_branch is null then
    return;
  end if;

  if exists (select 1 from public.dining_tables where tenant_id = v_tenant) then
    return;
  end if;

  insert into public.dining_tables (tenant_id, branch_id, code, name, seats, zone, sort_order)
  values
    (v_tenant, v_branch, 'T1', null, 2, 'Ground', 1),
    (v_tenant, v_branch, 'T2', null, 2, 'Ground', 2),
    (v_tenant, v_branch, 'T3', null, 4, 'Ground', 3),
    (v_tenant, v_branch, 'T4', null, 4, 'Ground', 4),
    (v_tenant, v_branch, 'T5', null, 6, 'Ground', 5),
    (v_tenant, v_branch, 'T6', null, 6, 'Ground', 6),
    (v_tenant, v_branch, 'TERRACE-1', 'Terrace 1', 4, 'Terrace', 7),
    (v_tenant, v_branch, 'TAKEAWAY', 'Counter', 1, 'Counter', 8);
end
$$;
