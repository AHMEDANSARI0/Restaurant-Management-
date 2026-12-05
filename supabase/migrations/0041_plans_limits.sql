-- ============================================================
--  0041_plans_limits.sql
--  Phase 47.1 — plans, limits aur enforcement (pack: SaaS ops).
--
--  Masla: `plans` / `subscriptions` tables 0001 se mojood thin magar
--  unhein koi use nahi karta tha — na limit, na trial ka hisaab, na read-only.
--
--  Ye migration:
--    1) plans mein asli limits (branches, staff, tables, menu items, orders/month)
--    2) tenant_plan() — aik call mein plan + status + days left + read_only
--    3) plan_usage() / plan_check() — kitna use hua, kitna bacha
--    4) enforcement trigger — limit cross ho to INSERT ruk jaye (P0010)
--    5) read-only guard — subscription band ho to naya order na bane (P0011)
--    6) plan_assign() — platform admin plan badal sake
--  Sab idempotent. Jis tenant ki subscription row hi nahi, us par koi rok nahi
--  (purane tenants / tests kabhi na tootein).
-- ============================================================

-- ---------- 1. plans: asli limits ----------
alter table public.plans
  add column if not exists code text,
  add column if not exists max_branches integer,
  add column if not exists max_staff integer,
  add column if not exists max_tables integer,
  add column if not exists max_menu_items integer,
  add column if not exists max_orders_per_month integer,
  add column if not exists trial_days integer not null default 14,
  add column if not exists grace_days integer not null default 7,
  add column if not exists is_public boolean not null default true,
  add column if not exists sort_order integer not null default 0;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'plans_code_uniq') then
    alter table public.plans add constraint plans_code_uniq unique (code);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'plans_limits_chk') then
    alter table public.plans add constraint plans_limits_chk check (
      (max_branches is null or max_branches > 0)
      and (max_staff is null or max_staff > 0)
      and (max_tables is null or max_tables > 0)
      and (max_menu_items is null or max_menu_items > 0)
      and (max_orders_per_month is null or max_orders_per_month > 0)
      and trial_days between 0 and 90
      and grace_days between 0 and 60
    );
  end if;
end
$$;

-- 1b. teen asli plans (purane naam bhi chalti rahengi; code se pehchaan)
update public.plans set code = 'trial', sort_order = 0, price_minor = 0, trial_days = 14,
  max_branches = 1, max_staff = 5, max_tables = 12, max_menu_items = 80, max_orders_per_month = 500
where name = 'Trial' and (code is null or code = 'trial');

update public.plans set code = 'basic', sort_order = 10,
  max_branches = 3, max_staff = 25, max_tables = 60, max_menu_items = 400, max_orders_per_month = 6000
where name = 'Basic' and (code is null or code = 'basic');

update public.plans set code = 'pro', sort_order = 20,
  max_branches = 20, max_staff = 200, max_tables = 300, max_menu_items = 3000, max_orders_per_month = 60000
where name = 'Pro' and (code is null or code = 'pro');

-- 1c. agar purane seed ke naam badal chuke hon to code hisse se bhi set kar dein
update public.plans set code = 'trial' where code is null and name ilike '%trial%';
update public.plans set code = 'basic' where code is null and name ilike '%basic%';
update public.plans set code = 'pro' where code is null and name ilike '%pro%';

-- 1d. demo tenants = Pro plan par trial (demo mein limit na aaye, magar trial ka countdown dikhe)
update public.subscriptions s
   set plan_id = (select id from public.plans where code = 'pro')
 where exists (
   select 1 from public.tenants t where t.id = s.tenant_id and t.is_demo
 )
   and exists (select 1 from public.plans where code = 'pro');

-- ---------- 2. subscriptions: grace + period ----------
alter table public.subscriptions
  add column if not exists current_period_start timestamptz,
  add column if not exists past_due_since timestamptz,
  add column if not exists grace_until timestamptz,
  add column if not exists cancel_at_period_end boolean not null default false,
  add column if not exists note text;

create index if not exists subscriptions_tenant_idx on public.subscriptions (tenant_id, created_at desc);
create index if not exists subscriptions_due_idx on public.subscriptions (status, current_period_end)
  where status in ('trial', 'active', 'past_due');

-- ---------- 3. tenant_plan(): aik call mein poori tasveer ----------
-- Din ka hisaab tenant ke timezone se nahi, UTC se (billing simple rehna chahiye).
create or replace function public.tenant_plan(p_tenant uuid)
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_sub public.subscriptions;
  v_plan public.plans;
  v_grace timestamptz;
  v_read_only boolean := false;
  v_reason text := null;
  v_days_left integer;
