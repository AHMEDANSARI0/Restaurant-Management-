-- Phase 9: customers, loyalty points, vouchers, segments and the owner daily summary.
--
-- Points sirf ledger se hote hain (append only). customers.points ek cache hai jo
-- ledger ke saath hi update hota hai — audit ke liye ledger hamesha sach rahega.

-- ---------- customers ----------
create table public.customers (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  phone text not null check (length(btrim(phone)) between 7 and 20),
  name text,
  email text,
  birthday date,
  notes text,
  tags text[] not null default '{}',
  is_opted_in boolean not null default false,
  consent_at timestamptz,
  consent_source text,
  points integer not null default 0 check (points >= 0),
  orders_count integer not null default 0 check (orders_count >= 0),
  lifetime_spend_minor bigint not null default 0 check (lifetime_spend_minor >= 0),
  first_order_at timestamptz,
  last_order_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, id),
  unique (tenant_id, phone)
);

create index customers_recent_idx on public.customers (tenant_id, last_order_at desc nulls last);

create trigger customers_updated_at before update on public.customers
  for each row execute function public.set_updated_at();

-- ---------- orders -> customer link ----------
alter table public.orders add column customer_id uuid;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'orders_customer_fk') then
    alter table public.orders
      add constraint orders_customer_fk
      foreign key (tenant_id, customer_id)
      references public.customers (tenant_id, id) on delete set null;
  end if;
end $$;

create index orders_customer_idx on public.orders (tenant_id, customer_id);

-- ---------- loyalty config (per tenant) ----------
create table public.loyalty_configs (
  tenant_id uuid primary key references public.tenants (id) on delete cascade,
  is_enabled boolean not null default true,
  earn_points_per_100 integer not null default 1 check (earn_points_per_100 >= 0),
  point_value_minor bigint not null default 100 check (point_value_minor >= 0),
  min_redeem_points integer not null default 100 check (min_redeem_points >= 0),
  tier_silver_spend_minor bigint not null default 500000 check (tier_silver_spend_minor >= 0),
  tier_gold_spend_minor bigint not null default 2000000 check (tier_gold_spend_minor >= 0),
  updated_at timestamptz not null default now()
);

create trigger loyalty_configs_updated_at before update on public.loyalty_configs
  for each row execute function public.set_updated_at();

-- ---------- points ledger (append only) ----------
create table public.loyalty_ledger (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  customer_id uuid not null,
  order_id uuid,
  kind text not null check (kind in ('earn', 'redeem', 'adjust', 'bonus')),
  points integer not null check (points <> 0),
  note text,
  actor_profile_id uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  unique (tenant_id, id),
  foreign key (tenant_id, customer_id)
    references public.customers (tenant_id, id) on delete cascade,
  foreign key (tenant_id, order_id)
    references public.orders (tenant_id, id) on delete set null
);

create index loyalty_ledger_customer_idx on public.loyalty_ledger (tenant_id, customer_id, created_at desc);

create or replace rule loyalty_ledger_no_update as
  on update to public.loyalty_ledger do instead nothing;
create or replace rule loyalty_ledger_no_delete as
  on delete to public.loyalty_ledger do instead nothing;

-- ---------- vouchers ----------
create table public.customer_vouchers (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  customer_id uuid not null,
  discount_id uuid not null references public.discounts (id) on delete restrict,
  code text not null,
  points_spent integer not null check (points_spent > 0),
  amount_minor bigint not null check (amount_minor > 0),
  status text not null default 'active' check (status in ('active', 'redeemed', 'expired')),
  expires_at timestamptz,
  created_at timestamptz not null default now(),
  unique (tenant_id, id),
  unique (tenant_id, code),
  foreign key (tenant_id, customer_id)
    references public.customers (tenant_id, id) on delete cascade
);

create index customer_vouchers_customer_idx on public.customer_vouchers (tenant_id, customer_id, created_at desc);

-- ---------- helpers ----------
create or replace function public.normalize_phone(p_phone text) returns text
language sql
immutable
as $$
  select nullif(regexp_replace(coalesce(p_phone, ''), '[^0-9+]', '', 'g'), '');
$$;

create or replace function public.crm_ensure_customer(
  p_tenant uuid,
  p_phone text,
  p_name text default null
) returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_phone text := public.normalize_phone(p_phone);
  v_id uuid;
