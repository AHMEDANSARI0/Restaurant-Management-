-- ============================================================
--  0046_khata.sql
--  Phase 48.1 — customer ka udhaar ("khata" / "khaata" / ledger).
--
--  Masla: Pakistani dukan mein aadha hissa udhaar par chalta hai — "chacha ji,
--  khata mein likh dein". Aaj app sirf foran paisa janta hai; udhaar ka koi
--  record nahi, is liye owner ka register (copy) hi asli ledger hai.
--
--  Ye migration:
--    1) khata_accounts — kis customer ka kitna limit, kitne din ki mohlat
--    2) khata_entries  — charge / payment / adjustment / writeoff (delete nahi hoti)
--    3) khata_charge  — limit aur block check ke saath udhaar likhna (K0001/K0002/K0003)
--    4) khata_pay     — paisa wasool (advance bhi rakh sakte hain => balance minus)
--    5) khata_list / khata_statement / khata_aging — kis se kitna lena hai, kitna purana
--
--  Supplier ke udhaar (payables, 0029) se alag hai — ye **customer** ka udhaar hai.
--  Sab idempotent. Kisi purane table ko chheda nahi gaya.
-- ============================================================

-- ---------- 1. accounts (limit) ----------
create table if not exists public.khata_accounts (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  customer_id uuid not null,
  credit_limit_minor bigint not null default 0 check (credit_limit_minor >= 0),
  due_days integer not null default 15 check (due_days between 0 and 180),
  is_blocked boolean not null default false,
  note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, customer_id),
  foreign key (tenant_id, customer_id) references public.customers (tenant_id, id) on delete cascade
);

create index if not exists khata_accounts_tenant_idx on public.khata_accounts (tenant_id);

-- ---------- 2. entries (ledger) ----------
create table if not exists public.khata_entries (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  customer_id uuid not null,
  kind text not null check (kind in ('charge', 'payment', 'adjustment', 'writeoff')),
  amount_minor bigint not null check (amount_minor > 0),
  order_id uuid,
  due_at timestamptz,
  method text,
  reference text,
  note text,
  created_by text,
  created_at timestamptz not null default now(),
  foreign key (tenant_id, customer_id) references public.customers (tenant_id, id) on delete cascade
);

create index if not exists khata_entries_customer_idx
  on public.khata_entries (tenant_id, customer_id, created_at desc);

-- udhaar ka record kabhi badalta ya mitta nahi (register ki tarah)
create or replace function public.block_khata_change()
returns trigger
language plpgsql as $$
begin
  raise exception 'khata entry badli nahi ja sakti — naya entry likhein' using errcode = '22023';
end
$$;

drop trigger if exists khata_entries_immutable on public.khata_entries;
create trigger khata_entries_immutable
  before update or delete on public.khata_entries
  for each row execute function public.block_khata_change();

alter table public.khata_accounts enable row level security;
alter table public.khata_entries enable row level security;

drop policy if exists khata_accounts_read on public.khata_accounts;
create policy khata_accounts_read on public.khata_accounts for select
  using (tenant_id = public.auth_tenant_id() or public.is_platform_admin());

drop policy if exists khata_entries_read on public.khata_entries;
create policy khata_entries_read on public.khata_entries for select
  using (tenant_id = public.auth_tenant_id() or public.is_platform_admin());

-- ---------- 3. balance ----------
create or replace function public.khata_balance_minor(p_tenant uuid, p_customer uuid)
returns bigint
language sql stable security definer set search_path = public as $$
  select coalesce(sum(
    case when e.kind = 'charge' then e.amount_minor else -e.amount_minor end
  ), 0)::bigint
  from public.khata_entries e
  where e.tenant_id = p_tenant and e.customer_id = p_customer;
$$;

create or replace function public.khata_state(p jsonb)
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_tenant uuid := (p ->> 'tenant_id')::uuid;
  v_customer uuid := (p ->> 'customer_id')::uuid;
  v_row public.khata_accounts;
  v_balance bigint;
  v_days integer;
