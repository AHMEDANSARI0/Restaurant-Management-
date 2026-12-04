-- ============================================================
--  0032_credit_notes_recurring.sql
--  Phase 45.2 — hisaab ka baqi hissa:
--    1) Credit note  — supplier ko maal wapas / bill mein kami (payables kam)
--    2) Recurring kharche — kiraya, bijli, salary: aik dafa set, har mahine khud
--  Run order: setup.sql -> 0001 .. 0032 -> this file.
--  Asool wahi: paisa integer minor units mein, delete nahi (void), har kaam idempotent.
-- ============================================================

-- ---------- 1. supplier credit notes ----------
create table if not exists public.supplier_credit_notes (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  branch_id uuid not null,
  supplier_id uuid not null,
  bill_id uuid not null,
  note_number text not null check (length(btrim(note_number)) between 1 and 60),
  note_date date not null default current_date,
  amount_minor bigint not null check (amount_minor > 0),
  reason text check (reason is null or length(btrim(reason)) between 1 and 300),
  status text not null default 'open' check (status in ('open', 'void')),
  void_reason text,
  voided_at timestamptz,
  voided_by uuid references public.profiles (id) on delete set null,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  unique (tenant_id, id),
  unique (tenant_id, supplier_id, note_number),
  constraint supplier_credit_notes_void_consistent check ((status = 'void') = (voided_at is not null)),
  constraint supplier_credit_notes_bill_fk foreign key (tenant_id, bill_id)
    references public.supplier_bills (tenant_id, id) on delete restrict,
  constraint supplier_credit_notes_supplier_fk foreign key (tenant_id, supplier_id)
    references public.suppliers (tenant_id, id) on delete restrict
);

create index if not exists supplier_credit_notes_bill_idx
  on public.supplier_credit_notes (tenant_id, bill_id)
  where status = 'open';

create index if not exists supplier_credit_notes_supplier_idx
  on public.supplier_credit_notes (tenant_id, supplier_id, note_date desc);

create or replace function public.payable_credit_minor(p_bill uuid) returns bigint
language sql stable security definer set search_path = public as $$
  select coalesce(sum(amount_minor), 0)::bigint
  from public.supplier_credit_notes
  where bill_id = p_bill and status = 'open';
$$;

-- bill ka baqi = total - adaigi - credit note
create or replace function public.payable_due_minor(p_bill uuid) returns bigint
language sql stable security definer set search_path = public as $$
  select greatest(
    o.amount_minor - public.payable_paid_minor(o.id) - public.payable_credit_minor(o.id),
    0
  )::bigint
  from public.supplier_bills o
  where o.id = p_bill and o.status <> 'void';
$$;

