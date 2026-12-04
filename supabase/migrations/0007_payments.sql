-- Phase 3: payments (cash / card / COD / wallet transfer), cash drawer shifts and day close.
-- Money is bigint minor units. Payments are append-only except the void flag.

-- ---------- payment methods (tenant configurable) ----------
create table public.payment_methods (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  code text not null check (code in ('cash', 'card', 'cod', 'wallet_transfer')),
  name text not null,
  requires_proof boolean not null default false,
  is_active boolean not null default true,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, id),
  unique (tenant_id, code)
);

create trigger payment_methods_updated_at before update on public.payment_methods
  for each row execute function public.set_updated_at();

-- ---------- cash drawer shifts ----------
create table public.cash_shifts (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  branch_id uuid not null,
  device_id uuid,
  status text not null default 'open' check (status in ('open', 'closed')),
  opened_by uuid references public.profiles (id) on delete set null,
  opened_at timestamptz not null default now(),
  opening_float_minor bigint not null default 0 check (opening_float_minor >= 0),
  closed_by uuid references public.profiles (id) on delete set null,
  closed_at timestamptz,
  counted_minor bigint check (counted_minor is null or counted_minor >= 0),
  expected_minor bigint,
  variance_minor bigint,
  notes text,
  unique (tenant_id, id),
  foreign key (tenant_id, branch_id)
    references public.branches (tenant_id, id) on delete restrict
);

create unique index cash_shifts_single_open
  on public.cash_shifts (tenant_id, branch_id, coalesce(device_id, '00000000-0000-0000-0000-000000000000'))
  where status = 'open';

create index cash_shifts_tenant_idx on public.cash_shifts (tenant_id, branch_id, opened_at desc);

-- ---------- payments ----------
create table public.order_payments (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  order_id uuid not null,
  shift_id uuid,
  client_payment_id uuid not null default gen_random_uuid(),
  method_code text not null check (method_code in ('cash', 'card', 'cod', 'wallet_transfer')),
  amount_minor bigint not null check (amount_minor > 0),
  tendered_minor bigint check (tendered_minor is null or tendered_minor >= 0),
  change_minor bigint not null default 0 check (change_minor >= 0),
  reference text,
  proof_path text,
  status text not null default 'captured' check (status in ('captured', 'voided')),
  received_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  voided_at timestamptz,
  voided_by uuid references public.profiles (id) on delete set null,
  void_reason text,
  unique (tenant_id, id),
  unique (tenant_id, client_payment_id),
  check (change_minor <= coalesce(tendered_minor, amount_minor) - amount_minor),
  foreign key (tenant_id, order_id)
    references public.orders (tenant_id, id) on delete cascade,
  foreign key (tenant_id, shift_id)
    references public.cash_shifts (tenant_id, id) on delete set null
);

create index order_payments_order_idx on public.order_payments (tenant_id, order_id);
create index order_payments_shift_idx on public.order_payments (tenant_id, shift_id) where status = 'captured';
create index order_payments_created_idx on public.order_payments (tenant_id, created_at desc);

-- ---------- day closes (immutable snapshot) ----------
create table public.day_closes (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  branch_id uuid not null,
  business_date date not null,
  report jsonb not null,
  gross_sales_minor bigint not null default 0,
  net_sales_minor bigint not null default 0,
  tax_minor bigint not null default 0,
  cash_expected_minor bigint not null default 0,
  cash_counted_minor bigint not null default 0,
  variance_minor bigint not null default 0,
  closed_by uuid references public.profiles (id) on delete set null,
  closed_at timestamptz not null default now(),
  notes text,
  unique (tenant_id, id),
  unique (tenant_id, branch_id, business_date),
  foreign key (tenant_id, branch_id)
    references public.branches (tenant_id, id) on delete restrict
);

-- ---------- RLS ----------
alter table public.payment_methods enable row level security;
alter table public.cash_shifts enable row level security;
alter table public.order_payments enable row level security;
alter table public.day_closes enable row level security;

