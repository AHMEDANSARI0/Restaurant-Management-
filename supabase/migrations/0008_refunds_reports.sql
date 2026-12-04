-- 0008_refunds_reports.sql
-- Phase 4: refunds (partial returns), shift summary (Z-report) aur sales reporting.

-- ---------- refunds ----------
create table if not exists public.refunds (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  branch_id uuid not null,
  order_id uuid not null references public.orders (id) on delete restrict,
  payment_id uuid references public.order_payments (id) on delete set null,
  client_refund_id uuid not null,
  amount_minor bigint not null check (amount_minor > 0),
  method_code text not null,
  reason text not null check (length(btrim(reason)) >= 3),
  status text not null default 'completed' check (status in ('completed', 'voided')),
  approved_by uuid references public.profiles (id),
  created_at timestamptz not null default now(),
  voided_at timestamptz,
  voided_by uuid references public.profiles (id),
  void_reason text,
  constraint refunds_branch_fk foreign key (tenant_id, branch_id)
    references public.branches (tenant_id, id) on delete restrict,
  constraint refunds_amount_whole check (amount_minor % 1 = 0),
  constraint refunds_unique_client unique (tenant_id, client_refund_id)
);

create index if not exists refunds_order_idx on public.refunds (tenant_id, order_id, status);
create index if not exists refunds_created_idx on public.refunds (tenant_id, branch_id, created_at desc);

alter table public.refunds enable row level security;

create policy refunds_select on public.refunds for select
  using (tenant_id = public.auth_tenant_id());

create policy refunds_insert on public.refunds for insert
  with check (tenant_id = public.auth_tenant_id());

create policy refunds_update on public.refunds for update
  using (tenant_id = public.auth_tenant_id())
  with check (tenant_id = public.auth_tenant_id());

drop rule if exists refunds_no_delete on public.refunds;
create rule refunds_no_delete as
  on delete to public.refunds do instead nothing;

-- ---------- helpers ----------
create or replace function public.order_paid_minor(p_order uuid) returns bigint
language sql stable security definer set search_path = public as $$
  select coalesce(sum(amount_minor), 0)::bigint
  from public.order_payments
  where order_id = p_order and status = 'captured';
$$;

create or replace function public.order_refunded_minor(p_order uuid) returns bigint
language sql stable security definer set search_path = public as $$
  select coalesce(sum(amount_minor), 0)::bigint
  from public.refunds
  where order_id = p_order and status = 'completed';
$$;

create or replace function public.refundable_amount(p_order uuid) returns bigint
language sql stable security definer set search_path = public as $$
  select greatest(public.order_paid_minor(p_order) - public.order_refunded_minor(p_order), 0)::bigint;
$$;

-- ---------- record refund ----------
create or replace function public.record_refund(p_payload jsonb)
returns table (refund_id uuid, refunded_minor bigint, refundable_minor bigint, idempotent boolean)
language plpgsql security definer set search_path = public
as $$
declare
  v_tenant uuid := (p_payload ->> 'tenant_id')::uuid;
  v_order uuid := (p_payload ->> 'order_id')::uuid;
  v_client uuid := (p_payload ->> 'client_refund_id')::uuid;
  v_amount bigint := (p_payload ->> 'amount_minor')::bigint;
  v_method text := p_payload ->> 'method_code';
  v_reason text := btrim(coalesce(p_payload ->> 'reason', ''));
  v_approved uuid := nullif(p_payload ->> 'approved_by', '')::uuid;
  v_payment uuid := nullif(p_payload ->> 'payment_id', '')::uuid;
  v_order_row public.orders;
  v_branch uuid;
  v_refundable bigint;
  v_existing public.refunds;