-- supplier_aging credit notes bhi ginta hai (pehle sirf adaigi dekhta tha)
create or replace function public.supplier_aging(p_tenant uuid, p_branch uuid)
returns jsonb
language sql stable security definer set search_path = public as $$
  with open_bills as (
    select
      b.supplier_id,
      s.name as supplier_name,
      b.amount_minor,
      greatest(
        b.amount_minor - public.payable_paid_minor(b.id) - public.payable_credit_minor(b.id),
        0
      ) as due_minor,
      (current_date - b.due_date) as days_late
    from public.supplier_bills b
    join public.suppliers s on s.tenant_id = b.tenant_id and s.id = b.supplier_id
    where b.tenant_id = p_tenant
      and b.branch_id = p_branch
      and b.status <> 'void'
      and b.amount_minor > public.payable_paid_minor(b.id) + public.payable_credit_minor(b.id)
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

-- payable_pay_bill ab credit note bhi ginta hai (warna credit ke baad bhi "baqi" dikhta rehta)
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
  v_credit bigint;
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
  v_credit := public.payable_credit_minor(v_bill);
  v_due := greatest(v_bill_row.amount_minor - v_paid - v_credit, 0);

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

  if v_paid + v_credit >= v_bill_row.amount_minor then
    update public.supplier_bills set status = 'paid' where id = v_bill;
  end if;

  return jsonb_build_object(
    'payment_id', v_payment,
    'bill_id', v_bill,
    'paid_minor', v_paid,
    'due_minor', greatest(v_bill_row.amount_minor - v_paid - v_credit, 0),
    'idempotent', false
  );
end
$$;

create or replace function public.payable_credit_note_save(p jsonb)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_tenant uuid := (p ->> 'tenant_id')::uuid;
  v_bill uuid := nullif(btrim(coalesce(p ->> 'bill_id', '')), '')::uuid;
  v_number text := btrim(coalesce(p ->> 'note_number', ''));
  v_date date := coalesce(nullif(p ->> 'note_date', '')::date, current_date);
  v_amount bigint := (p ->> 'amount_minor')::bigint;
  v_reason text := nullif(btrim(coalesce(p ->> 'reason', '')), '');
  v_by uuid := nullif(btrim(coalesce(p ->> 'created_by', '')), '')::uuid;
  v_bill_row public.supplier_bills;
  v_due bigint;
  v_id uuid;
begin
  if v_tenant is null or v_bill is null then
    raise exception 'tenant and bill are required' using errcode = '22023';
  end if;

  if length(v_number) < 1 or length(v_number) > 60 then
    raise exception 'credit note number is required (1-60 characters)' using errcode = '22023';
  end if;

  if v_amount is null or v_amount <= 0 then
    raise exception 'credit note amount must be positive' using errcode = '22023';
  end if;

  if v_date > current_date then
    raise exception 'credit note date cannot be in the future' using errcode = '22023';
  end if;

  select * into v_bill_row from public.supplier_bills
  where id = v_bill and tenant_id = v_tenant
  for update;

  if not found then
    raise exception 'bill not found' using errcode = 'P0002';
  end if;

  if v_bill_row.status = 'void' then
    raise exception 'cannot add a credit note to a voided bill' using errcode = '22023';
  end if;

  if exists (
    select 1 from public.supplier_credit_notes
    where tenant_id = v_tenant and supplier_id = v_bill_row.supplier_id and note_number = v_number
  ) then
    raise exception 'this credit note number is already used' using errcode = '23505';
  end if;

  v_due := public.payable_due_minor(v_bill_row.id);

  if v_amount > v_due then
    raise exception 'credit note of % exceeds the due amount %', v_amount, v_due using errcode = '22023';
  end if;

  insert into public.supplier_credit_notes (
    tenant_id, branch_id, supplier_id, bill_id, note_number, note_date, amount_minor, reason, created_by
  ) values (
    v_tenant, v_bill_row.branch_id, v_bill_row.supplier_id, v_bill_row.id, v_number, v_date, v_amount, v_reason, v_by
  )
  returning id into v_id;

  return jsonb_build_object(
    'note_id', v_id,
    'bill_id', v_bill_row.id,
    'amount_minor', v_amount,
    'due_minor', public.payable_due_minor(v_bill_row.id)
  );
end;
$$;

create or replace function public.payable_credit_note_void(p jsonb)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_tenant uuid := (p ->> 'tenant_id')::uuid;
  v_note uuid := (p ->> 'note_id')::uuid;
  v_reason text := btrim(coalesce(p ->> 'reason', ''));
  v_by uuid := nullif(btrim(coalesce(p ->> 'voided_by', '')), '')::uuid;
  v_row public.supplier_credit_notes;
begin
  if length(v_reason) < 3 then
    raise exception 'a reason is required (3+ characters)' using errcode = '22023';
  end if;

  select * into v_row from public.supplier_credit_notes
  where id = v_note and tenant_id = v_tenant
  for update;

  if not found then
    raise exception 'credit note not found' using errcode = 'P0002';
  end if;

  if v_row.status = 'void' then
    raise exception 'this credit note is already void' using errcode = '22023';
  end if;

  update public.supplier_credit_notes
    set status = 'void', void_reason = v_reason, voided_at = now(), voided_by = v_by
    where id = v_row.id;

  -- credit wapas lene se bill phir khula ho sakta hai
  if public.payable_due_minor(v_row.bill_id) > 0 then
    update public.supplier_bills
      set status = 'open'
      where id = v_row.bill_id and tenant_id = v_row.tenant_id and status = 'paid';
  end if;

  return jsonb_build_object(
    'note_id', v_row.id,
    'due_minor', public.payable_due_minor(v_row.bill_id),
    'bill_status', (select status from public.supplier_bills where id = v_row.bill_id)
  );
end;
$$;

create or replace function public.payable_credit_note_list(p jsonb)
returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(row order by row ->> 'created_at' desc), '[]'::jsonb)
  from (
    select jsonb_build_object(
      'id', c.id,
      'bill_id', c.bill_id,
      'bill_number', b.bill_number,
      'supplier_id', c.supplier_id,
      'supplier_name', s.name,
      'note_number', c.note_number,
      'note_date', c.note_date,
      'amount_minor', c.amount_minor,
      'reason', c.reason,
      'status', c.status,
      'void_reason', c.void_reason,
      'created_at', c.created_at
    ) as row
    from public.supplier_credit_notes c
    join public.supplier_bills b on b.id = c.bill_id and b.tenant_id = c.tenant_id
    join public.suppliers s on s.id = c.supplier_id and s.tenant_id = c.tenant_id
    where c.tenant_id = (p ->> 'tenant_id')::uuid
      and (
        nullif(btrim(coalesce(p ->> 'branch_id', '')), '') is null
        or c.branch_id = (p ->> 'branch_id')::uuid
      )
    order by c.created_at desc
    limit greatest(1, least(coalesce((p ->> 'limit')::int, 100), 300))
  ) rows;
