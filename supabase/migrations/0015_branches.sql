-- 0015_branches.sql
-- Phase 13: multi-branch (branch switcher + branch management + per-branch comparison).
--
-- Kya add hota hai:
--   1. branches par code / city / phone — har branch ki pehchaan (receipt, report, switcher)
--   2. branch_members — ek staff multiple branches par kaam kar sakta hai
--      (profiles.branch_id "home branch" hi rehta hai, wo bhi chalta hai)
--   3. auth_branch_ids() / auth_can_branch() — "is user ko kaun si branches dikh sakti hain"
--      owner = tenant ki saari active branches, manager/cashier = assigned branches
--   4. branch_list() / branch_overview() — branches page + comparison table (aaj + period P&L)
--   5. branch_create() / branch_update() / branch_assign_members() — service_role RPCs
--
-- Design note: data isolation tenant-level RLS se hoti hai (jaisa pehle se hai).
-- Branch-level access app layer par enforce hota hai (resolveAdminScope + auth_branch_ids),
-- take POS/KDS ke liye branch restriction dobara likhni na paray aur koi regression na aaye.

-- ---------- 1. branches: code / city / phone ----------
alter table public.branches
  add column if not exists code text,
  add column if not exists city text,
  add column if not exists phone text;

-- purane branches ko code do (per tenant unique, tarteeb se MAIN, BR-2, BR-3 ...)
with numbered as (
  select id,
         row_number() over (partition by tenant_id order by created_at, id) as rn
  from public.branches
  where code is null or btrim(code) = ''
)
update public.branches b
set code = case when n.rn = 1 then 'MAIN' else 'BR-' || n.rn end
from numbered n
where b.id = n.id;

alter table public.branches drop constraint if exists branches_code_format;
alter table public.branches
  add constraint branches_code_format
  check (code is null or code ~ '^[A-Z0-9][A-Z0-9-]{1,11}$');

create unique index if not exists branches_tenant_code_key
  on public.branches (tenant_id, code)
  where code is not null;

create index if not exists branches_tenant_active_idx
  on public.branches (tenant_id, is_active, created_at);

-- ---------- 2. branch_members (staff multiple branches par) ----------
create table if not exists public.branch_members (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  branch_id uuid not null,
  profile_id uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  unique (tenant_id, branch_id, profile_id),
  constraint branch_members_branch_fk foreign key (tenant_id, branch_id)
    references public.branches (tenant_id, id) on delete cascade
);

create index if not exists branch_members_profile_idx
  on public.branch_members (tenant_id, profile_id);
create index if not exists branch_members_branch_idx
  on public.branch_members (tenant_id, branch_id);

-- ---------- 3. helpers (branch access) ----------
create or replace function public.auth_profile_id() returns uuid
language sql stable security definer set search_path = public as $$
  select id from public.profiles where auth_user_id = auth.uid();
$$;

create or replace function public.auth_branch_ids() returns uuid[]
language sql stable security definer set search_path = public as $$
  with me as (
    select p.id, p.tenant_id, p.role, p.branch_id
    from public.profiles p
    where p.auth_user_id = auth.uid()
  )
  select coalesce(array_agg(distinct ids.branch_id), '{}'::uuid[])
  from (
    -- owner / platform admin => tenant ki saari active branches
    select b.id as branch_id
    from public.branches b
    join me on me.tenant_id = b.tenant_id
    where me.role in ('owner', 'platform_admin') and b.is_active
    union
    -- extra branches jahan staff assign hua hai
    select bm.branch_id
    from public.branch_members bm
    join me on me.id = bm.profile_id
    join public.branches b2 on b2.id = bm.branch_id and b2.is_active
    union
    -- home branch
    select me.branch_id
    from me
    where me.branch_id is not null
  ) ids;
$$;

