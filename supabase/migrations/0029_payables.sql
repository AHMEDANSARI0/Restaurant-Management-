-- 0029_payables.sql
-- Phase 44: supplier ka udhaar — bill, adaigi aur umar (aging).
--
-- Supplier maal udhaar par deta hai. Aaj tak app sirf *aane wala* paisa janta tha;
-- ab *jaane wala* bhi: kis supplier ko kitna dena hai, kis bill ki tareekh guzar
-- gayi (overdue), aur kitna 30/60/90 din se upar latka hua hai.
--
-- Asool:
--   * bill ka total aur adaigi integer minor units mein — client kabhi paisa tay nahi karta
--   * bill ke saath supplier, branch, bill number, bill date aur due date lazmi
--   * adaigi bill ke "baqi" se zyada nahi ho sakti (DB khud rokta hai)
--   * bill void hota hai, delete nahi — aur void sirf tab jab koi adaigi na hui ho
--   * har adaigi idempotent (client_payment_id) — network dohrane se double payment nahi

-- ---------- 1. tables ----------
create table if not exists public.supplier_bills (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  branch_id uuid not null,
  supplier_id uuid not null,
  bill_number text not null check (length(trim(bill_number)) between 1 and 60),
  bill_date date not null,
  due_date date not null,
  amount_minor bigint not null check (amount_minor > 0),
  notes text,
  status text not null default 'open' check (status in ('open', 'paid', 'void')),
  void_reason text,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, id),
  unique (tenant_id, supplier_id, bill_number),
  constraint supplier_bills_dates_check check (due_date >= bill_date),
  constraint supplier_bills_supplier_fk foreign key (tenant_id, supplier_id)
    references public.suppliers (tenant_id, id) on delete restrict
);

create index if not exists supplier_bills_open_idx
  on public.supplier_bills (tenant_id, branch_id, due_date)
  where status <> 'void';

create index if not exists supplier_bills_supplier_idx
  on public.supplier_bills (tenant_id, supplier_id, bill_date desc);

drop trigger if exists supplier_bills_updated_at on public.supplier_bills;
create trigger supplier_bills_updated_at
  before update on public.supplier_bills
  for each row execute function public.set_updated_at();

create table if not exists public.supplier_bill_payments (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  bill_id uuid not null,
  client_payment_id uuid not null,
  amount_minor bigint not null check (amount_minor > 0),
  method_code text not null check (method_code in ('cash', 'bank', 'card', 'wallet', 'other')),
  reference text,
  paid_on date not null default current_date,
  created_by uuid,
  created_at timestamptz not null default now(),
  unique (tenant_id, id),
  unique (tenant_id, client_payment_id),
  constraint supplier_bill_payments_bill_fk foreign key (tenant_id, bill_id)
    references public.supplier_bills (tenant_id, id) on delete restrict
);

create index if not exists supplier_bill_payments_bill_idx
  on public.supplier_bill_payments (tenant_id, bill_id);

-- ---------- 2. helpers ----------
create or replace function public.payable_paid_minor(p_bill uuid) returns bigint
language sql stable security definer set search_path = public as $$
  select coalesce(sum(amount_minor), 0)::bigint
  from public.supplier_bill_payments
  where bill_id = p_bill;
$$;

create or replace function public.payable_due_minor(p_bill uuid) returns bigint
language sql stable security definer set search_path = public as $$
  select greatest(o.amount_minor - public.payable_paid_minor(o.id), 0)::bigint
  from public.supplier_bills o
  where o.id = p_bill and o.status <> 'void';
$$;

-- ---------- 3. bill save ----------
create or replace function public.payable_save_bill(p jsonb)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_tenant uuid := (p ->> 'tenant_id')::uuid;
  v_branch uuid := (p ->> 'branch_id')::uuid;
  v_supplier uuid := (p ->> 'supplier_id')::uuid;
  v_number text := trim(coalesce(p ->> 'bill_number', ''));
  v_bill_date date := (p ->> 'bill_date')::date;
  v_due_date date := coalesce(nullif(p ->> 'due_date', '')::date, (p ->> 'bill_date')::date);
  v_amount bigint := (p ->> 'amount_minor')::bigint;
  v_notes text := nullif(trim(coalesce(p ->> 'notes', '')), '');
  v_by uuid := nullif(p ->> 'created_by', '')::uuid;
  v_id uuid;