begin
  if v_client is null then
    raise exception 'client_refund_id is required' using errcode = '22023';
  end if;

  select * into v_order_row from public.orders where id = v_order and tenant_id = v_tenant;
  if not found then
    raise exception 'order not found in this tenant' using errcode = 'P0002';
  end if;

  select * into v_existing from public.refunds
  where tenant_id = v_tenant and client_refund_id = v_client;

  if found then
    return query select v_existing.id, v_existing.amount_minor,
      public.refundable_amount(v_order), true;
    return;
  end if;

  if v_order_row.status = 'voided' then
    raise exception 'cannot refund a voided order' using errcode = '23514';
  end if;

  if v_amount is null or v_amount <= 0 then
    raise exception 'refund amount must be greater than zero' using errcode = '23514';
  end if;

  if length(v_reason) < 3 then
    raise exception 'refund reason is required' using errcode = '23514';
  end if;

  if not exists (
    select 1 from public.payment_methods
    where tenant_id = v_tenant and code = v_method and is_active
  ) then
    raise exception 'unknown payment method %', v_method using errcode = '23503';
  end if;

  v_refundable := public.refundable_amount(v_order);
  if v_amount > v_refundable then
    raise exception 'refund of % exceeds refundable %', v_amount, v_refundable using errcode = '23514';
  end if;

  if v_payment is not null and not exists (
    select 1 from public.order_payments
    where id = v_payment and order_id = v_order and tenant_id = v_tenant and status = 'captured'
  ) then
    raise exception 'payment does not belong to this order' using errcode = '23503';
  end if;

  v_branch := v_order_row.branch_id;

  insert into public.refunds (
    tenant_id, branch_id, order_id, payment_id, client_refund_id,
    amount_minor, method_code, reason, approved_by
  ) values (
    v_tenant, v_branch, v_order, v_payment, v_client,
    v_amount, v_method, v_reason, v_approved
  )
  returning * into v_existing;

  return query select v_existing.id, v_existing.amount_minor,
    public.refundable_amount(v_order), false;
end;
$$;

create or replace function public.void_refund(
  p_tenant uuid,
  p_refund uuid,
  p_by uuid default null,
  p_reason text default null
) returns table (refund_id uuid, refundable_minor bigint)
language plpgsql security definer set search_path = public
as $$
declare
  v_row public.refunds;
begin
  select * into v_row from public.refunds
  where id = p_refund and tenant_id = p_tenant
  for update;

  if not found then
    raise exception 'refund not found' using errcode = 'P0002';
  end if;

  if v_row.status = 'voided' then
    raise exception 'refund already voided' using errcode = '23514';
  end if;

  update public.refunds
  set status = 'voided', voided_at = now(), voided_by = p_by,
      void_reason = nullif(btrim(coalesce(p_reason, '')), '')
  where id = p_refund;

  return query select p_refund, public.refundable_amount(v_row.order_id);
end;
$$;

-- ---------- shift summary (Z-report) ----------
create or replace function public.shift_summary(p_shift uuid) returns jsonb
language sql stable security definer set search_path = public
as $$
  with s as (
    select * from public.cash_shifts where id = p_shift
  ),
  pays as (
    select p.method_code, m.name as method_name,
           sum(p.amount_minor)::bigint as amount_minor, count(*)::int as count
    from public.order_payments p
    join s on s.id = p.shift_id
    left join public.payment_methods m
      on m.tenant_id = p.tenant_id and m.code = p.method_code
    where p.status = 'captured'
    group by p.method_code, m.name
  ),
  window_pays as (
    select p.method_code, m.name as method_name,
           sum(p.amount_minor)::bigint as amount_minor, count(*)::int as count
    from public.order_payments p
    join public.orders o on o.id = p.order_id
    join s on s.tenant_id = p.tenant_id and s.branch_id = o.branch_id
    left join public.payment_methods m
      on m.tenant_id = p.tenant_id and m.code = p.method_code
    where p.status = 'captured'
      and p.created_at >= s.opened_at
      and p.created_at <= coalesce(s.closed_at, now())
    group by p.method_code, m.name
  ),
  refunds as (
    select r.method_code, m.name as method_name,
           sum(r.amount_minor)::bigint as amount_minor, count(*)::int as count
    from public.refunds r
    join s on s.tenant_id = r.tenant_id and s.branch_id = r.branch_id
    left join public.payment_methods m
      on m.tenant_id = r.tenant_id and m.code = r.method_code
    where r.status = 'completed'
      and r.created_at >= s.opened_at
      and r.created_at <= coalesce(s.closed_at, now())
    group by r.method_code, m.name
  )
  select jsonb_build_object(
    'shift_id', (select id from s),
    'status', (select status from s),
    'opened_at', (select opened_at from s),
    'closed_at', (select closed_at from s),
    'opening_float_minor', coalesce((select opening_float_minor from s), 0),
    'expected_minor', coalesce((select sum(amount_minor) from window_pays where method_code = 'cash'), 0)
      + coalesce((select opening_float_minor from s), 0)
      - coalesce((select sum(amount_minor) from refunds where method_code = 'cash'), 0),
    'counted_minor', (select counted_minor from s),
    'variance_minor', (select variance_minor from s),
    'order_count', coalesce((
      select count(distinct p.order_id)
      from public.order_payments p
      join public.orders o on o.id = p.order_id
      join s on s.tenant_id = p.tenant_id and s.branch_id = o.branch_id
      where p.status = 'captured'
        and p.created_at >= s.opened_at
        and p.created_at <= coalesce(s.closed_at, now())
    ), 0),
    'cash_collected_minor', coalesce((select sum(amount_minor) from window_pays where method_code = 'cash'), 0),
    'collected_minor', coalesce((select sum(amount_minor) from window_pays), 0),
    'refund_minor', coalesce((select sum(amount_minor) from refunds), 0),
    'payments', coalesce((select jsonb_agg(jsonb_build_object(
      'method_code', method_code, 'method_name', coalesce(method_name, method_code),
      'amount_minor', amount_minor, 'count', count) order by amount_minor desc) from window_pays), '[]'::jsonb),
    'refunds', coalesce((select jsonb_agg(jsonb_build_object(
      'method_code', method_code, 'method_name', coalesce(method_name, method_code),
      'amount_minor', amount_minor, 'count', count) order by amount_minor desc) from refunds), '[]'::jsonb)
  );