begin
  if v_tenant is null or v_customer is null then
    raise exception 'tenant_id aur customer_id zaroori hain' using errcode = '22023';
  end if;

  select * into v_row from public.khata_accounts
   where tenant_id = v_tenant and customer_id = v_customer;

  v_balance := public.khata_balance_minor(v_tenant, v_customer);

  -- sab se purana charge jo abhi tak poora nahi hua
  select greatest(0, floor(extract(epoch from (now() - e.due_at)) / 86400)::int) into v_days
    from public.khata_entries e
   where e.tenant_id = v_tenant and e.customer_id = v_customer
     and e.kind = 'charge' and e.due_at is not null and e.due_at < now()
   order by e.due_at
   limit 1;

  return jsonb_build_object(
    'customer_id', v_customer,
    'balance_minor', v_balance,
    'credit_limit_minor', coalesce(v_row.credit_limit_minor, 0),
    'available_minor', coalesce(v_row.credit_limit_minor, 0) - v_balance,
    'due_days', coalesce(v_row.due_days, 15),
    'is_blocked', coalesce(v_row.is_blocked, false),
    'has_account', v_row.id is not null,
    'days_overdue', coalesce(v_days, 0),
    'is_advance', v_balance < 0
  );
end
$$;

-- ---------- 4. limit set ----------
create or replace function public.khata_set_limit(p jsonb)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_tenant uuid := (p ->> 'tenant_id')::uuid;
  v_customer uuid := (p ->> 'customer_id')::uuid;
  v_limit bigint := coalesce((p ->> 'credit_limit_minor')::bigint, 0);
  v_due integer := coalesce((p ->> 'due_days')::int, 15);
  v_blocked boolean := coalesce((p ->> 'is_blocked')::boolean, false);
  v_note text := nullif(btrim(coalesce(p ->> 'note', '')), '');
  v_balance bigint;
begin
  if v_tenant is null or v_customer is null then
    raise exception 'tenant_id aur customer_id zaroori hain' using errcode = '22023';
  end if;

  if v_limit < 0 then
    raise exception 'limit negative nahi ho sakti' using errcode = '22023';
  end if;

  if not exists (select 1 from public.customers c where c.tenant_id = v_tenant and c.id = v_customer) then
    raise exception 'customer not found' using errcode = 'P0002';
  end if;

  v_balance := public.khata_balance_minor(v_tenant, v_customer);

  -- mojooda udhaar se kam limit set karne par bhi purana udhaar bacha rehta hai
  -- (band karna hai to is_blocked use karein — yahan sirf warning lafz)
  insert into public.khata_accounts (tenant_id, customer_id, credit_limit_minor, due_days, is_blocked, note)
  values (v_tenant, v_customer, v_limit, v_due, v_blocked, v_note)
  on conflict (tenant_id, customer_id) do update
    set credit_limit_minor = excluded.credit_limit_minor,
        due_days = excluded.due_days,
        is_blocked = excluded.is_blocked,
        note = coalesce(excluded.note, public.khata_accounts.note),
        updated_at = now();

  return jsonb_build_object(
    'customer_id', v_customer,
    'credit_limit_minor', v_limit,
    'balance_minor', v_balance,
    'is_blocked', v_blocked,
    'over_limit', v_balance > v_limit
  );
end
$$;

-- ---------- 5. charge (udhaar likhna) ----------
create or replace function public.khata_charge(p jsonb)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_tenant uuid := (p ->> 'tenant_id')::uuid;
  v_customer uuid := (p ->> 'customer_id')::uuid;
  v_amount bigint := coalesce((p ->> 'amount_minor')::bigint, 0);
  v_order uuid := nullif(btrim(coalesce(p ->> 'order_id', '')), '')::uuid;
  v_due_days integer;
  v_due_at timestamptz := nullif(btrim(coalesce(p ->> 'due_at', '')), '')::timestamptz;
  v_account public.khata_accounts;
  v_balance bigint;
  v_entry uuid;