begin
  select * into v_sub
  from public.subscriptions
  where tenant_id = p_tenant
  order by created_at desc
  limit 1;

  if v_sub.id is null then
    return jsonb_build_object(
      'tenant_id', p_tenant,
      'has_subscription', false,
      'status', 'none',
      'read_only', false,
      'reason', null
    );
  end if;

  select * into v_plan from public.plans where id = v_sub.plan_id;

  v_grace := coalesce(v_sub.grace_until, v_sub.current_period_end + make_interval(days => coalesce(v_plan.grace_days, 7)));

  if v_sub.status in ('suspended', 'cancelled') then
    v_read_only := true;
    v_reason := v_sub.status;
  elsif v_sub.status = 'trial' and v_sub.trial_ends_at is not null and v_sub.trial_ends_at < now() then
    -- trial khatam: grace tak chalta hai, uske baad sirf parhne ki ijazat
    if now() > v_sub.trial_ends_at + make_interval(days => coalesce(v_plan.grace_days, 7)) then
      v_read_only := true;
      v_reason := 'trial_expired';
    end if;
  elsif v_sub.status = 'past_due' then
    if now() > v_grace then
      v_read_only := true;
      v_reason := 'past_due';
    end if;
  end if;

  v_days_left := case
    when v_sub.status = 'trial' and v_sub.trial_ends_at is not null
      then greatest(0, ceil(extract(epoch from (v_sub.trial_ends_at - now())) / 86400)::int)
    when v_sub.current_period_end is not null
      then greatest(0, ceil(extract(epoch from (v_sub.current_period_end - now())) / 86400)::int)
    else null
  end;

  return jsonb_build_object(
    'tenant_id', p_tenant,
    'has_subscription', true,
    'status', v_sub.status,
    'plan_id', v_sub.plan_id,
    'plan_code', v_plan.code,
    'plan_name', v_plan.name,
    'price_minor', coalesce(v_plan.price_minor, 0),
    'currency', coalesce(v_plan.currency, 'PKR'),
    'trial_ends_at', v_sub.trial_ends_at,
    'current_period_end', v_sub.current_period_end,
    'grace_until', v_grace,
    'cancel_at_period_end', v_sub.cancel_at_period_end,
    'days_left', v_days_left,
    'read_only', v_read_only,
    'reason', v_reason,
    'limits', jsonb_build_object(
      'branches', v_plan.max_branches,
      'staff', v_plan.max_staff,
      'tables', v_plan.max_tables,
      'menu_items', v_plan.max_menu_items,
      'orders_per_month', v_plan.max_orders_per_month
    )
  );
end
$$;

-- ---------- 4. usage + check ----------
create or replace function public.plan_usage(p_tenant uuid)
returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'branches', (select count(*) from public.branches b where b.tenant_id = p_tenant and b.is_active),
    'staff', (
      select count(*) from public.profiles pr
      where pr.tenant_id = p_tenant and pr.is_active
        and pr.role in ('owner', 'manager', 'cashier', 'waiter', 'kitchen', 'rider')
    ),
    'tables', (select count(*) from public.dining_tables t where t.tenant_id = p_tenant and t.is_active),
    'menu_items', (select count(*) from public.menu_items mi where mi.tenant_id = p_tenant and mi.is_active),
    'orders_per_month', (
      select count(*) from public.orders o
      where o.tenant_id = p_tenant and o.created_at >= date_trunc('month', now())
    )
  );
$$;

-- limit -> usage key ka nisab
create or replace function public.plan_limit_key(p_key text)
returns text
language sql immutable as $$
  select case p_key
    when 'branches' then 'branches'
    when 'staff' then 'staff'
    when 'tables' then 'tables'
    when 'menu_items' then 'menu_items'
    when 'orders_per_month' then 'orders_per_month'
    else null
  end;
$$;

create or replace function public.plan_check(p_tenant uuid, p_key text, p_delta integer default 1)
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_plan jsonb := public.tenant_plan(p_tenant);
  v_limits jsonb := coalesce(v_plan -> 'limits', '{}'::jsonb);
  v_usage jsonb := public.plan_usage(p_tenant);
  v_limit integer;
  v_used integer;
  v_delta integer := greatest(coalesce(p_delta, 1), 0);