$$;

-- adaigi credit note ke baad bachi raqam se zyada na ho (payable_pay_bill ise miss karta hai)
create or replace function public.supplier_bill_payment_credit_guard()
returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_due bigint;
begin
  v_due := public.payable_due_minor(new.bill_id);

  if v_due is not null and new.amount_minor > v_due then
    raise exception 'payment of % exceeds the due amount % (credit notes ke baad)', new.amount_minor, v_due
      using errcode = '22023';
  end if;

  return new;
end;
$$;

drop trigger if exists supplier_bill_payments_credit_guard on public.supplier_bill_payments;
create trigger supplier_bill_payments_credit_guard before insert on public.supplier_bill_payments
  for each row execute function public.supplier_bill_payment_credit_guard();

-- ---------- 2. recurring expenses ----------
alter table public.expenses add column if not exists recurring_id uuid;
alter table public.expenses add column if not exists source text not null default 'manual';

create unique index if not exists expenses_recurring_once_idx
  on public.expenses (tenant_id, recurring_id, spent_on)
  where recurring_id is not null;

create table if not exists public.recurring_expenses (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  branch_id uuid not null,
  name text not null check (length(btrim(name)) between 1 and 80),
  category text not null check (category in (
    'rent', 'utilities', 'salaries', 'gas', 'packaging',
    'maintenance', 'marketing', 'transport', 'supplies', 'other'
  )),
  amount_minor bigint not null check (amount_minor > 0),
  paid_via text not null default 'cash' check (paid_via in ('cash', 'bank', 'wallet', 'other')),
  vendor text check (vendor is null or length(btrim(vendor)) between 1 and 120),
  note text check (note is null or length(btrim(note)) between 1 and 300),
  day_of_month integer not null default 1 check (day_of_month between 1 and 28),
  next_run_on date not null,
  last_posted_on date,
  is_active boolean not null default true,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, id),
  constraint recurring_expenses_branch_fk foreign key (tenant_id, branch_id)
    references public.branches (tenant_id, id) on delete restrict
);

create index if not exists recurring_expenses_due_idx
  on public.recurring_expenses (tenant_id, branch_id, next_run_on)
  where is_active;

drop trigger if exists recurring_expenses_updated_at on public.recurring_expenses;
create trigger recurring_expenses_updated_at before update on public.recurring_expenses
  for each row execute function public.set_updated_at();

/** Kis tareekh ko agli dafa post hoga (day_of_month ko usi mahine ya agle mahine). */
create or replace function public.recurring_next_run(p_day int, p_from date)
returns date
language sql immutable as $$
  select case
    when (date_trunc('month', p_from) + (p_day - 1) * interval '1 day')::date >= p_from
      then (date_trunc('month', p_from) + (p_day - 1) * interval '1 day')::date
    else (date_trunc('month', p_from) + interval '1 month' + (p_day - 1) * interval '1 day')::date
  end;
$$;