begin
  if v_tenant is null or v_customer is null then
    raise exception 'tenant_id aur customer_id zaroori hain' using errcode = '22023';
  end if;

  if v_amount <= 0 then
    raise exception 'udhaar ki raqam 0 se zyada honi chahiye' using errcode = '22023';
  end if;

  if not exists (select 1 from public.customers c where c.tenant_id = v_tenant and c.id = v_customer) then
    raise exception 'customer not found' using errcode = 'P0002';
  end if;

  if v_order is not null and not exists (
    select 1 from public.orders o where o.tenant_id = v_tenant and o.id = v_order
  ) then
    raise exception 'order not found' using errcode = 'P0002';
  end if;

  select * into v_account from public.khata_accounts
   where tenant_id = v_tenant and customer_id = v_customer;

  -- khata hi set nahi — pehle limit
  if v_account.id is null or v_account.credit_limit_minor <= 0 then
    raise exception 'is customer ka khata set nahi — pehle limit rakhein' using errcode = 'K0003';
  end if;

  if v_account.is_blocked then
    raise exception 'is customer ka khata band hai' using errcode = 'K0002';
  end if;

  v_due_days := coalesce(nullif(btrim(coalesce(p ->> 'due_days', '')), '')::int, v_account.due_days);
  v_balance := public.khata_balance_minor(v_tenant, v_customer);

  if v_balance + v_amount > v_account.credit_limit_minor then
    raise exception 'limit se zyada udhaar — baqi limit: %', v_account.credit_limit_minor - v_balance
      using errcode = 'K0001';
  end if;

  -- purana register system mein daalte waqt asli due date bhi de sakte hain
  insert into public.khata_entries (
    tenant_id, customer_id, kind, amount_minor, order_id, due_at, note, created_by
  ) values (
    v_tenant, v_customer, 'charge', v_amount, v_order,
    coalesce(v_due_at, now() + (v_due_days || ' days')::interval),
    nullif(btrim(coalesce(p ->> 'note', '')), ''),
    nullif(btrim(coalesce(p ->> 'created_by', '')), '')
  ) returning id into v_entry;

  return jsonb_build_object(
    'entry_id', v_entry,
    'balance_minor', v_balance + v_amount,
    'available_minor', v_account.credit_limit_minor - (v_balance + v_amount),
    'due_days', v_due_days
  );
end
$$;

-- ---------- 6. payment (wasooli) ----------
create or replace function public.khata_pay(p jsonb)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_tenant uuid := (p ->> 'tenant_id')::uuid;
  v_customer uuid := (p ->> 'customer_id')::uuid;
  v_amount bigint := coalesce((p ->> 'amount_minor')::bigint, 0);
  v_method text := coalesce(nullif(btrim(coalesce(p ->> 'method', '')), ''), 'cash');
  v_balance bigint;
  v_entry uuid;
begin
  if v_tenant is null or v_customer is null then
    raise exception 'tenant_id aur customer_id zaroori hain' using errcode = '22023';
  end if;

  if v_amount <= 0 then
    raise exception 'wasooli ki raqam 0 se zyada honi chahiye' using errcode = '22023';
  end if;

  if v_method not in ('cash', 'bank', 'jazzcash', 'easypaisa', 'card') then
    raise exception 'paisa aane ka tareeqa ghalat hai' using errcode = '22023';
  end if;

  if not exists (select 1 from public.customers c where c.tenant_id = v_tenant and c.id = v_customer) then
    raise exception 'customer not found' using errcode = 'P0002';
  end if;

  v_balance := public.khata_balance_minor(v_tenant, v_customer);

  -- advance jama karna mana nahi — balance minus ho jata hai ("aage ka paisa")
  insert into public.khata_entries (
    tenant_id, customer_id, kind, amount_minor, method, reference, note, created_by
  ) values (
    v_tenant, v_customer, 'payment', v_amount, v_method,
    nullif(btrim(coalesce(p ->> 'reference', '')), ''),
    nullif(btrim(coalesce(p ->> 'note', '')), ''),
    nullif(btrim(coalesce(p ->> 'created_by', '')), '')
  ) returning id into v_entry;

  return jsonb_build_object(
    'entry_id', v_entry,
    'balance_minor', v_balance - v_amount,
    'is_advance', (v_balance - v_amount) < 0,
    'is_clear', (v_balance - v_amount) <= 0
  );
end
$$;

