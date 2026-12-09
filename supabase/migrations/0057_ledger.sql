-- Phase 54 (M5a) — double-entry ledger (append-only).
--
-- Kyun: cash book, payables aur P&L abhi alag alag jaga ginte hain. Spec §6.5 ek hi
-- append-only journal maangta hai jahan har sale, payment, tip, refund, credit note,
-- paid-in/out, kharcha, rounding aur day-close balanced entry ban kar jaye.
--
-- Rules jo DB khud lagata hai:
--   1. Har entry balanced: sum(debit) = sum(credit), warna entry reject (23514).
--      Check DEFERRABLE hai — entry aur lines ek hi transaction mein likhi jati hain.
--   2. Journal append-only: UPDATE/DELETE par 23514. Ghalti ki talaafi nayi (reversal) entry.
--   3. Idempotent: (tenant, source, source_id) unique — outbox dobara replay kare to double posting nahi.
--   4. RLS: sirf apne tenant ka select; likhna sirf service_role.

-- ---------- 1. chart of accounts ----------
create table if not exists public.ledger_accounts (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  code text not null,
  name text not null,
  kind text not null check (kind in ('asset', 'liability', 'equity', 'income', 'expense')),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (tenant_id, code),
  unique (tenant_id, id)
);

create index if not exists ledger_accounts_tenant_idx on public.ledger_accounts (tenant_id, code);

-- ---------- 2. entries ----------
create table if not exists public.journal_entries (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  branch_id uuid,
  entry_date date not null,
  source text not null check (
    source in ('sale', 'payment', 'refund', 'credit_note', 'expense', 'paid_in', 'paid_out',
               'rounding', 'tip', 'day_close', 'opening', 'correction')
  ),
  source_id text,
  memo text,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  unique (tenant_id, id),
  foreign key (tenant_id, branch_id) references public.branches (tenant_id, id) on delete set null
);

create unique index if not exists journal_entries_source_idx
  on public.journal_entries (tenant_id, source, source_id)
  where source_id is not null;

create index if not exists journal_entries_date_idx
  on public.journal_entries (tenant_id, entry_date desc, created_at desc);

-- ---------- 3. lines ----------
create table if not exists public.journal_lines (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  entry_id uuid not null,
  account_id uuid not null,
  debit_minor bigint not null default 0 check (debit_minor >= 0),
  credit_minor bigint not null default 0 check (credit_minor >= 0),
  memo text,
  line_no integer not null default 1,
  unique (entry_id, line_no),
  check (not (debit_minor > 0 and credit_minor > 0)),
  check (debit_minor > 0 or credit_minor > 0),
  foreign key (tenant_id, entry_id) references public.journal_entries (tenant_id, id) on delete restrict,
  foreign key (tenant_id, account_id) references public.ledger_accounts (tenant_id, id) on delete restrict
);

create index if not exists journal_lines_entry_idx on public.journal_lines (tenant_id, entry_id);
create index if not exists journal_lines_account_idx on public.journal_lines (tenant_id, account_id);

-- ---------- 4. balance check (deferred) ----------
create or replace function public.journal_entry_must_balance()
returns trigger
language plpgsql
as $$
declare
  v_entry uuid := coalesce(new.entry_id, old.entry_id);
  v_debit bigint;
  v_credit bigint;
  v_lines integer;
begin
  select coalesce(sum(debit_minor), 0), coalesce(sum(credit_minor), 0), count(*)
    into v_debit, v_credit, v_lines
    from public.journal_lines where entry_id = v_entry;

  if v_lines = 0 then
    return null;
  end if;

  if v_debit <> v_credit then
    raise exception 'journal entry % balanced nahi hai (debit %, credit %)', v_entry, v_debit, v_credit
      using errcode = '23514';
  end if;

  if v_debit = 0 then
    raise exception 'journal entry % khaali hai', v_entry using errcode = '23514';
  end if;

  return null;
end;
$$;

drop trigger if exists journal_lines_balance on public.journal_lines;
create constraint trigger journal_lines_balance
  after insert or update or delete on public.journal_lines
  deferrable initially deferred
  for each row execute function public.journal_entry_must_balance();

-- ---------- 5. append-only ----------
create or replace function public.journal_is_append_only()
returns trigger
language plpgsql
as $$
begin
  raise exception 'journal append-only hai — ghalti ki talaafi nayi (reversal) entry se karein'
    using errcode = '23514';
end;
$$;

drop trigger if exists journal_entries_append_only on public.journal_entries;
create trigger journal_entries_append_only
  before update or delete on public.journal_entries
  for each row execute function public.journal_is_append_only();

drop trigger if exists journal_lines_append_only on public.journal_lines;
create trigger journal_lines_append_only
  before update or delete on public.journal_lines
  for each row execute function public.journal_is_append_only();