create or replace function public.auth_can_branch(p_branch uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select p_branch is not null and p_branch = any (public.auth_branch_ids());
$$;

-- ---------- 3b. branch_members policies ----------
alter table public.branch_members enable row level security;

drop policy if exists branch_members_select on public.branch_members;
create policy branch_members_select on public.branch_members for select
  using (
    tenant_id = public.auth_tenant_id()
    and (
      public.auth_role() in ('owner', 'manager', 'platform_admin')
      or profile_id = public.auth_profile_id()
    )
  );

drop policy if exists branch_members_write on public.branch_members;
create policy branch_members_write on public.branch_members for all
  using (tenant_id = public.auth_tenant_id() and public.auth_role() in ('owner', 'manager'))
  with check (tenant_id = public.auth_tenant_id() and public.auth_role() in ('owner', 'manager'));

-- ---------- 4. branch_list ----------
create or replace function public.branch_list(p_tenant uuid)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(jsonb_agg(row_to_json(b)::jsonb order by b.is_active desc, b.created_at), '[]'::jsonb)
  from (
    select
      br.id,
      br.name,
      br.code,
      br.city,
      br.phone,
      br.timezone,
      br.business_day_cutoff,
      br.is_active,
      br.created_at,
      br.public_token,
      (select count(*)::integer from public.profiles p
        where p.tenant_id = br.tenant_id
          and (p.branch_id = br.id
               or exists (select 1 from public.branch_members bm
                          where bm.branch_id = br.id and bm.profile_id = p.id))) as staff_count
    from public.branches br
    where br.tenant_id = p_tenant
  ) b;
$$;

-- ---------- 5. branch_overview (comparison table) ----------
create or replace function public.branch_overview(p_tenant uuid, p_today date, p_from date, p_to date)
returns table (
  out_branch_id uuid,
  out_name text,
  out_code text,
  out_city text,
  out_is_active boolean,
  out_staff_count integer,
  out_today_orders integer,
  out_today_sales_minor bigint,
  out_period_orders integer,
  out_period_sales_minor bigint,
  out_period_net_profit_minor bigint,
  out_period_expenses_minor bigint,
  out_period_food_cost_minor bigint,
  out_last_order_at timestamptz
)
language sql
stable
security definer
set search_path = public
as $$
  select
    b.id,
    b.name,
    b.code,
    b.city,
    b.is_active,
    coalesce(st.staff_count, 0)::integer,
    coalesce(td.orders_count, 0)::integer,
    coalesce(td.sales_minor, 0)::bigint,
    coalesce(pd.orders_count, 0)::integer,
    coalesce(pd.sales_minor, 0)::bigint,
    coalesce(pd.net_profit_minor, 0)::bigint,
    coalesce(pd.expenses_minor, 0)::bigint,
    coalesce(pd.food_cost_minor, 0)::bigint,
    lo.last_order_at
  from public.branches b
  left join lateral (
    select count(*)::integer as orders_count,
           coalesce(sum(o.total_minor), 0)::bigint as sales_minor
    from public.orders o
    where o.tenant_id = b.tenant_id
      and o.branch_id = b.id
      and o.business_date = p_today
      and o.status <> 'voided'
  ) td on true
  left join lateral (
    select (v ->> 'orders_count')::integer as orders_count,
           (v ->> 'sales_minor')::bigint as sales_minor,
           (v ->> 'net_profit_minor')::bigint as net_profit_minor,
           (v ->> 'expenses_minor')::bigint as expenses_minor,
           (v ->> 'food_cost_minor')::bigint as food_cost_minor
    from (select public.profit_and_loss(b.id, p_from, p_to) as v) x
  ) pd on true
  left join lateral (
    select count(*)::integer as staff_count
    from public.profiles p
    where p.tenant_id = b.tenant_id
      and (p.branch_id = b.id
           or exists (select 1 from public.branch_members bm
                      where bm.branch_id = b.id and bm.profile_id = p.id))
  ) st on true
  left join lateral (
    select max(o.created_at) as last_order_at
    from public.orders o
    where o.tenant_id = b.tenant_id and o.branch_id = b.id
  ) lo on true
  where b.tenant_id = p_tenant
  order by b.is_active desc, b.created_at asc, b.name;
$$;

-- ---------- 6. branch_create ----------
create or replace function public.branch_create(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_tenant uuid := (p ->> 'tenant_id')::uuid;
  v_name text := btrim(coalesce(p ->> 'name', ''));
  v_code text := upper(btrim(coalesce(p ->> 'code', '')));
  v_city text := nullif(btrim(coalesce(p ->> 'city', '')), '');
  v_phone text := nullif(btrim(coalesce(p ->> 'phone', '')), '');
  v_timezone text := coalesce(nullif(btrim(coalesce(p ->> 'timezone', '')), ''), 'Asia/Karachi');
  v_cutoff time := coalesce(nullif(btrim(coalesce(p ->> 'business_day_cutoff', '')), '')::time, '05:00');
  v_count integer;
  v_id uuid;
begin
  if v_tenant is null then raise exception 'tenant_id chahiye'; end if;
  if not exists (select 1 from public.tenants where id = v_tenant) then
    raise exception 'tenant mojood nahi';
  end if;

  if length(v_name) < 2 or length(v_name) > 80 then
    raise exception 'branch ka naam 2 se 80 characters ka hona chahiye';
  end if;

  if v_code = '' then
    select count(*) + 1 into v_count from public.branches where tenant_id = v_tenant;
    v_code := case when v_count = 1 then 'MAIN' else 'BR-' || v_count end;
  end if;

  if v_code !~ '^[A-Z0-9][A-Z0-9-]{1,11}$' then
    raise exception 'code sirf A-Z, 0-9 aur - ho sakta hai (2 se 12 characters)';
  end if;

  if exists (select 1 from public.branches where tenant_id = v_tenant and code = v_code) then
    raise exception 'ye code (%) pehle se mojood hai', v_code;
  end if;

  if v_phone is not null and v_phone !~ '^[0-9+() -]{7,20}$' then
    raise exception 'phone number theek nahi';
  end if;
  if v_city is not null and length(v_city) > 60 then
    raise exception 'city ka naam bohat lamba hai';
  end if;

  select count(*) into v_count from public.branches where tenant_id = v_tenant and is_active;
  if v_count >= 25 then
    raise exception 'ek tenant par 25 se zyada active branches nahi ban sakti';
  end if;

  insert into public.branches (tenant_id, name, code, city, phone, timezone, business_day_cutoff)
  values (v_tenant, v_name, v_code, v_city, v_phone, v_timezone, v_cutoff)
  returning id into v_id;

  return jsonb_build_object(
    'out_branch_id', v_id,
    'out_name', v_name,
    'out_code', v_code,
    'out_is_active', true
  );
end
$$;

-- ---------- 7. branch_update ----------
create or replace function public.branch_update(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_tenant uuid := (p ->> 'tenant_id')::uuid;
  v_id uuid := (p ->> 'branch_id')::uuid;
  v_name text;
  v_code text;
  v_city text;
  v_phone text;
  v_active boolean := coalesce((p ->> 'is_active')::boolean, null);
  v_existing public.branches;
  v_active_count integer;
begin
  if v_tenant is null or v_id is null then raise exception 'tenant_id aur branch_id chahiye'; end if;

  select * into v_existing from public.branches where id = v_id and tenant_id = v_tenant;
  if v_existing.id is null then raise exception 'branch mojood nahi'; end if;

  v_name := nullif(btrim(coalesce(p ->> 'name', '')), '');
  v_code := upper(nullif(btrim(coalesce(p ->> 'code', '')), ''));
  v_city := nullif(btrim(coalesce(p ->> 'city', '')), '');
  v_phone := nullif(btrim(coalesce(p ->> 'phone', '')), '');

  if v_name is not null and (length(v_name) < 2 or length(v_name) > 80) then
    raise exception 'branch ka naam 2 se 80 characters ka hona chahiye';
  end if;

  if v_code is not null then
    if v_code !~ '^[A-Z0-9][A-Z0-9-]{1,11}$' then
      raise exception 'code sirf A-Z, 0-9 aur - ho sakta hai (2 se 12 characters)';
    end if;
    if exists (
      select 1 from public.branches
      where tenant_id = v_tenant and code = v_code and id <> v_id
    ) then
      raise exception 'ye code (%) pehle se mojood hai', v_code;
    end if;
  end if;

  if v_phone is not null and v_phone !~ '^[0-9+() -]{7,20}$' then
    raise exception 'phone number theek nahi';
  end if;
  if v_city is not null and length(v_city) > 60 then
    raise exception 'city ka naam bohat lamba hai';
  end if;

  -- aakhri active branch ko band nahi kar sakte (warna app ke paas koi branch na rahe)
  if v_active is false and v_existing.is_active then
    select count(*) into v_active_count
    from public.branches where tenant_id = v_tenant and is_active;
    if v_active_count <= 1 then
      raise exception 'aakhri active branch ko band nahi kiya ja sakta';
    end if;
  end if;

  update public.branches
  set name = coalesce(v_name, name),
      code = coalesce(v_code, code),
      city = coalesce(v_city, city),
      phone = coalesce(v_phone, phone),
      is_active = coalesce(v_active, is_active)
  where id = v_id and tenant_id = v_tenant;

  return jsonb_build_object(
    'out_branch_id', v_id,
    'out_name', coalesce(v_name, v_existing.name),
    'out_code', coalesce(v_code, v_existing.code),
    'out_is_active', coalesce(v_active, v_existing.is_active)
  );
end
$$;

-- ---------- 8. branch_assign_members ----------
create or replace function public.branch_assign_members(p_tenant uuid, p_branch uuid, p_profile_ids uuid[])
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count integer := 0;
  v_profile uuid;
begin
  if p_tenant is null or p_branch is null then raise exception 'tenant aur branch chahiye'; end if;

  if not exists (select 1 from public.branches where id = p_branch and tenant_id = p_tenant) then
    raise exception 'branch mojood nahi';
  end if;

  delete from public.branch_members
  where tenant_id = p_tenant and branch_id = p_branch;

  foreach v_profile in array coalesce(p_profile_ids, '{}'::uuid[]) loop
    if not exists (
      select 1 from public.profiles where id = v_profile and tenant_id = p_tenant
    ) then
      raise exception 'profile % is tenant ka nahi hai', v_profile;
    end if;

    -- owner ko assign karne ki zaroorat nahi (usko sab branches dikhti hain)
    if exists (select 1 from public.profiles where id = v_profile and role = 'owner') then
      continue;
    end if;

    insert into public.branch_members (tenant_id, branch_id, profile_id)
    values (p_tenant, p_branch, v_profile)
    on conflict (tenant_id, branch_id, profile_id) do nothing;

    v_count := v_count + 1;
  end loop;

  return v_count;
end
$$;

-- ---------- 9. grants ----------
revoke all on function public.auth_profile_id() from public;
revoke all on function public.auth_branch_ids() from public;
revoke all on function public.auth_can_branch(uuid) from public;
revoke all on function public.branch_list(uuid) from public;
revoke all on function public.branch_overview(uuid, date, date, date) from public;
revoke all on function public.branch_create(jsonb) from public;
revoke all on function public.branch_update(jsonb) from public;
revoke all on function public.branch_assign_members(uuid, uuid, uuid[]) from public;

grant execute on function public.auth_profile_id() to authenticated, anon;
grant execute on function public.auth_branch_ids() to authenticated, anon;
grant execute on function public.auth_can_branch(uuid) to authenticated, anon;
grant execute on function public.branch_list(uuid) to service_role;
grant execute on function public.branch_overview(uuid, date, date, date) to service_role;
grant execute on function public.branch_create(jsonb) to service_role;
grant execute on function public.branch_update(jsonb) to service_role;
grant execute on function public.branch_assign_members(uuid, uuid, uuid[]) to service_role;

-- ---------- 10. demo data (sirf demo tenant ke liye) ----------
insert into public.branches (id, tenant_id, name, code, city, phone, address)
values (
  'a1111111-1111-1111-1111-111111111112',
  '11111111-1111-1111-1111-111111111111',
  'Gulshan Branch',
  'GLN-02',
  'Karachi',
  '+922134567890',
  '{"line1": "Main University Road", "area": "Gulshan-e-Iqbal"}'::jsonb
)
on conflict (id) do nothing;

-- demo manager ko dono branches par assign karein (multi-branch demo)
insert into public.branch_members (tenant_id, branch_id, profile_id)
select '11111111-1111-1111-1111-111111111111',
       'a1111111-1111-1111-1111-111111111112',
       p.id
from public.profiles p
where p.tenant_id = '11111111-1111-1111-1111-111111111111'
  and p.role in ('manager')
on conflict (tenant_id, branch_id, profile_id) do nothing;