-- ---------- 7. writeoff / adjustment (maaf) ----------
create or replace function public.khata_writeoff(p jsonb)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_tenant uuid := (p ->> 'tenant_id')::uuid;
  v_customer uuid := (p ->> 'customer_id')::uuid;
  v_amount bigint := coalesce((p ->> 'amount_minor')::bigint, 0);
  v_reason text := nullif(btrim(coalesce(p ->> 'note', '')), '');
  v_balance bigint;
  v_entry uuid;
begin
  if v_tenant is null or v_customer is null then
    raise exception 'tenant_id aur customer_id zaroori hain' using errcode = '22023';
  end if;

  if v_amount <= 0 then
    raise exception 'maaf ki raqam 0 se zyada honi chahiye' using errcode = '22023';
  end if;

  if v_reason is null then
    raise exception 'maaf karne ki wajah likhna zaroori hai' using errcode = '22023';
  end if;

  if not exists (select 1 from public.customers c where c.tenant_id = v_tenant and c.id = v_customer) then
    raise exception 'customer not found' using errcode = 'P0002';
  end if;

  v_balance := public.khata_balance_minor(v_tenant, v_customer);

  insert into public.khata_entries (
    tenant_id, customer_id, kind, amount_minor, note, created_by
  ) values (
    v_tenant, v_customer, 'writeoff', v_amount, v_reason,
    nullif(btrim(coalesce(p ->> 'created_by', '')), '')
  ) returning id into v_entry;

  return jsonb_build_object('entry_id', v_entry, 'balance_minor', greatest(0, v_balance - v_amount));
end
$$;

-- ---------- 8. list (kis se kitna lena hai) ----------
create or replace function public.khata_list(p jsonb)
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_tenant uuid := (p ->> 'tenant_id')::uuid;
  v_only_due boolean := coalesce((p ->> 'only_due')::boolean, false);
  v_limit integer := least(greatest(coalesce((p ->> 'limit')::int, 100), 1), 300);
begin
  if v_tenant is null then
    raise exception 'tenant_id zaroori hai' using errcode = '22023';
  end if;

  return coalesce((
    select jsonb_agg(row_json order by (row_json ->> 'balance_minor')::bigint desc)
    from (
      select jsonb_build_object(
        'customer_id', a.customer_id,
        'name', c.name,
        'phone', c.phone,
        'balance_minor', public.khata_balance_minor(a.tenant_id, a.customer_id),
        'credit_limit_minor', a.credit_limit_minor,
        'available_minor', a.credit_limit_minor - public.khata_balance_minor(a.tenant_id, a.customer_id),
        'is_blocked', a.is_blocked,
        'due_days', a.due_days,
        'overdue_days', coalesce((
          select max(greatest(0, floor(extract(epoch from (now() - e.due_at)) / 86400)::int))
          from public.khata_entries e
          where e.tenant_id = a.tenant_id and e.customer_id = a.customer_id
            and e.kind = 'charge' and e.due_at is not null and e.due_at < now()
        ), 0),
        'last_activity_at', (
          select max(e.created_at) from public.khata_entries e
          where e.tenant_id = a.tenant_id and e.customer_id = a.customer_id
        )
      ) as row_json,
      public.khata_balance_minor(a.tenant_id, a.customer_id) as bal
      from public.khata_accounts a
      join public.customers c on c.tenant_id = a.tenant_id and c.id = a.customer_id
      where a.tenant_id = v_tenant
    ) s
    where (not v_only_due)
       or (row_json ->> 'balance_minor')::bigint > 0
    limit v_limit
  ), '[]'::jsonb);
end
$$;