create policy payment_methods_all on public.payment_methods for all
  using (tenant_id = public.auth_tenant_id())
  with check (tenant_id = public.auth_tenant_id());

create policy cash_shifts_all on public.cash_shifts for all
  using (tenant_id = public.auth_tenant_id())
  with check (tenant_id = public.auth_tenant_id());

create policy order_payments_select on public.order_payments for select
  using (tenant_id = public.auth_tenant_id());

create policy order_payments_insert on public.order_payments for insert
  with check (tenant_id = public.auth_tenant_id());

create policy order_payments_update on public.order_payments for update
  using (tenant_id = public.auth_tenant_id())
  with check (tenant_id = public.auth_tenant_id());

create policy day_closes_select on public.day_closes for select
  using (tenant_id = public.auth_tenant_id());

create policy day_closes_insert on public.day_closes for insert
  with check (tenant_id = public.auth_tenant_id());

create or replace rule day_closes_no_delete as
  on delete to public.day_closes do instead nothing;

-- ---------- helpers ----------
create or replace function public.order_paid_minor(p_order uuid) returns bigint
language sql stable security definer set search_path = public as $$
  select coalesce(sum(amount_minor), 0)::bigint
  from public.order_payments
  where order_id = p_order and status = 'captured';
$$;

create or replace view public.order_payment_status as
select
  o.id as order_id,
  o.tenant_id,
  o.total_minor,
  coalesce(sum(p.amount_minor) filter (where p.status = 'captured'), 0)::bigint as paid_minor,
  greatest(o.total_minor - coalesce(sum(p.amount_minor) filter (where p.status = 'captured'), 0), 0)::bigint as due_minor
from public.orders o
left join public.order_payments p on p.order_id = o.id and p.tenant_id = o.tenant_id
group by o.id, o.tenant_id, o.total_minor;

-- ---------- record a payment ----------
create or replace function public.record_payment(p_payload jsonb)
returns table (payment_id uuid, paid_minor bigint, due_minor bigint, change_minor bigint, idempotent boolean)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_tenant uuid := (p_payload ->> 'tenant_id')::uuid;
  v_order uuid := (p_payload ->> 'order_id')::uuid;
  v_client uuid := (p_payload ->> 'client_payment_id')::uuid;
  v_method text := p_payload ->> 'method_code';
  v_amount bigint := (p_payload ->> 'amount_minor')::bigint;
  v_tendered bigint := nullif(p_payload ->> 'tendered_minor', '')::bigint;
  v_shift uuid := nullif(p_payload ->> 'shift_id', '')::uuid;
  v_order_row public.orders;
  v_existing public.order_payments;
  v_paid bigint;
  v_due bigint;
  v_change bigint := 0;
  v_payment uuid;