begin
  if v_phone is null or length(v_phone) < 7 then
    raise exception 'valid phone is required' using errcode = '22023';
  end if;

  select id into v_id from public.customers
  where tenant_id = p_tenant and phone = v_phone;

  if v_id is null then
    insert into public.customers (tenant_id, phone, name)
    values (p_tenant, v_phone, nullif(btrim(p_name), ''))
    returning id into v_id;
  elsif p_name is not null and btrim(p_name) <> '' then
    update public.customers
    set name = coalesce(nullif(name, ''), btrim(p_name))
    where id = v_id;
  end if;

  return v_id;
end;
$$;

create or replace function public.crm_refresh_customer_stats(p_customer uuid) returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_tenant uuid;
begin
  select tenant_id into v_tenant from public.customers where id = p_customer;
  if v_tenant is null then
    return;
  end if;

  update public.customers c
  set orders_count = coalesce(s.orders_count, 0),
      lifetime_spend_minor = coalesce(s.spend_minor, 0),
      first_order_at = s.first_at,
      last_order_at = s.last_at
  from (
    select
      count(*)::integer as orders_count,
      coalesce(sum(o.total_minor), 0)::bigint as spend_minor,
      min(o.created_at) as first_at,
      max(o.created_at) as last_at
    from public.orders o
    where o.tenant_id = v_tenant
      and o.customer_id = p_customer
      and o.status <> 'voided'
  ) s
  where c.id = p_customer;
end;
$$;

-- ---------- order -> customer (automatic) ----------
create or replace function public.crm_link_order_customer() returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_customer uuid;
begin
  if new.customer_phone is null or btrim(new.customer_phone) = '' then
    return new;
  end if;

  v_customer := public.crm_ensure_customer(new.tenant_id, new.customer_phone, new.customer_name);

  update public.orders
  set customer_id = v_customer
  where id = new.id and customer_id is distinct from v_customer;

  perform public.crm_refresh_customer_stats(v_customer);

  return new;
end;
$$;

create trigger orders_link_customer after insert on public.orders
  for each row execute function public.crm_link_order_customer();
create trigger orders_link_customer_update after update of customer_phone, customer_name, status on public.orders
  for each row execute function public.crm_link_order_customer();

-- ---------- loyalty: earn ----------
create or replace function public.loyalty_award_order(p_order uuid) returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_order public.orders;
  v_config public.loyalty_configs;
  v_points integer;
begin
  select * into v_order from public.orders where id = p_order;
  if not found or v_order.customer_id is null or v_order.status = 'voided' then
    return 0;
  end if;

  select * into v_config from public.loyalty_configs where tenant_id = v_order.tenant_id;
  if not found or not v_config.is_enabled or v_config.earn_points_per_100 <= 0 then
    return 0;
  end if;

  -- Ek order par sirf ek dafa earn.
  if exists (
    select 1 from public.loyalty_ledger
    where tenant_id = v_order.tenant_id and order_id = v_order.id and kind = 'earn'
  ) then
    return 0;
  end if;

  -- Rs 100 = 10000 paisa, is liye floor(total / 10000) * earn_points_per_100
  v_points := floor(v_order.total_minor::numeric / 10000)::integer * v_config.earn_points_per_100;
  if v_points <= 0 then
    return 0;
  end if;

  insert into public.loyalty_ledger (tenant_id, customer_id, order_id, kind, points, note)
  values (v_order.tenant_id, v_order.customer_id, v_order.id, 'earn', v_points, 'order #' || v_order.order_number);

  update public.customers
  set points = points + v_points
  where id = v_order.customer_id;

  perform public.crm_refresh_customer_stats(v_order.customer_id);

  return v_points;
end;
$$;

create or replace function public.loyalty_on_order_status() returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_earned integer;
begin
  if new.status = 'completed' then
    perform public.loyalty_award_order(new.id);
  elsif new.status = 'voided' and old.status <> 'voided' then
    -- Void hua to us order par mile points wapas.
    select points into v_earned from public.loyalty_ledger
    where tenant_id = new.tenant_id and order_id = new.id and kind = 'earn'
    limit 1;

    if v_earned is not null and v_earned > 0 then
      insert into public.loyalty_ledger (tenant_id, customer_id, order_id, kind, points, note)
      values (new.tenant_id, new.customer_id, new.id, 'adjust', -v_earned, 'order void');

      update public.customers
      set points = greatest(points - v_earned, 0)
      where id = new.customer_id;
    end if;

    if new.customer_id is not null then
      perform public.crm_refresh_customer_stats(new.customer_id);
    end if;
  end if;

  return new;