$$;

-- ---------- business day report (updated: refunds + method names) ----------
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
    select p.method_code, m.name as method_name,
           sum(p.amount_minor)::bigint as amount_minor, count(*)::int as count
    from public.order_payments p
    join scope o on o.id = p.order_id
    left join public.payment_methods m
      on m.tenant_id = p.tenant_id and m.code = p.method_code
    where p.status = 'captured'
    group by p.method_code, m.name
  ),
  refund_rows as (
    select r.method_code, m.name as method_name,
           sum(r.amount_minor)::bigint as amount_minor, count(*)::int as count
    from public.refunds r
    join scope o on o.id = r.order_id
    left join public.payment_methods m
      on m.tenant_id = r.tenant_id and m.code = r.method_code
    where r.status = 'completed'
    group by r.method_code, m.name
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
    'refund_minor', coalesce((select sum(amount_minor) from refund_rows), 0),
    'net_collected_minor', coalesce((select sum(amount_minor) from payments), 0)
      - coalesce((select sum(amount_minor) from refund_rows), 0),
    'unpaid_minor', greatest(
      coalesce((select sum(total_minor) from live), 0) - coalesce((select sum(amount_minor) from payments), 0),
      0
    ),
    'payments', coalesce(
      (select jsonb_agg(jsonb_build_object(
        'method_code', method_code,
        'method_name', coalesce(method_name, method_code),
        'amount_minor', amount_minor,
        'count', count) order by method_code) from payments),
      '[]'::jsonb
    ),
    'refunds', coalesce(
      (select jsonb_agg(jsonb_build_object(
        'method_code', method_code,
        'method_name', coalesce(method_name, method_code),
        'amount_minor', amount_minor,
        'count', count) order by method_code) from refund_rows),
      '[]'::jsonb
    ),
    'tax_breakdown', coalesce(
      (select jsonb_agg(jsonb_build_object('name', name, 'rate_bps', rate_bps, 'tax_minor', tax_minor) order by rate_bps) from tax),
      '[]'::jsonb
    )
  );
$$;