begin
  select * into v_existing from public.order_payments
  where tenant_id = v_tenant and client_payment_id = v_client;

  if found then
    select coalesce(sum(amount_minor), 0) into v_paid
    from public.order_payments where order_id = v_existing.order_id and status = 'captured';

    return query select v_existing.id, v_paid,
      greatest(v_order_row.total_minor - v_paid, 0), v_existing.change_minor, true;
    return;
  end if;

  select * into v_order_row from public.orders
  where id = v_order and tenant_id = v_tenant
  for update;

  if not found then
    raise exception 'order % not found for this tenant', v_order using errcode = 'P0002';
  end if;

  if v_order_row.status = 'voided' then
    raise exception 'cannot take payment on a voided order' using errcode = '22023';
  end if;

  if v_amount is null or v_amount <= 0 then
    raise exception 'payment amount must be positive' using errcode = '22023';
  end if;

  select coalesce(sum(amount_minor), 0) into v_paid
  from public.order_payments where order_id = v_order and status = 'captured';

  v_due := v_order_row.total_minor - v_paid;

  if v_due <= 0 then
    raise exception 'order % is already fully paid', v_order using errcode = '22023';
  end if;

  if v_amount > v_due then
    raise exception 'payment of % exceeds the due amount %', v_amount, v_due using errcode = '22023';
  end if;

  if v_method = 'cash' then
    if v_tendered is null then
      v_tendered := v_amount;
    end if;
    if v_tendered < v_amount then
      raise exception 'tendered amount is below the payment amount' using errcode = '22023';
    end if;
    v_change := v_tendered - v_amount;
  else
    if v_tendered is not null and v_tendered <> v_amount then
      raise exception 'change is only allowed on cash payments' using errcode = '22023';
    end if;
    v_tendered := null;
  end if;

  if v_shift is not null then
    if not exists (
      select 1 from public.cash_shifts s
      where s.id = v_shift and s.tenant_id = v_tenant
        and s.branch_id = v_order_row.branch_id and s.status = 'open'
    ) then
      raise exception 'shift % is not an open shift for this branch', v_shift using errcode = '22023';
    end if;
  elsif v_method = 'cash' then
    select s.id into v_shift from public.cash_shifts s
    where s.tenant_id = v_tenant and s.branch_id = v_order_row.branch_id
      and s.status = 'open'
    order by s.opened_at desc
    limit 1;
  end if;

  insert into public.order_payments (
    tenant_id, order_id, shift_id, client_payment_id, method_code,
    amount_minor, tendered_minor, change_minor, reference, proof_path, received_by
  ) values (
    v_tenant, v_order, v_shift, v_client, v_method,
    v_amount, v_tendered, v_change,
    nullif(p_payload ->> 'reference', ''),
    nullif(p_payload ->> 'proof_path', ''),
    nullif(p_payload ->> 'received_by', '')::uuid
  )
  returning id into v_payment;

  v_paid := v_paid + v_amount;

  return query select v_payment, v_paid, greatest(v_order_row.total_minor - v_paid, 0), v_change, false;
end;
$$;

-- ---------- void a payment ----------
create or replace function public.void_payment(
  p_payment uuid,
  p_by uuid default null,
  p_reason text default null
) returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_payment public.order_payments;
begin
  select * into v_payment from public.order_payments where id = p_payment for update;
  if not found then
    raise exception 'payment % not found', p_payment using errcode = 'P0002';
  end if;
  if v_payment.status = 'voided' then
    raise exception 'payment % is already voided', p_payment using errcode = '22023';
  end if;

  update public.order_payments
    set status = 'voided', voided_at = now(), voided_by = p_by, void_reason = p_reason
    where id = p_payment;
end;
$$;

-- ---------- cash shifts ----------
create or replace function public.open_cash_shift(
  p_tenant uuid,
  p_branch uuid,
  p_device uuid,
  p_float_minor bigint,
  p_by uuid
) returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
begin
  if p_float_minor < 0 then
    raise exception 'opening float cannot be negative' using errcode = '22023';
  end if;

  if exists (
    select 1 from public.cash_shifts
    where tenant_id = p_tenant and branch_id = p_branch
      and coalesce(device_id, '00000000-0000-0000-0000-000000000000')
        = coalesce(p_device, '00000000-0000-0000-0000-000000000000')
      and status = 'open'
  ) then
    raise exception 'a shift is already open for this register' using errcode = '22023';
  end if;

  insert into public.cash_shifts (tenant_id, branch_id, device_id, opening_float_minor, opened_by)
  values (p_tenant, p_branch, p_device, p_float_minor, p_by)
  returning id into v_id;

  return v_id;
end;
$$;

create or replace function public.shift_expected_cash(p_shift uuid) returns bigint
language sql stable security definer set search_path = public as $$
  select coalesce(s.opening_float_minor, 0)
       + coalesce((
           select sum(p.amount_minor)
           from public.order_payments p
           where p.shift_id = s.id and p.status = 'captured' and p.method_code = 'cash'
         ), 0)
  from public.cash_shifts s
  where s.id = p_shift;
$$;