end;
$$;

create trigger orders_loyalty_status after update of status on public.orders
  for each row execute function public.loyalty_on_order_status();

-- ---------- loyalty: redeem ----------
create or replace function public.loyalty_redeem_points(p_payload jsonb)
returns table (voucher_code text, discount_id uuid, amount_minor bigint, points_left integer)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_customer public.customers;
  v_config public.loyalty_configs;
  v_points integer := coalesce((p_payload ->> 'points')::integer, 0);
  v_amount bigint;
  v_code text;
  v_discount uuid;
begin
  select * into v_customer from public.customers
  where id = nullif(p_payload ->> 'customer_id', '')::uuid;
  if not found then
    raise exception 'customer not found' using errcode = 'P0002';
  end if;

  select * into v_config from public.loyalty_configs where tenant_id = v_customer.tenant_id;
  if not found or not v_config.is_enabled then
    raise exception 'loyalty program is off' using errcode = '22023';
  end if;

  if v_points < v_config.min_redeem_points then
    raise exception 'minimum redeem is % points', v_config.min_redeem_points using errcode = '22023';
  end if;

  if v_points > v_customer.points then
    raise exception 'customer has only % points', v_customer.points using errcode = '22023';
  end if;

  v_amount := v_points::bigint * v_config.point_value_minor;
  if v_amount <= 0 then
    raise exception 'points have no value configured' using errcode = '22023';
  end if;

  v_code := 'LP' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8));

  insert into public.discounts (
    tenant_id, code, name, kind, value_minor, min_order_minor, max_uses, starts_at, ends_at, is_active
  ) values (
    v_customer.tenant_id, v_code,
    'Loyalty voucher ' || coalesce(v_customer.name, v_customer.phone),
    'amount', v_amount, 0, 1, now(), now() + interval '30 days', true
  )
  returning id into v_discount;

  insert into public.customer_vouchers (
    tenant_id, customer_id, discount_id, code, points_spent, amount_minor, expires_at
  ) values (
    v_customer.tenant_id, v_customer.id, v_discount, v_code, v_points, v_amount, now() + interval '30 days'
  );

  insert into public.loyalty_ledger (tenant_id, customer_id, kind, points, note, actor_profile_id)
  values (
    v_customer.tenant_id, v_customer.id, 'redeem', -v_points,
    'voucher ' || v_code,
    nullif(p_payload ->> 'actor_profile_id', '')::uuid
  );

  update public.customers
  set points = points - v_points
  where id = v_customer.id;

  return query select v_code, v_discount, v_amount, (v_customer.points - v_points);
end;
$$;

create or replace function public.loyalty_adjust_points(p_payload jsonb)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_customer public.customers;
  v_points integer := coalesce((p_payload ->> 'points')::integer, 0);
  v_new integer;
begin
  select * into v_customer from public.customers
  where id = nullif(p_payload ->> 'customer_id', '')::uuid;
  if not found then
    raise exception 'customer not found' using errcode = 'P0002';
  end if;

  if v_points = 0 then
    raise exception 'points cannot be zero' using errcode = '22023';
  end if;

  v_new := v_customer.points + v_points;
  if v_new < 0 then
    raise exception 'points cannot go below zero' using errcode = '22023';
  end if;

  insert into public.loyalty_ledger (tenant_id, customer_id, kind, points, note, actor_profile_id)
  values (
    v_customer.tenant_id, v_customer.id, 'adjust', v_points,
    coalesce(nullif(p_payload ->> 'note', ''), 'manual adjustment'),
    nullif(p_payload ->> 'actor_profile_id', '')::uuid
  );

  update public.customers set points = v_new where id = v_customer.id;

  return v_new;
end;
$$;