begin
  if not exists (
    select 1 from public.suppliers
    where tenant_id = v_tenant and id = v_supplier and is_active
  ) then
    raise exception 'supplier not found' using errcode = 'P0002';
  end if;

  if not exists (
    select 1 from public.branches where tenant_id = v_tenant and id = v_branch
  ) then
    raise exception 'branch not found' using errcode = 'P0002';
  end if;

  if v_number = '' then
    raise exception 'bill number is required' using errcode = '22023';
  end if;

  if v_amount is null or v_amount <= 0 then
    raise exception 'bill amount must be positive' using errcode = '22023';
  end if;

  if v_due_date < v_bill_date then
    raise exception 'due date cannot be before the bill date' using errcode = '22023';
  end if;

  if v_bill_date > current_date + 1 then
    raise exception 'bill date cannot be in the future' using errcode = '22023';
  end if;

  insert into public.supplier_bills (
    tenant_id, branch_id, supplier_id, bill_number, bill_date, due_date, amount_minor, notes, created_by
  ) values (
    v_tenant, v_branch, v_supplier, v_number, v_bill_date, v_due_date, v_amount, v_notes, v_by
  )
  on conflict (tenant_id, supplier_id, bill_number) do nothing
  returning id into v_id;

  if v_id is null then
    select id into v_id from public.supplier_bills
    where tenant_id = v_tenant and supplier_id = v_supplier and bill_number = v_number;

    return jsonb_build_object('bill_id', v_id, 'idempotent', true);
  end if;

  return jsonb_build_object('bill_id', v_id, 'idempotent', false);
end
$$;

-- ---------- 4. adaigi ----------
create or replace function public.payable_pay_bill(p jsonb)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_tenant uuid := (p ->> 'tenant_id')::uuid;
  v_bill uuid := (p ->> 'bill_id')::uuid;
  v_client uuid := coalesce(nullif(p ->> 'client_payment_id', '')::uuid, gen_random_uuid());
  v_amount bigint := (p ->> 'amount_minor')::bigint;
  v_method text := coalesce(nullif(p ->> 'method_code', ''), 'cash');
  v_paid_on date := coalesce(nullif(p ->> 'paid_on', '')::date, current_date);
  v_reference text := nullif(trim(coalesce(p ->> 'reference', '')), '');
  v_by uuid := nullif(p ->> 'created_by', '')::uuid;
  v_bill_row public.supplier_bills;
  v_paid bigint;
  v_due bigint;
  v_payment uuid;
  v_existing public.supplier_bill_payments;
begin
  select * into v_existing from public.supplier_bill_payments
  where tenant_id = v_tenant and client_payment_id = v_client;

  if found then
    v_paid := public.payable_paid_minor(v_existing.bill_id);
    return jsonb_build_object(
      'payment_id', v_existing.id,
      'bill_id', v_existing.bill_id,
      'paid_minor', v_paid,
      'due_minor', public.payable_due_minor(v_existing.bill_id),
      'idempotent', true
    );
  end if;

  select * into v_bill_row from public.supplier_bills
  where tenant_id = v_tenant and id = v_bill
  for update;

  if not found then
    raise exception 'bill not found' using errcode = 'P0002';
  end if;

  if v_bill_row.status = 'void' then
    raise exception 'cannot pay a voided bill' using errcode = '22023';
  end if;

  if v_amount is null or v_amount <= 0 then
    raise exception 'payment amount must be positive' using errcode = '22023';
  end if;

  if v_method not in ('cash', 'bank', 'card', 'wallet', 'other') then
    raise exception 'unknown payment method: %', v_method using errcode = '22023';
  end if;

  if v_paid_on > current_date then
    raise exception 'payment date cannot be in the future' using errcode = '22023';
  end if;

  v_paid := public.payable_paid_minor(v_bill);
  v_due := greatest(v_bill_row.amount_minor - v_paid, 0);

  if v_due <= 0 then
    raise exception 'this bill is already fully paid' using errcode = '22023';
  end if;

  if v_amount > v_due then
    raise exception 'payment of % exceeds the due amount %', v_amount, v_due using errcode = '22023';
  end if;

  insert into public.supplier_bill_payments (
    tenant_id, bill_id, client_payment_id, amount_minor, method_code, reference, paid_on, created_by
  ) values (
    v_tenant, v_bill, v_client, v_amount, v_method, v_reference, v_paid_on, v_by
  )
  returning id into v_payment;

  v_paid := v_paid + v_amount;

  if v_paid >= v_bill_row.amount_minor then
    update public.supplier_bills set status = 'paid' where id = v_bill;
  end if;

  return jsonb_build_object(
    'payment_id', v_payment,
    'bill_id', v_bill,
    'paid_minor', v_paid,
    'due_minor', greatest(v_bill_row.amount_minor - v_paid, 0),
    'idempotent', false
  );