-- ---------- 6. posting ----------
-- p_entry: {tenant_id, branch_id, entry_date, source, source_id, memo, created_by,
--           lines: [{code, debit_minor, credit_minor, memo}]}
-- Wapas: {entry_id, created} — dobara wahi source_id aaye to purani entry.
create or replace function public.post_journal(p_entry jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_tenant uuid := (p_entry ->> 'tenant_id')::uuid;
  v_source text := p_entry ->> 'source';
  v_source_id text := nullif(p_entry ->> 'source_id', '');
  v_entry_id uuid;
  v_existing uuid;
  v_lines jsonb := coalesce(p_entry -> 'lines', '[]'::jsonb);
  v_debit bigint := 0;
  v_credit bigint := 0;
  v_line jsonb;
  v_account uuid;
  v_index integer := 0;
begin
  if v_tenant is null then
    raise exception 'post_journal: tenant_id zaroori hai' using errcode = '22023';
  end if;
  if jsonb_array_length(v_lines) < 2 then
    raise exception 'post_journal: kam az kam do lines chahiye' using errcode = '22023';
  end if;

  if v_source_id is not null then
    select id into v_existing from public.journal_entries
     where tenant_id = v_tenant and source = v_source and source_id = v_source_id;
    if v_existing is not null then
      return jsonb_build_object('entry_id', v_existing, 'created', false);
    end if;
  end if;

  for v_line in select * from jsonb_array_elements(v_lines) loop
    v_debit := v_debit + coalesce((v_line ->> 'debit_minor')::bigint, 0);
    v_credit := v_credit + coalesce((v_line ->> 'credit_minor')::bigint, 0);
  end loop;

  if v_debit <> v_credit or v_debit = 0 then
    raise exception 'post_journal: entry balanced nahi (debit %, credit %)', v_debit, v_credit
      using errcode = '23514';
  end if;

  insert into public.journal_entries (tenant_id, branch_id, entry_date, source, source_id, memo, created_by)
  values (
    v_tenant,
    (p_entry ->> 'branch_id')::uuid,
    coalesce((p_entry ->> 'entry_date')::date, current_date),
    v_source,
    v_source_id,
    p_entry ->> 'memo',
    nullif(p_entry ->> 'created_by', '')::uuid
  )
  returning id into v_entry_id;

  for v_line in select * from jsonb_array_elements(v_lines) loop
    select id into v_account from public.ledger_accounts
     where tenant_id = v_tenant and code = (v_line ->> 'code');

    if v_account is null then
      raise exception 'post_journal: account % nahi mila', v_line ->> 'code' using errcode = 'P0002';
    end if;

    v_index := v_index + 1;
    insert into public.journal_lines (tenant_id, entry_id, account_id, debit_minor, credit_minor, memo, line_no)
    values (
      v_tenant, v_entry_id, v_account,
      coalesce((v_line ->> 'debit_minor')::bigint, 0),
      coalesce((v_line ->> 'credit_minor')::bigint, 0),
      v_line ->> 'memo',
      v_index
    );
  end loop;

  return jsonb_build_object('entry_id', v_entry_id, 'created', true);
end;
$$;

revoke all on function public.post_journal(jsonb) from public;
grant execute on function public.post_journal(jsonb) to service_role;

-- ---------- 7. trial balance ----------
create or replace function public.ledger_trial_balance(
  p_tenant uuid,
  p_from date default null,
  p_to date default null
) returns table (code text, name text, kind text, debit_minor bigint, credit_minor bigint, balance_minor bigint)
language sql
stable
as $$
  select a.code, a.name, a.kind,
         coalesce(sum(l.debit_minor), 0) as debit_minor,
         coalesce(sum(l.credit_minor), 0) as credit_minor,
         coalesce(sum(l.debit_minor - l.credit_minor), 0) as balance_minor
    from public.ledger_accounts a
    left join public.journal_lines l on l.account_id = a.id and l.tenant_id = a.tenant_id
    left join public.journal_entries e on e.id = l.entry_id
   where a.tenant_id = p_tenant
     and (p_from is null or e.entry_date >= p_from)
     and (p_to is null or e.entry_date <= p_to)
   group by a.code, a.name, a.kind
   order by a.code;
$$;

revoke all on function public.ledger_trial_balance(uuid, date, date) from public;
grant execute on function public.ledger_trial_balance(uuid, date, date) to service_role;

-- ---------- 8. RLS ----------
alter table public.ledger_accounts enable row level security;
alter table public.journal_entries enable row level security;
alter table public.journal_lines enable row level security;

drop policy if exists ledger_accounts_select on public.ledger_accounts;
create policy ledger_accounts_select on public.ledger_accounts for select
  using (tenant_id = public.auth_tenant_id());

drop policy if exists journal_entries_select on public.journal_entries;
create policy journal_entries_select on public.journal_entries for select
  using (tenant_id = public.auth_tenant_id());

drop policy if exists journal_lines_select on public.journal_lines;
create policy journal_lines_select on public.journal_lines for select
  using (tenant_id = public.auth_tenant_id());