-- ---------- segments ----------
create or replace function public.crm_customers(p_tenant uuid, p_search text default null)
returns table (
  customer_id uuid,
  name text,
  phone text,
  points integer,
  orders_count integer,
  lifetime_spend_minor bigint,
  last_order_at timestamptz,
  days_since_last integer,
  tier text,
  segment text,
  is_opted_in boolean,
  tags text[]
)
language sql
stable
security definer
set search_path = public
as $$
  with config as (
    select * from public.loyalty_configs where tenant_id = p_tenant
  )
  select
    c.id,
    coalesce(c.name, 'Guest'),
    c.phone,
    c.points,
    c.orders_count,
    c.lifetime_spend_minor,
    c.last_order_at,
    case when c.last_order_at is null then null
         else extract(day from now() - c.last_order_at)::integer end,
    case
      when c.lifetime_spend_minor >= coalesce((select tier_gold_spend_minor from config), 2000000) then 'gold'
      when c.lifetime_spend_minor >= coalesce((select tier_silver_spend_minor from config), 500000) then 'silver'
      else 'bronze'
    end,
    case
      when c.last_order_at is not null and c.last_order_at < now() - interval '30 days' then 'lapsed'
      when c.orders_count <= 1 then 'new'
      when c.lifetime_spend_minor >= coalesce((select tier_gold_spend_minor from config), 2000000) then 'high_value'
      else 'repeat'
    end,
    c.is_opted_in,
    c.tags
  from public.customers c
  where c.tenant_id = p_tenant
    and (
      p_search is null
      or btrim(p_search) = ''
      or c.phone like '%' || public.normalize_phone(p_search) || '%'
      or coalesce(c.name, '') ilike '%' || btrim(p_search) || '%'
    )
  order by c.last_order_at desc nulls last, c.created_at desc;
$$;

create or replace function public.crm_customer_profile(p_customer uuid)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'customer', to_jsonb(c) - 'tenant_id',
    'orders', coalesce((
      select jsonb_agg(jsonb_build_object(
        'order_id', o.id,
        'order_number', o.order_number,
        'business_date', o.business_date,
        'status', o.status,
        'source', o.source,
        'total_minor', o.total_minor,
        'created_at', o.created_at
      ) order by o.created_at desc)
      from public.orders o
      where o.tenant_id = c.tenant_id and o.customer_id = c.id
      limit 25
    ), '[]'::jsonb),
    'points_ledger', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', l.id, 'kind', l.kind, 'points', l.points, 'note', l.note, 'created_at', l.created_at
      ) order by l.created_at desc)
      from public.loyalty_ledger l
      where l.tenant_id = c.tenant_id and l.customer_id = c.id
      limit 25
    ), '[]'::jsonb),
    'vouchers', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', v.id, 'code', v.code, 'amount_minor', v.amount_minor,
        'status', v.status, 'expires_at', v.expires_at, 'created_at', v.created_at
      ) order by v.created_at desc)
      from public.customer_vouchers v
      where v.tenant_id = c.tenant_id and v.customer_id = c.id
      limit 25
    ), '[]'::jsonb)
  )
  from public.customers c
  where c.id = p_customer;
$$;

-- ---------- owner daily summary ----------
create or replace function public.owner_daily_summary(p_branch uuid, p_date date)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_tenant uuid;
  v_result jsonb;
begin
  select tenant_id into v_tenant from public.branches where id = p_branch;
  if v_tenant is null then
    raise exception 'branch not found' using errcode = 'P0002';
  end if;

  with scope as (
    select * from public.orders
    where tenant_id = v_tenant and branch_id = p_branch and business_date = p_date
  ),
  live as (
    select * from scope where status <> 'voided'
  ),
  paid as (
    select p.method_code, sum(p.amount_minor)::bigint as amount_minor
    from public.order_payments p
    join live o on o.id = p.order_id
    where p.status = 'captured'
    group by p.method_code
  ),
  top_items as (
    select i.name, sum(i.quantity_milli)::bigint as qty_milli, sum(i.total_minor)::bigint as amount_minor
    from public.order_items i
    join live o on o.id = i.order_id
    group by i.name
    order by 3 desc
    limit 5
  ),
  new_customers as (
    select count(*)::integer as cnt from public.customers
    where tenant_id = v_tenant and created_at::date = p_date
  ),
  points as (
    select
      coalesce(sum(case when kind = 'earn' then points end), 0)::integer as earned,
      coalesce(sum(case when kind = 'redeem' then -points end), 0)::integer as redeemed
    from public.loyalty_ledger
    where tenant_id = v_tenant and created_at::date = p_date
  ),
  stock_alerts as (
    select count(*)::integer as cnt
    from public.inventory_stock_view v
    where v.branch_id = p_branch and v.is_low
  )
  select jsonb_build_object(
    'branch_id', p_branch,
    'date', p_date,
    'orders', (select count(*) from live),
    'voided_orders', (select count(*) from scope where status = 'voided'),
    'voided_value_minor', (select coalesce(sum(total_minor), 0) from scope where status = 'voided'),
    'sales_minor', (select coalesce(sum(total_minor), 0) from live),
    'discount_minor', (select coalesce(sum(discount_minor), 0) from live),
    'tax_minor', (select coalesce(sum(tax_minor), 0) from live),
    'average_ticket_minor', (
      select case when count(*) = 0 then 0
                  else round(sum(total_minor)::numeric / count(*))::bigint end
      from live
    ),
    'paid_minor', (select coalesce(sum(amount_minor), 0) from paid),
    'by_method', coalesce((select jsonb_object_agg(method_code, amount_minor) from paid), '{}'::jsonb),
    'qr_orders', (select count(*) from live where source = 'qr'),
    'pos_orders', (select count(*) from live where source = 'pos'),
    'top_items', coalesce((
      select jsonb_agg(jsonb_build_object('name', name, 'qty_milli', qty_milli, 'amount_minor', amount_minor))
      from top_items
    ), '[]'::jsonb),
    'new_customers', (select cnt from new_customers),
    'points_earned', (select earned from points),
    'points_redeemed', (select redeemed from points),
    'low_stock_items', (select cnt from stock_alerts)
  ) into v_result;

  return v_result;