end
$$;

-- ---------- 5. void ----------
create or replace function public.payable_void_bill(p jsonb)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_tenant uuid := (p ->> 'tenant_id')::uuid;
  v_bill uuid := (p ->> 'bill_id')::uuid;
  v_reason text := nullif(trim(coalesce(p ->> 'reason', '')), '');
  v_row public.supplier_bills;
begin
  if v_reason is null or length(v_reason) < 3 then
    raise exception 'a reason is required' using errcode = '22023';
  end if;

  select * into v_row from public.supplier_bills
  where tenant_id = v_tenant and id = v_bill
  for update;

  if not found then
    raise exception 'bill not found' using errcode = 'P0002';
  end if;

  if v_row.status = 'void' then
    raise exception 'this bill is already void' using errcode = '22023';
  end if;

  if exists (select 1 from public.supplier_bill_payments where bill_id = v_bill and amount_minor > 0) then
    raise exception 'a bill with payments cannot be voided' using errcode = '23514';
  end if;

  update public.supplier_bills
  set status = 'void', void_reason = v_reason
  where id = v_bill;

  return jsonb_build_object('bill_id', v_bill, 'status', 'void');
end
$$;

-- ---------- 6. aging (umar ke hisaab se) ----------
create or replace function public.supplier_aging(p_tenant uuid, p_branch uuid)
returns jsonb
language sql stable security definer set search_path = public as $$
  with open_bills as (
    select
      b.supplier_id,
      s.name as supplier_name,
      b.amount_minor,
      greatest(b.amount_minor - public.payable_paid_minor(b.id), 0) as due_minor,
      (current_date - b.due_date) as days_late
    from public.supplier_bills b
    join public.suppliers s on s.tenant_id = b.tenant_id and s.id = b.supplier_id
    where b.tenant_id = p_tenant
      and b.branch_id = p_branch
      and b.status <> 'void'
      and b.amount_minor > public.payable_paid_minor(b.id)
  )
  select coalesce(jsonb_agg(row_to_json(t) order by t.due_minor desc), '[]'::jsonb)
  from (
    select
      supplier_id,
      supplier_name,
      count(*)::int as bills,
      sum(amount_minor)::bigint as total_minor,
      sum(due_minor)::bigint as due_minor,
      sum(due_minor) filter (where days_late <= 0)::bigint as current_minor,
      sum(due_minor) filter (where days_late between 1 and 30)::bigint as d1_30_minor,
      sum(due_minor) filter (where days_late between 31 and 60)::bigint as d31_60_minor,
      sum(due_minor) filter (where days_late between 61 and 90)::bigint as d61_90_minor,
      sum(due_minor) filter (where days_late > 90)::bigint as d90_plus_minor,
      sum(due_minor) filter (where days_late > 0)::bigint as overdue_minor,
      max(days_late)::int as worst_days_late
    from open_bills
    group by supplier_id, supplier_name
  ) t;
$$;

-- ---------- 7. RLS ----------
alter table public.supplier_bills enable row level security;
alter table public.supplier_bill_payments enable row level security;

drop policy if exists supplier_bills_all on public.supplier_bills;
create policy supplier_bills_all on public.supplier_bills for all
  using (tenant_id = public.auth_tenant_id())
  with check (tenant_id = public.auth_tenant_id());

drop policy if exists supplier_bill_payments_all on public.supplier_bill_payments;
create policy supplier_bill_payments_all on public.supplier_bill_payments for all
  using (tenant_id = public.auth_tenant_id())
  with check (tenant_id = public.auth_tenant_id());

drop rule if exists supplier_bills_no_delete on public.supplier_bills;
create rule supplier_bills_no_delete as
  on delete to public.supplier_bills do instead nothing;

drop rule if exists supplier_bill_payments_no_delete on public.supplier_bill_payments;
create rule supplier_bill_payments_no_delete as
  on delete to public.supplier_bill_payments do instead nothing;

revoke all on function public.payable_save_bill(jsonb) from public;
revoke all on function public.payable_pay_bill(jsonb) from public;
revoke all on function public.payable_void_bill(jsonb) from public;

grant execute on function public.payable_save_bill(jsonb) to authenticated, service_role;
grant execute on function public.payable_pay_bill(jsonb) to authenticated, service_role;
grant execute on function public.payable_void_bill(jsonb) to authenticated, service_role;
grant execute on function public.supplier_aging(uuid, uuid) to authenticated, service_role;
grant execute on function public.payable_paid_minor(uuid) to authenticated, service_role;
grant execute on function public.payable_due_minor(uuid) to authenticated, service_role;