-- ---------- 9. statement (register ki tarah) ----------
create or replace function public.khata_statement(p jsonb)
returns jsonb
language sql stable security definer set search_path = public as $$
  with base as (
    select e.id, e.kind, e.amount_minor, e.method, e.reference, e.note, e.due_at, e.created_at, e.order_id,
           sum(case when e.kind = 'charge' then e.amount_minor else -e.amount_minor end)
             over (order by e.created_at, e.id) as running_minor
    from public.khata_entries e
    where e.tenant_id = (p ->> 'tenant_id')::uuid
      and e.customer_id = (p ->> 'customer_id')::uuid
    order by e.created_at desc
    limit least(greatest(coalesce((p ->> 'limit')::int, 100), 1), 300)
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', b.id,
    'kind', b.kind,
    'amount_minor', b.amount_minor,
    'method', b.method,
    'reference', b.reference,
    'note', b.note,
    'due_at', b.due_at,
    'order_id', b.order_id,
    'created_at', b.created_at,
    'running_minor', b.running_minor
  ) order by b.created_at desc), '[]'::jsonb)
  from base b;
$$;

-- ---------- 10. aging (kitna purana udhaar) ----------
-- FIFO: purane charge pehle wasool hote hain.
create or replace function public.khata_aging(p jsonb)
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_tenant uuid := (p ->> 'tenant_id')::uuid;
  v_json jsonb;
begin
  if v_tenant is null then
    raise exception 'tenant_id zaroori hai' using errcode = '22023';
  end if;

  -- FIFO **har customer ke andar** — aik ki wasooli doosre ka udhaar nahi ghatati
  with charges as (
    select e.customer_id, e.due_at, e.amount_minor,
           sum(e.amount_minor) over (
             partition by e.customer_id order by e.due_at nulls last, e.created_at, e.id
           ) as cum
    from public.khata_entries e
    where e.tenant_id = v_tenant and e.kind = 'charge'
  ), paid as (
    select e.customer_id, coalesce(sum(e.amount_minor), 0) as m
    from public.khata_entries e
    where e.tenant_id = v_tenant and e.kind in ('payment', 'adjustment', 'writeoff')
    group by e.customer_id
  ), outstanding as (
    select c.customer_id,
           coalesce(c.due_at, now()) as due_at,
           greatest(0, least(c.amount_minor, c.cum - coalesce(p.m, 0))) as amt
    from charges c
    left join paid p on p.customer_id = c.customer_id
  )
  select jsonb_build_object(
    'b0_7_minor', coalesce(sum(case when now() - due_at <= interval '7 days' then amt else 0 end), 0),
    'b8_30_minor', coalesce(sum(case when now() - due_at > interval '7 days' and now() - due_at <= interval '30 days' then amt else 0 end), 0),
    'b31_60_minor', coalesce(sum(case when now() - due_at > interval '30 days' and now() - due_at <= interval '60 days' then amt else 0 end), 0),
    'b60p_minor', coalesce(sum(case when now() - due_at > interval '60 days' then amt else 0 end), 0),
    'total_minor', coalesce(sum(amt), 0),
    'customers_with_udhaar', (
      select count(*) from public.khata_accounts a
      where a.tenant_id = v_tenant and public.khata_balance_minor(a.tenant_id, a.customer_id) > 0
    )
  ) into v_json
  from outstanding;

  return v_json;
end
$$;

-- ---------- 11. grants ----------
revoke all on function public.khata_balance_minor(uuid, uuid) from public;
revoke all on function public.khata_state(jsonb) from public;
revoke all on function public.khata_set_limit(jsonb) from public;
revoke all on function public.khata_charge(jsonb) from public;
revoke all on function public.khata_pay(jsonb) from public;
revoke all on function public.khata_writeoff(jsonb) from public;
revoke all on function public.khata_list(jsonb) from public;
revoke all on function public.khata_statement(jsonb) from public;
revoke all on function public.khata_aging(jsonb) from public;

grant execute on function public.khata_balance_minor(uuid, uuid) to authenticated, service_role;
grant execute on function public.khata_state(jsonb) to authenticated, service_role;
grant execute on function public.khata_set_limit(jsonb) to authenticated, service_role;
grant execute on function public.khata_charge(jsonb) to authenticated, service_role;
grant execute on function public.khata_pay(jsonb) to authenticated, service_role;
grant execute on function public.khata_writeoff(jsonb) to authenticated, service_role;
grant execute on function public.khata_list(jsonb) to authenticated, service_role;
grant execute on function public.khata_statement(jsonb) to authenticated, service_role;
grant execute on function public.khata_aging(jsonb) to authenticated, service_role;