end;
$$;

-- ---------- RLS ----------
alter table public.customers enable row level security;
alter table public.loyalty_configs enable row level security;
alter table public.loyalty_ledger enable row level security;
alter table public.customer_vouchers enable row level security;

create policy customers_all on public.customers for all
  using (tenant_id = public.auth_tenant_id())
  with check (tenant_id = public.auth_tenant_id());

create policy loyalty_configs_all on public.loyalty_configs for all
  using (tenant_id = public.auth_tenant_id())
  with check (tenant_id = public.auth_tenant_id());

create policy loyalty_ledger_select on public.loyalty_ledger for select
  using (tenant_id = public.auth_tenant_id());

create policy customer_vouchers_select on public.customer_vouchers for select
  using (tenant_id = public.auth_tenant_id());

-- ---------- permissions ----------
revoke all on function public.crm_ensure_customer(uuid, text, text) from public;
revoke all on function public.crm_refresh_customer_stats(uuid) from public;
revoke all on function public.loyalty_award_order(uuid) from public;
revoke all on function public.loyalty_redeem_points(jsonb) from public;
revoke all on function public.loyalty_adjust_points(jsonb) from public;
revoke all on function public.crm_customers(uuid, text) from public;
revoke all on function public.crm_customer_profile(uuid) from public;
revoke all on function public.owner_daily_summary(uuid, date) from public;

grant execute on function public.crm_ensure_customer(uuid, text, text) to service_role;
grant execute on function public.crm_refresh_customer_stats(uuid) to service_role;
grant execute on function public.loyalty_award_order(uuid) to service_role;
grant execute on function public.loyalty_redeem_points(jsonb) to service_role;
grant execute on function public.loyalty_adjust_points(jsonb) to service_role;
grant execute on function public.crm_customers(uuid, text) to service_role;
grant execute on function public.crm_customer_profile(uuid) to service_role;
grant execute on function public.owner_daily_summary(uuid, date) to service_role;

-- ---------- demo seed ----------
insert into public.loyalty_configs (tenant_id, is_enabled, earn_points_per_100, point_value_minor, min_redeem_points)
values
  ('11111111-1111-1111-1111-111111111111', true, 1, 100, 100),
  ('22222222-2222-2222-2222-222222222222', true, 1, 100, 100)
on conflict (tenant_id) do nothing;

insert into public.customers (id, tenant_id, phone, name, tags, is_opted_in, consent_at, consent_source)
values
  ('e1000000-0000-0000-0000-000000000001', '11111111-1111-1111-1111-111111111111', '03001234567', 'Ali Raza', '{vip}', true, now(), 'qr_menu'),
  ('e1000000-0000-0000-0000-000000000002', '11111111-1111-1111-1111-111111111111', '03219876543', 'Sana Khan', '{family}', false, null, null),
  ('e1000000-0000-0000-0000-000000000003', '11111111-1111-1111-1111-111111111111', '03335556677', 'Bilal Ahmed', '{}', true, now(), 'counter')
on conflict (tenant_id, phone) do nothing;