-- ---------- sales report (date range) ----------
create or replace function public.sales_report(
  p_tenant uuid,
  p_branch uuid,
  p_from date,
  p_to date
) returns jsonb
language sql stable security definer set search_path = public
as $$
  with scope as (
    select * from public.orders
    where tenant_id = p_tenant and branch_id = p_branch
      and business_date between p_from and p_to
  ),
  live as (
    select * from scope where status <> 'voided'
  ),
  pays as (
    select p.method_code, m.name as method_name,
           sum(p.amount_minor)::bigint as amount_minor, count(*)::int as count
    from public.order_payments p
    join scope o on o.id = p.order_id
    left join public.payment_methods m
      on m.tenant_id = p.tenant_id and m.code = p.method_code
    where p.status = 'captured'
    group by p.method_code, m.name
  ),
  refund_rows as (
    select r.method_code,
           sum(r.amount_minor)::bigint as amount_minor, count(*)::int as count
    from public.refunds r
    join scope o on o.id = r.order_id
    where r.status = 'completed'
    group by r.method_code
  ),
  daily as (
    select
      o.business_date,
      count(*)::int as order_count,
      coalesce(sum(o.subtotal_minor), 0)::bigint as gross_minor,
      coalesce(sum(o.discount_minor), 0)::bigint as discount_minor,
      coalesce(sum(o.tax_minor), 0)::bigint as tax_minor,
      coalesce(sum(o.total_minor), 0)::bigint as net_minor
    from live o
    group by o.business_date
  ),
  daily_paid as (
    select o.business_date, coalesce(sum(p.amount_minor), 0)::bigint as collected_minor
    from public.order_payments p
    join live o on o.id = p.order_id
    where p.status = 'captured'
    group by o.business_date
  ),
  daily_refund as (
    select o.business_date, coalesce(sum(r.amount_minor), 0)::bigint as refund_minor
    from public.refunds r
    join live o on o.id = r.order_id
    where r.status = 'completed'
    group by o.business_date
  ),
  items as (
    select i.name,
           sum(i.quantity_milli)::bigint as quantity_milli,
           sum(i.total_minor)::bigint as gross_minor
    from public.order_items i
    join live o on o.id = i.order_id
    group by i.name
    order by sum(i.total_minor) desc
    limit 10
  ),
  hourly as (
    select extract(hour from o.created_at)::int as hour,
           count(*)::int as order_count,
           coalesce(sum(o.total_minor), 0)::bigint as net_minor
    from live o
    group by 1
  )
  select jsonb_build_object(
    'from', p_from,
    'to', p_to,
    'order_count', (select count(*) from live),
    'gross_minor', coalesce((select sum(subtotal_minor) from live), 0),
    'discount_minor', coalesce((select sum(discount_minor) from live), 0),
    'service_charge_minor', coalesce((select sum(service_charge_minor) from live), 0),
    'tax_minor', coalesce((select sum(tax_minor) from live), 0),
    'tip_minor', coalesce((select sum(tip_minor) from live), 0),
    'net_minor', coalesce((select sum(total_minor) from live), 0),
    'collected_minor', coalesce((select sum(amount_minor) from pays), 0),
    'refund_minor', coalesce((select sum(amount_minor) from refund_rows), 0),
    'net_collected_minor', coalesce((select sum(amount_minor) from pays), 0)
      - coalesce((select sum(amount_minor) from refund_rows), 0),
    'daily', coalesce((
      select jsonb_agg(jsonb_build_object(
        'business_date', d.business_date,
        'order_count', d.order_count,
        'gross_minor', d.gross_minor,
        'discount_minor', d.discount_minor,
        'tax_minor', d.tax_minor,
        'net_minor', d.net_minor,
        'collected_minor', coalesce(dp.collected_minor, 0),
        'refund_minor', coalesce(dr.refund_minor, 0)
      ) order by d.business_date)
      from daily d
      left join daily_paid dp on dp.business_date = d.business_date
      left join daily_refund dr on dr.business_date = d.business_date
    ), '[]'::jsonb),
    'payment_mix', coalesce((
      select jsonb_agg(jsonb_build_object(
        'method_code', method_code,
        'method_name', coalesce(method_name, method_code),
        'amount_minor', amount_minor,
        'count', count) order by amount_minor desc) from pays
    ), '[]'::jsonb),
    'top_items', coalesce((
      select jsonb_agg(jsonb_build_object(
        'name', name, 'quantity_milli', quantity_milli, 'gross_minor', gross_minor) order by gross_minor desc) from items
    ), '[]'::jsonb),
    'hourly', coalesce((
      select jsonb_agg(jsonb_build_object(
        'hour', hour, 'order_count', order_count, 'net_minor', net_minor) order by hour) from hourly
    ), '[]'::jsonb)
  );
$$;

-- ---------- permissions ----------
revoke all on function public.record_refund(jsonb) from public;
revoke all on function public.void_refund(uuid, uuid, uuid, text) from public;
revoke all on function public.shift_summary(uuid) from public;
revoke all on function public.sales_report(uuid, uuid, date, date) from public;

grant execute on function public.record_refund(jsonb) to service_role;
grant execute on function public.void_refund(uuid, uuid, uuid, text) to service_role;
grant execute on function public.shift_summary(uuid) to service_role;
grant execute on function public.sales_report(uuid, uuid, date, date) to service_role;