create or replace function public.recurring_expense_save(p jsonb)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_tenant uuid := (p ->> 'tenant_id')::uuid;
  v_branch uuid := (p ->> 'branch_id')::uuid;
  v_id uuid := nullif(btrim(coalesce(p ->> 'id', '')), '')::uuid;
  v_name text := btrim(coalesce(p ->> 'name', ''));
  v_category text := coalesce(nullif(btrim(p ->> 'category'), ''), 'other');
  v_amount bigint := (p ->> 'amount_minor')::bigint;
  v_paid_via text := coalesce(nullif(btrim(p ->> 'paid_via'), ''), 'cash');
  v_vendor text := nullif(btrim(coalesce(p ->> 'vendor', '')), '');
  v_note text := nullif(btrim(coalesce(p ->> 'note', '')), '');
  v_day int := greatest(1, least(coalesce((p ->> 'day_of_month')::int, 1), 28));
  v_by uuid := nullif(btrim(coalesce(p ->> 'created_by', '')), '')::uuid;
  v_next date;
begin
  if length(v_name) < 1 or length(v_name) > 80 then
    raise exception 'name is required (1-80 characters)' using errcode = '22023';
  end if;

  if v_amount is null or v_amount <= 0 then
    raise exception 'amount must be positive' using errcode = '22023';
  end if;

  if not exists (select 1 from public.branches where tenant_id = v_tenant and id = v_branch) then
    raise exception 'branch not found' using errcode = 'P0002';
  end if;

  if v_id is null then
    v_next := public.recurring_next_run(v_day, current_date);

    insert into public.recurring_expenses (
      tenant_id, branch_id, name, category, amount_minor, paid_via, vendor, note,
      day_of_month, next_run_on, created_by
    ) values (
      v_tenant, v_branch, v_name, v_category, v_amount, v_paid_via, v_vendor, v_note,
      v_day, v_next, v_by
    )
    returning id into v_id;
  else
    update public.recurring_expenses
      set name = v_name,
          category = v_category,
          amount_minor = v_amount,
          paid_via = v_paid_via,
          vendor = v_vendor,
          note = v_note,
          day_of_month = v_day,
          next_run_on = public.recurring_next_run(v_day, greatest(last_posted_on + 1, current_date - 31)::date)
      where id = v_id and tenant_id = v_tenant;

    if not found then
      raise exception 'recurring expense not found' using errcode = 'P0002';
    end if;
  end if;

  return jsonb_build_object(
    'id', v_id,
    'next_run_on', (select next_run_on from public.recurring_expenses where id = v_id)
  );
end;
$$;

create or replace function public.recurring_expense_toggle(p jsonb)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_tenant uuid := (p ->> 'tenant_id')::uuid;
  v_id uuid := (p ->> 'id')::uuid;
  v_row public.recurring_expenses;
begin
  select * into v_row from public.recurring_expenses
  where id = v_id and tenant_id = v_tenant
  for update;

  if not found then
    raise exception 'recurring expense not found' using errcode = 'P0002';
  end if;

  update public.recurring_expenses
    set is_active = not v_row.is_active,
        next_run_on = case
          when not v_row.is_active then public.recurring_next_run(v_row.day_of_month, current_date)
          else v_row.next_run_on
        end
    where id = v_row.id;

  return jsonb_build_object('id', v_row.id, 'is_active', not v_row.is_active);
end;
$$;

/** Due (ya pichhle) recurring kharche post karta hai. Band period ho to chhor deta hai. */
create or replace function public.recurring_expense_run(p jsonb)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_tenant uuid := (p ->> 'tenant_id')::uuid;
  v_branch uuid := nullif(btrim(coalesce(p ->> 'branch_id', '')), '')::uuid;
  v_as_of date := coalesce(nullif(p ->> 'as_of', '')::date, current_date);
  v_by uuid := nullif(btrim(coalesce(p ->> 'created_by', '')), '')::uuid;
  v_row public.recurring_expenses;
  v_posted int := 0;
  v_skipped int := 0;
  v_posts jsonb := '[]'::jsonb;
  v_expense uuid;
