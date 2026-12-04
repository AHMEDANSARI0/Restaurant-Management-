-- 0030_accounting.sql
-- Phase 45: hisaab band karna (closed periods) + roz ki cash book (ledger).
--
-- Mahina ya saal band hone ke baad us arse ka hisaab nahi badalna chahiye. Is liye:
--   * period band karein (start se end tak) — us arse ki koi entry na bane, na badle
--   * band period ki tarikh wali entry DB khud rokta hai (orders, payments, refunds,
--     expenses, supplier bills aur un ki adaigi)
--   * ghalti ho to period khola ja sakta hai (wajah ke saath, audit mein)
--   * ledger: ek jagah cash in / cash out / sale — accountant ko CSV de sakte hain

-- ---------- 1. periods ----------
create table if not exists public.accounting_periods (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  period_start date not null,
  period_end date not null,
  status text not null default 'closed' check (status in ('closed', 'open')),
  note text,
  closed_by uuid,
  closed_at timestamptz not null default now(),
  reopened_by uuid,
  reopened_at timestamptz,
  reopen_reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, id),
  constraint accounting_periods_range check (period_end >= period_start)
);

create index if not exists accounting_periods_tenant_idx
  on public.accounting_periods (tenant_id, period_start desc);

drop trigger if exists accounting_periods_updated_at on public.accounting_periods;
create trigger accounting_periods_updated_at
  before update on public.accounting_periods
  for each row execute function public.set_updated_at();

-- ---------- 2. locked? ----------
create or replace function public.period_locked(p_tenant uuid, p_date date) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.accounting_periods
    where tenant_id = p_tenant
      and status = 'closed'
      and p_date between period_start and period_end
  );
$$;