begin
  if public.plan_limit_key(p_key) is null then
    raise exception 'unknown plan limit: %', p_key using errcode = '22023';
  end if;

  if not coalesce((v_plan ->> 'has_subscription')::boolean, false) then
    return jsonb_build_object('allowed', true, 'limit', null, 'used', null, 'remaining', null, 'reason', 'no_subscription');
  end if;

  v_limit := (v_limits ->> p_key)::int;
  v_used := coalesce((v_usage ->> p_key)::int, 0);

  return jsonb_build_object(
    'allowed', v_limit is null or v_used + v_delta <= v_limit,
    'limit', v_limit,
    'used', v_used,
    'remaining', case when v_limit is null then null else greatest(v_limit - v_used, 0) end,
    'reason', case when v_limit is null then null else 'plan_limit' end
  );
end
$$;

-- ---------- 5. enforcement trigger ----------
create or replace function public.plan_limit_guard()
returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_tenant uuid;
  v_key text;
  v_check jsonb;
begin
  v_tenant := (to_jsonb(new) ->> 'tenant_id')::uuid;
  v_key := tg_argv[0];

  if v_tenant is null then
    return new;
  end if;

  v_check := public.plan_check(v_tenant, v_key, 1);

  if not coalesce((v_check ->> 'allowed')::boolean, true) then
    raise exception 'plan limit pura ho gaya: % (limit %, use %)',
      v_key, v_check ->> 'limit', v_check ->> 'used'
      using errcode = 'P0010';
  end if;

  return new;
end
$$;

drop trigger if exists plan_limit_branches on public.branches;
create trigger plan_limit_branches before insert on public.branches
  for each row execute function public.plan_limit_guard('branches');

drop trigger if exists plan_limit_tables on public.dining_tables;
create trigger plan_limit_tables before insert on public.dining_tables
  for each row execute function public.plan_limit_guard('tables');

drop trigger if exists plan_limit_menu_items on public.menu_items;
create trigger plan_limit_menu_items before insert on public.menu_items
  for each row execute function public.plan_limit_guard('menu_items');

drop trigger if exists plan_limit_staff on public.profiles;
create trigger plan_limit_staff before insert on public.profiles
  for each row execute function public.plan_limit_guard('staff');

-- orders/month: sirf naye order par (update par nahi, warna purani order edit ruk jaye)
drop trigger if exists plan_limit_orders on public.orders;
create trigger plan_limit_orders before insert on public.orders
  for each row execute function public.plan_limit_guard('orders_per_month');

-- ---------- 6. read-only guard (subscription band) ----------
create or replace function public.tenant_writable(p_tenant uuid)
returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'writable', not coalesce((public.tenant_plan(p_tenant) ->> 'read_only')::boolean, false),
    'reason', public.tenant_plan(p_tenant) ->> 'reason'
  );
$$;

create or replace function public.read_only_guard()
returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_tenant uuid := (to_jsonb(new) ->> 'tenant_id')::uuid;
  v_state jsonb;
begin
  if v_tenant is null then
    return new;
  end if;

  v_state := public.tenant_writable(v_tenant);

  if not coalesce((v_state ->> 'writable')::boolean, true) then
    raise exception 'subscription read-only hai (%) — naya order band', v_state ->> 'reason'
      using errcode = 'P0011';
  end if;

  return new;
end
$$;

drop trigger if exists read_only_orders on public.orders;
create trigger read_only_orders before insert on public.orders
  for each row execute function public.read_only_guard();

-- ---------- 7. plan_assign (platform admin) ----------
create or replace function public.plan_assign(p jsonb)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_tenant uuid := (p ->> 'tenant_id')::uuid;
  v_code text := nullif(btrim(coalesce(p ->> 'plan_code', '')), '');
  v_status text := coalesce(nullif(btrim(coalesce(p ->> 'status', '')), ''), 'active');
  v_plan public.plans;
  v_sub public.subscriptions;
  v_note text := nullif(btrim(coalesce(p ->> 'note', '')), '');
  v_days integer;