begin
  for v_row in
    select * from public.recurring_expenses
    where tenant_id = v_tenant
      and is_active
      and next_run_on <= v_as_of
      and (v_branch is null or branch_id = v_branch)
    order by next_run_on
    for update
  loop
    begin
      insert into public.expenses (
        tenant_id, branch_id, category, amount_minor, spent_on, paid_via, vendor, note,
        created_by, recurring_id, source
      ) values (
        v_row.tenant_id, v_row.branch_id, v_row.category, v_row.amount_minor, v_row.next_run_on,
        v_row.paid_via, v_row.vendor, coalesce(v_row.note, v_row.name), v_by, v_row.id, 'recurring'
      )
      on conflict (tenant_id, recurring_id, spent_on) do nothing
      returning id into v_expense;

      if v_expense is not null then
        v_posted := v_posted + 1;
        v_posts := v_posts || jsonb_build_object(
          'id', v_expense,
          'name', v_row.name,
          'amount_minor', v_row.amount_minor,
          'spent_on', v_row.next_run_on
        );
      end if;

      update public.recurring_expenses
        set next_run_on = (v_row.next_run_on + interval '1 month')::date,
            last_posted_on = v_row.next_run_on
        where id = v_row.id;
    exception
      when sqlstate '23514' then
        -- band period (ya koi aur check) — post nahi hua, agli dafa dekhenge
        v_skipped := v_skipped + 1;
    end;
  end loop;

  return jsonb_build_object('posted', v_posted, 'skipped', v_skipped, 'items', v_posts);
end;
$$;

create or replace function public.recurring_expense_list(p jsonb)
returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(row order by row ->> 'next_run_on'), '[]'::jsonb)
  from (
    select jsonb_build_object(
      'id', r.id,
      'name', r.name,
      'category', r.category,
      'amount_minor', r.amount_minor,
      'paid_via', r.paid_via,
      'vendor', r.vendor,
      'note', r.note,
      'day_of_month', r.day_of_month,
      'next_run_on', r.next_run_on,
      'last_posted_on', r.last_posted_on,
      'is_active', r.is_active,
      'due', r.is_active and r.next_run_on <= current_date
    ) as row
    from public.recurring_expenses r
    where r.tenant_id = (p ->> 'tenant_id')::uuid
      and (
        nullif(btrim(coalesce(p ->> 'branch_id', '')), '') is null
        or r.branch_id = (p ->> 'branch_id')::uuid
      )
  ) rows;
$$;

-- ---------- 3. RLS + no delete ----------
alter table public.supplier_credit_notes enable row level security;
alter table public.recurring_expenses enable row level security;

drop policy if exists supplier_credit_notes_all on public.supplier_credit_notes;
create policy supplier_credit_notes_all on public.supplier_credit_notes for all
  using (tenant_id = public.auth_tenant_id())
  with check (tenant_id = public.auth_tenant_id());

drop policy if exists recurring_expenses_all on public.recurring_expenses;
create policy recurring_expenses_all on public.recurring_expenses for all
  using (tenant_id = public.auth_tenant_id())
  with check (tenant_id = public.auth_tenant_id());

drop rule if exists supplier_credit_notes_no_delete on public.supplier_credit_notes;
create rule supplier_credit_notes_no_delete as on delete to public.supplier_credit_notes do instead nothing;

drop rule if exists recurring_expenses_no_delete on public.recurring_expenses;
create rule recurring_expenses_no_delete as on delete to public.recurring_expenses do instead nothing;

-- ---------- 4. grants ----------
revoke all on function public.payable_credit_note_save(jsonb) from public;
revoke all on function public.payable_credit_note_void(jsonb) from public;
revoke all on function public.payable_credit_note_list(jsonb) from public;
revoke all on function public.payable_credit_minor(uuid) from public;
revoke all on function public.recurring_expense_save(jsonb) from public;
revoke all on function public.recurring_expense_toggle(jsonb) from public;
revoke all on function public.recurring_expense_run(jsonb) from public;
revoke all on function public.recurring_expense_list(jsonb) from public;

grant execute on function public.payable_credit_note_save(jsonb) to service_role;
grant execute on function public.payable_credit_note_void(jsonb) to service_role;
grant execute on function public.payable_credit_note_list(jsonb) to service_role;
grant execute on function public.payable_credit_minor(uuid) to authenticated, service_role;
grant execute on function public.recurring_expense_save(jsonb) to service_role;
grant execute on function public.recurring_expense_toggle(jsonb) to service_role;
grant execute on function public.recurring_expense_run(jsonb) to service_role;
grant execute on function public.recurring_expense_list(jsonb) to service_role;
grant execute on function public.recurring_next_run(int, date) to authenticated, service_role;