-- ---------- 3. period band ----------
create or replace function public.period_lock(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_tenant uuid := (p ->> 'tenant_id')::uuid;
  v_start date := (p ->> 'period_start')::date;
  v_end date := (p ->> 'period_end')::date;
  v_note text := nullif(trim(coalesce(p ->> 'note', '')), '');
  v_by uuid := nullif(p ->> 'closed_by', '')::uuid;
  v_id uuid;
  v_existing public.accounting_periods;
begin
  if v_start is null or v_end is null then
    raise exception 'period dates are required' using errcode = '22023';
  end if;

  if v_end < v_start then
    raise exception 'period end cannot be before its start' using errcode = '22023';
  end if;

  if v_end > current_date then
    raise exception 'a period cannot end in the future' using errcode = '22023';
  end if;

  if (v_end - v_start) > 400 then
    raise exception 'a period cannot be longer than 400 days' using errcode = '22023';
  end if;

  if not exists (select 1 from public.tenants where id = v_tenant) then
    raise exception 'tenant not found' using errcode = 'P0002';
  end if;

  select * into v_existing from public.accounting_periods
  where tenant_id = v_tenant
    and status = 'closed'
    and daterange(period_start, period_end, '[]') && daterange(v_start, v_end, '[]')
  limit 1;

  if v_existing.id is not null then
    if v_existing.period_start = v_start and v_existing.period_end = v_end then
      return jsonb_build_object('period_id', v_existing.id, 'idempotent', true);
    end if;

    raise exception 'these dates overlap the closed period % to %',
      v_existing.period_start, v_existing.period_end using errcode = '23514';
  end if;

  insert into public.accounting_periods (tenant_id, period_start, period_end, note, closed_by)
  values (v_tenant, v_start, v_end, v_note, v_by)
  on conflict (tenant_id, id) do nothing
  returning id into v_id;

  if v_id is null then
    select id into v_id from public.accounting_periods
    where tenant_id = v_tenant and period_start = v_start and period_end = v_end;
  end if;

  return jsonb_build_object('period_id', v_id, 'idempotent', false);
end
$$;

-- ---------- 4. period kholna (ghalti ka ilaaj) ----------
create or replace function public.period_unlock(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_tenant uuid := (p ->> 'tenant_id')::uuid;
  v_id uuid := (p ->> 'period_id')::uuid;
  v_reason text := nullif(trim(coalesce(p ->> 'reason', '')), '');
  v_row public.accounting_periods;
begin
  if v_reason is null or length(v_reason) < 3 then
    raise exception 'a reason is required' using errcode = '22023';
  end if;

  select * into v_row from public.accounting_periods
  where tenant_id = v_tenant and id = v_id
  for update;

  if not found then
    raise exception 'period not found' using errcode = 'P0002';
  end if;

  if v_row.status = 'open' then
    raise exception 'this period is already open' using errcode = '22023';
  end if;

  update public.accounting_periods
  set status = 'open',
      reopened_at = now(),
      reopened_by = nullif(p ->> 'reopened_by', '')::uuid,
      reopen_reason = v_reason
  where id = v_id;

  return jsonb_build_object('period_id', v_id, 'status', 'open');
end
$$;

-- ---------- 5. band period ki entry rokna ----------
create or replace function public.guard_locked_period() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_row jsonb := to_jsonb(NEW);
  v_tenant uuid := (v_row ->> 'tenant_id')::uuid;
  v_column text := tg_argv[0];
  v_mode text := coalesce(nullif(tg_argv[1], ''), 'date');
  v_date date;
begin
  if v_mode = 'timestamp' then
    v_date := ((v_row ->> v_column)::timestamptz)::date;
  else
    v_date := (v_row ->> v_column)::date;
  end if;

  if v_date is not null and public.period_locked(v_tenant, v_date) then
    raise exception 'the accounting period for % is closed', v_date using errcode = '23514';
  end if;

  return NEW;
end
$$;

drop trigger if exists expenses_period_guard on public.expenses;
create trigger expenses_period_guard
  before insert or update on public.expenses
  for each row execute function public.guard_locked_period('spent_on');

drop trigger if exists orders_period_guard on public.orders;
create trigger orders_period_guard
  before insert or update on public.orders
  for each row execute function public.guard_locked_period('business_date');

drop trigger if exists order_payments_period_guard on public.order_payments;
create trigger order_payments_period_guard
  before insert or update on public.order_payments
  for each row execute function public.guard_locked_period('created_at', 'timestamp');

drop trigger if exists refunds_period_guard on public.refunds;
create trigger refunds_period_guard
  before insert or update on public.refunds
  for each row execute function public.guard_locked_period('created_at', 'timestamp');

drop trigger if exists supplier_bills_period_guard on public.supplier_bills;
create trigger supplier_bills_period_guard
  before insert or update on public.supplier_bills
  for each row execute function public.guard_locked_period('bill_date');

drop trigger if exists supplier_bill_payments_period_guard on public.supplier_bill_payments;
create trigger supplier_bill_payments_period_guard
  before insert or update on public.supplier_bill_payments
  for each row execute function public.guard_locked_period('paid_on');

-- ---------- 6. cash book (ledger) ----------
create or replace function public.ledger_rows(p_tenant uuid, p_branch uuid, p_from date, p_to date)
returns table (
  entry_date date,
  kind text,
  reference text,
  party text,
  in_minor bigint,
  out_minor bigint,
  is_cash boolean
)
language sql stable security definer set search_path = public as $$
  select entry_date, kind, reference, party, in_minor, out_minor, is_cash
  from (
    select
      o.business_date as entry_date,
      'sale'::text as kind,
      ('#' || o.order_number)::text as reference,
      coalesce(o.customer_name, '')::text as party,
      o.total_minor::bigint as in_minor,
      0::bigint as out_minor,
      false as is_cash
    from public.orders o
    where o.tenant_id = p_tenant and o.branch_id = p_branch
      and o.status <> 'voided'
      and o.business_date between p_from and p_to

    union all

    select
      (p.created_at)::date,
      'payment'::text,
      p.method_code::text,
      coalesce(o.order_number::text, ''),
      p.amount_minor::bigint,
      0::bigint,
      true
    from public.order_payments p
    left join public.orders o on o.id = p.order_id
    where p.tenant_id = p_tenant
      and p.status = 'captured'
      and coalesce(o.branch_id, p_tenant) is not null
      and (o.branch_id = p_branch or o.branch_id is null)
      and (p.created_at)::date between p_from and p_to

    union all

    select
      (r.created_at)::date,
      'refund'::text,
      r.method_code::text,
      coalesce('#' || o.order_number, r.reason),
      r.amount_minor::bigint,
      0::bigint,
      true
    from public.refunds r
    left join public.orders o on o.id = r.order_id
    where r.tenant_id = p_tenant
      and r.branch_id = p_branch
      and r.status = 'completed'
      and (r.created_at)::date between p_from and p_to

    union all

    select
      e.spent_on,
      'expense'::text,
      e.category::text,
      coalesce(e.vendor, e.note, ''),
      0::bigint,
      e.amount_minor::bigint,
      true
    from public.expenses e
    where e.tenant_id = p_tenant
      and e.branch_id = p_branch
      and e.status = 'posted'
      and e.spent_on between p_from and p_to

    union all

    select
      sp.paid_on,
      'supplier_payment'::text,
      sp.method_code::text,
      coalesce(s.name, ''),
      0::bigint,
      sp.amount_minor::bigint,
      true
    from public.supplier_bill_payments sp
    join public.supplier_bills b on b.id = sp.bill_id and b.tenant_id = sp.tenant_id
    left join public.suppliers s on s.tenant_id = b.tenant_id and s.id = b.supplier_id
    where sp.tenant_id = p_tenant
      and b.branch_id = p_branch
      and sp.paid_on between p_from and p_to
  ) rows
  order by entry_date, kind;
$$;

-- ---------- 7. RLS ----------
alter table public.accounting_periods enable row level security;

drop policy if exists accounting_periods_all on public.accounting_periods;
create policy accounting_periods_all on public.accounting_periods for all
  using (tenant_id = public.auth_tenant_id())
  with check (tenant_id = public.auth_tenant_id());

drop rule if exists accounting_periods_no_delete on public.accounting_periods;
create rule accounting_periods_no_delete as
  on delete to public.accounting_periods do instead nothing;

revoke all on function public.period_lock(jsonb) from public;
revoke all on function public.period_unlock(jsonb) from public;

grant execute on function public.period_lock(jsonb) to authenticated, service_role;
grant execute on function public.period_unlock(jsonb) to authenticated, service_role;
grant execute on function public.period_locked(uuid, date) to authenticated, service_role;
grant execute on function public.ledger_rows(uuid, uuid, date, date) to authenticated, service_role;