create or replace function public.close_cash_shift(
  p_shift uuid,
  p_counted_minor bigint,
  p_by uuid default null,
  p_notes text default null
) returns table (shift_id uuid, expected_minor bigint, counted_minor bigint, variance_minor bigint)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_shift public.cash_shifts;
  v_expected bigint;
begin
  select * into v_shift from public.cash_shifts where id = p_shift for update;
  if not found then
    raise exception 'shift % not found', p_shift using errcode = 'P0002';
  end if;
  if v_shift.status = 'closed' then
    raise exception 'shift % is already closed', p_shift using errcode = '22023';
  end if;
  if p_counted_minor < 0 then
    raise exception 'counted amount cannot be negative' using errcode = '22023';
  end if;

  v_expected := public.shift_expected_cash(p_shift);

  update public.cash_shifts
    set status = 'closed',
        closed_by = p_by,
        closed_at = now(),
        counted_minor = p_counted_minor,
        expected_minor = v_expected,
        variance_minor = p_counted_minor - v_expected,
        notes = p_notes
    where id = p_shift;

  return query select p_shift, v_expected, p_counted_minor, p_counted_minor - v_expected;
end;
$$;

-- ---------- day close report ----------
create or replace function public.day_close_report(
  p_tenant uuid,
  p_branch uuid,
  p_date date
) returns jsonb
language sql stable security definer set search_path = public
as $$
  with scope as (
    select * from public.orders
    where tenant_id = p_tenant and branch_id = p_branch and business_date = p_date
  ),
  live as (
    select * from scope where status <> 'voided'
  ),
  payments as (
    select p.method_code, sum(p.amount_minor)::bigint as amount_minor
    from public.order_payments p
    join scope o on o.id = p.order_id
    where p.status = 'captured'
    group by p.method_code
  ),
  tax as (
    select
      coalesce(bucket ->> 'name', 'Tax') as name,
      coalesce((bucket ->> 'rateBps')::int, 0) as rate_bps,
      sum(coalesce((bucket ->> 'taxMinor')::bigint, 0))::bigint as tax_minor
    from live, jsonb_array_elements(coalesce(live.tax_breakdown, '[]'::jsonb)) as bucket
    group by 1, 2
  )
  select jsonb_build_object(
    'business_date', p_date,
    'branch_id', p_branch,
    'order_count', (select count(*) from live),
    'void_count', (select count(*) from scope where status = 'voided'),
    'open_count', (select count(*) from live where status not in ('completed', 'voided')),
    'gross_sales_minor', coalesce((select sum(subtotal_minor) from live), 0),
    'discount_minor', coalesce((select sum(discount_minor) from live), 0),
    'service_charge_minor', coalesce((select sum(service_charge_minor) from live), 0),
    'tax_minor', coalesce((select sum(tax_minor) from live), 0),
    'tip_minor', coalesce((select sum(tip_minor) from live), 0),
    'rounding_minor', coalesce((select sum(rounding_minor) from live), 0),
    'net_sales_minor', coalesce((select sum(total_minor) from live), 0),
    'collected_minor', coalesce((select sum(amount_minor) from payments), 0),
    'unpaid_minor', greatest(
      coalesce((select sum(total_minor) from live), 0) - coalesce((select sum(amount_minor) from payments), 0),
      0
    ),
    'payments', coalesce(
      (select jsonb_agg(jsonb_build_object('method', method_code, 'amount_minor', amount_minor) order by method_code) from payments),
      '[]'::jsonb
    ),
    'tax_breakdown', coalesce(
      (select jsonb_agg(jsonb_build_object('name', name, 'rate_bps', rate_bps, 'tax_minor', tax_minor) order by rate_bps) from tax),
      '[]'::jsonb
    )
  );
$$;

create or replace function public.close_business_day(
  p_tenant uuid,
  p_branch uuid,
  p_date date,
  p_cash_counted_minor bigint,
  p_cash_expected_minor bigint,
  p_by uuid default null,
  p_notes text default null
) returns table (close_id uuid, net_sales_minor bigint, variance_minor bigint)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_report jsonb;
  v_id uuid;
  v_net bigint;
  v_variance bigint;
