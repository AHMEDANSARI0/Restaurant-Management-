-- 0019_tables_service.sql
-- Phase 23: table service — waiter ki tafseel + table move / merge.
--
-- Design:
--   * `dining_tables.waiter_id` = kis waiter ki table hai (nullable). FK composite
--     `(tenant_id, waiter_id)` → profiles — is liye doosre tenant ka banda assign nahi ho sakta.
--   * Table move / merge ka matlab ek hi cheez hai: us table par jo order abhi chalu hain
--     (open / sent_to_kitchen / ready / served) unhein doosri table par le jana.
--     - `move`   : target khali thi
--     - `merge`  : target par pehle se order thay (do tables ek bill)
--     Farq sirf audit/UI ka hai — data wahi badalta hai.
--   * Ye kaam ek function mein hota hai taake aadha adhoora na ho: ya saare order jayen
--     ya koi bhi na jaye. Purane (band) order apni table par hi rehte hain — history safe.

-- ---------- 0. preflight ----------
do $$
begin
  if to_regclass('public.dining_tables') is null then
    raise exception '0018_tables.sql pehle chalayein (Phase 22) — dining_tables table mojood nahi'
      using hint = 'supabase/migrations/0018_tables.sql chalayein, phir 0019_tables_service.sql dobara.';
  end if;
  if to_regclass('public.profiles') is null then
    raise exception '0001_foundation.sql pehle chalayein — profiles table mojood nahi'
      using hint = 'Migrations tarteeb se chalayein (0001 → 0019).';
  end if;
end
$$;

-- ---------- 1. waiter_id ----------
alter table public.dining_tables add column if not exists waiter_id uuid;

alter table public.dining_tables drop constraint if exists dining_tables_waiter_fk;
alter table public.dining_tables
  add constraint dining_tables_waiter_fk foreign key (tenant_id, waiter_id)
  references public.profiles (tenant_id, id) on delete set null;

create index if not exists dining_tables_waiter_idx
  on public.dining_tables (tenant_id, branch_id, waiter_id)
  where waiter_id is not null;

comment on column public.dining_tables.waiter_id is
  'Phase 23: is table ka zimmedar waiter (profiles). NULL = koi assign nahi.';

-- ---------- 2. waiter assign / clear ----------
-- Sirf usi tenant ka active staff assign ho sakta hai jo service par ho.
create or replace function public.assign_table_waiter(
  p_tenant uuid,
  p_table uuid,
  p_waiter uuid
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ok boolean;
begin
  if p_waiter is not null then
    select true into v_ok
    from public.profiles
    where id = p_waiter
      and tenant_id = p_tenant
      and is_active
      and role in ('waiter', 'cashier', 'manager', 'owner');

    if v_ok is null then
      raise exception 'waiter not found in this tenant';
    end if;
  end if;

  update public.dining_tables
  set waiter_id = p_waiter,
      updated_at = now()
  where tenant_id = p_tenant
    and id = p_table;

  if not found then
    raise exception 'table not found';
  end if;

  return true;
end
$$;

-- ---------- 3. table move / merge ----------
-- Saare chalu order ek hi baar mein doosri table par. Return: kitne order gaye.
create or replace function public.move_table_orders(
  p_tenant uuid,
  p_branch uuid,
  p_from uuid,
  p_to uuid
)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_label text;
  v_count integer := 0;
begin
  if p_from = p_to then
    raise exception 'source and target are the same table';
  end if;

  select coalesce(nullif(btrim(name), ''), code)
    into v_label
  from public.dining_tables
  where tenant_id = p_tenant
    and branch_id = p_branch
    and id = p_to
    and is_active;

  if v_label is null then
    raise exception 'target table not found or inactive';
  end if;

  update public.orders
  set table_id = p_to,
      table_label = v_label,
      updated_at = now()
  where tenant_id = p_tenant
    and branch_id = p_branch
    and table_id = p_from
    and status in ('open', 'sent_to_kitchen', 'ready', 'served');

  get diagnostics v_count = row_count;
  return v_count;
end
$$;

-- ---------- 4. grants ----------
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    grant execute on function public.assign_table_waiter(uuid, uuid, uuid) to authenticated;
    grant execute on function public.move_table_orders(uuid, uuid, uuid, uuid) to authenticated;
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.assign_table_waiter(uuid, uuid, uuid) to service_role;
    grant execute on function public.move_table_orders(uuid, uuid, uuid, uuid) to service_role;
  end if;
end
$$;

-- ---------- 5. demo: kuch tables par waiter (sirf agar demo staff mojood ho) ----------
do $$
declare
  v_tenant uuid;
  v_waiter uuid;
begin
  select id into v_tenant from public.tenants where slug = 'demo' limit 1;
  if v_tenant is null then
    return;
  end if;

  select id into v_waiter
  from public.profiles
  where tenant_id = v_tenant and is_active and role in ('waiter', 'cashier')
  order by full_name
  limit 1;

  if v_waiter is null then
    return;
  end if;

  update public.dining_tables
  set waiter_id = v_waiter
  where tenant_id = v_tenant
    and waiter_id is null
    and code in ('T1', 'T2', 'T3');
end
$$;