begin
  if not exists (select 1 from public.tenants where id = v_tenant) then
    raise exception 'tenant not found' using errcode = 'P0002';
  end if;

  if v_status not in ('trial', 'active', 'past_due', 'suspended', 'cancelled') then
    raise exception 'subscription status is not valid' using errcode = '22023';
  end if;

  select * into v_plan from public.plans where code = v_code and is_active;
  if v_plan.id is null then
    raise exception 'plan not found: %', v_code using errcode = 'P0002';
  end if;

  select * into v_sub
  from public.subscriptions
  where tenant_id = v_tenant
  order by created_at desc
  limit 1;

  v_days := coalesce(v_plan.trial_days, 14);

  if v_sub.id is null then
    insert into public.subscriptions (
      tenant_id, plan_id, status, trial_ends_at, current_period_start, current_period_end,
      grace_until, note
    ) values (
      v_tenant, v_plan.id, v_status,
      case when v_status = 'trial' then now() + make_interval(days => v_days) end,
      now(),
      case when v_status = 'trial' then null else now() + interval '1 month' end,
      null, v_note
    )
    returning * into v_sub;
  else
    update public.subscriptions
       set plan_id = v_plan.id,
           status = v_status,
           trial_ends_at = case
             when v_status = 'trial' then coalesce(v_sub.trial_ends_at, now() + make_interval(days => v_days))
             else v_sub.trial_ends_at
           end,
           current_period_start = coalesce(v_sub.current_period_start, now()),
           past_due_since = case when v_status = 'past_due' then coalesce(v_sub.past_due_since, now()) else null end,
           grace_until = case
             when v_status = 'past_due' then now() + make_interval(days => coalesce(v_plan.grace_days, 7))
             else null
           end,
           note = coalesce(v_note, v_sub.note)
     where id = v_sub.id
     returning * into v_sub;
  end if;

  return public.tenant_plan(v_tenant);
end
$$;

-- ---------- 7b. support tickets (owner ki plan/help request) ----------
create table if not exists public.support_tickets (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  subject text not null check (length(btrim(subject)) between 3 and 120),
  body text check (body is null or length(btrim(body)) between 1 and 2000),
  status text not null default 'open' check (status in ('open', 'waiting', 'closed')),
  priority text not null default 'normal' check (priority in ('low', 'normal', 'high')),
  source text not null default 'app' check (source in ('app', 'billing', 'email', 'phone')),
  handled_by uuid references public.profiles (id) on delete set null,
  resolved_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, id)
);

create index if not exists support_tickets_status_idx
  on public.support_tickets (status, created_at desc);

create table if not exists public.ticket_messages (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  ticket_id uuid not null,
  author text not null default 'tenant' check (author in ('tenant', 'platform')),
  body text not null check (length(btrim(body)) between 1 and 2000),
  created_at timestamptz not null default now(),
  constraint ticket_messages_ticket_fk foreign key (tenant_id, ticket_id)
    references public.support_tickets (tenant_id, id) on delete cascade
);

alter table public.support_tickets enable row level security;
alter table public.ticket_messages enable row level security;

drop policy if exists support_tickets_tenant on public.support_tickets;
create policy support_tickets_tenant on public.support_tickets for select
  using (tenant_id = public.auth_tenant_id());

drop policy if exists ticket_messages_tenant on public.ticket_messages;
create policy ticket_messages_tenant on public.ticket_messages for select
  using (tenant_id = public.auth_tenant_id());

-- ---------- 8. plan_list (UI ke liye) ----------
create or replace function public.plan_list()
returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', p.id,
    'code', p.code,
    'name', p.name,
    'price_minor', p.price_minor,
    'currency', p.currency,
    'is_active', p.is_active,
    'is_public', p.is_public,
    'trial_days', p.trial_days,
    'grace_days', p.grace_days,
    'limits', jsonb_build_object(
      'branches', p.max_branches,
      'staff', p.max_staff,
      'tables', p.max_tables,
      'menu_items', p.max_menu_items,
      'orders_per_month', p.max_orders_per_month
    )
  ) order by p.sort_order, p.price_minor), '[]'::jsonb)
  from public.plans p;
$$;

-- ---------- 9. grants ----------
revoke all on function public.tenant_plan(uuid) from public;
revoke all on function public.plan_usage(uuid) from public;
revoke all on function public.plan_check(uuid, text, integer) from public;
revoke all on function public.plan_limit_key(text) from public;
revoke all on function public.tenant_writable(uuid) from public;
revoke all on function public.plan_assign(jsonb) from public;
revoke all on function public.plan_list() from public;

grant execute on function public.tenant_plan(uuid) to authenticated, service_role;
grant execute on function public.plan_usage(uuid) to authenticated, service_role;
grant execute on function public.plan_check(uuid, text, integer) to authenticated, service_role;
grant execute on function public.plan_limit_key(text) to authenticated, service_role;
grant execute on function public.tenant_writable(uuid) to authenticated, service_role;
grant execute on function public.plan_assign(jsonb) to service_role;
grant execute on function public.plan_list() to authenticated, service_role;