begin
  if exists (
    select 1 from public.day_closes
    where tenant_id = p_tenant and branch_id = p_branch and business_date = p_date
  ) then
    raise exception 'business day % is already closed', p_date using errcode = '22023';
  end if;

  v_report := public.day_close_report(p_tenant, p_branch, p_date);
  v_net := (v_report ->> 'net_sales_minor')::bigint;
  v_variance := p_cash_counted_minor - p_cash_expected_minor;

  insert into public.day_closes (
    tenant_id, branch_id, business_date, report,
    gross_sales_minor, net_sales_minor, tax_minor,
    cash_expected_minor, cash_counted_minor, variance_minor,
    closed_by, notes
  ) values (
    p_tenant, p_branch, p_date, v_report,
    (v_report ->> 'gross_sales_minor')::bigint, v_net, (v_report ->> 'tax_minor')::bigint,
    p_cash_expected_minor, p_cash_counted_minor, v_variance,
    p_by, p_notes
  )
  returning id into v_id;

  return query select v_id, v_net, v_variance;
end;
$$;

-- ---------- closed-day guard on order creation ----------
create or replace function public.guard_closed_business_day() returns trigger
language plpgsql
as $$
begin
  if exists (
    select 1 from public.day_closes d
    where d.tenant_id = new.tenant_id
      and d.branch_id = new.branch_id
      and d.business_date = new.business_date
  ) then
    raise exception 'business day % is closed for this branch', new.business_date
      using errcode = '22023';
  end if;
  return new;
end;
$$;

create trigger orders_closed_day_guard before insert on public.orders
  for each row execute function public.guard_closed_business_day();

revoke all on function public.record_payment(jsonb) from public;
revoke all on function public.void_payment(uuid, uuid, text) from public;
revoke all on function public.open_cash_shift(uuid, uuid, uuid, bigint, uuid) from public;
revoke all on function public.close_cash_shift(uuid, bigint, uuid, text) from public;
revoke all on function public.close_business_day(uuid, uuid, date, bigint, bigint, uuid, text) from public;

grant execute on function public.record_payment(jsonb) to service_role;
grant execute on function public.void_payment(uuid, uuid, text) to service_role;
grant execute on function public.open_cash_shift(uuid, uuid, uuid, bigint, uuid) to service_role;
grant execute on function public.close_cash_shift(uuid, bigint, uuid, text) to service_role;
grant execute on function public.close_business_day(uuid, uuid, date, bigint, bigint, uuid, text) to service_role;

-- ---------- seed payment methods ----------
insert into public.payment_methods (tenant_id, code, name, requires_proof, sort_order) values
  ('11111111-1111-1111-1111-111111111111', 'cash', 'Cash', false, 1),
  ('11111111-1111-1111-1111-111111111111', 'card', 'Card terminal', false, 2),
  ('11111111-1111-1111-1111-111111111111', 'cod', 'Cash on delivery', false, 3),
  ('11111111-1111-1111-1111-111111111111', 'wallet_transfer', 'Wallet / bank transfer', true, 4),
  ('22222222-2222-2222-2222-222222222222', 'cash', 'Cash', false, 1),
  ('22222222-2222-2222-2222-222222222222', 'card', 'Card terminal', false, 2)
on conflict (tenant_id, code) do nothing;

-- ---------- storage bucket for wallet/bank transfer proofs ----------
-- Supabase ke bahar (plain Postgres, e.g. test harness) storage schema nahi hota,
-- is liye guarded block. Supabase par bucket automatically ban jata hai.
do $$
begin
  if exists (select 1 from information_schema.schemata where schema_name = 'storage') then
    insert into storage.buckets (id, name, public)
    values ('proofs', 'proofs', false)
    on conflict (id) do nothing;
  end if;
end $$;
