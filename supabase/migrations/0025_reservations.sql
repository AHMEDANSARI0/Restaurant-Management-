-- 0025_reservations.sql
-- Phase 40: reservations aur waiting list.
--
-- Reservation = pehle se bata hua aana (waqt, log, table). Waiting list = walk-in jo
-- abhi khara hai. Dono aik hi jagah se chalte hain; seated hone par table session khud
-- khul jati hai (Phase 38), is liye double kaam nahi hota.

do $$
begin
  if to_regclass('public.table_sessions') is null then
    raise exception '0023_sessions.sql pehle chalayein — table_sessions mojood nahi'
      using hint = 'Migrations tarteeb se chalayein (0001 → 0025).';
  end if;
  if to_regclass('public.dining_tables') is null then
    raise exception '0018_tables.sql pehle chalayein — dining_tables mojood nahi';
  end if;
end
$$;

create table if not exists public.reservations (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  branch_id uuid not null,
  customer_name text not null check (length(btrim(customer_name)) between 2 and 60),
  customer_phone text check (customer_phone is null or length(btrim(customer_phone)) between 7 and 20),
  party_size smallint not null check (party_size between 1 and 99),
  reserved_for timestamptz not null,
  duration_minutes smallint not null default 90 check (duration_minutes between 15 and 480),
  table_id uuid,
  status text not null default 'booked'
    check (status in ('booked', 'seated', 'completed', 'no_show', 'cancelled')),
  source text not null default 'staff'
    check (source in ('staff', 'phone', 'web', 'walk_in')),
  note text check (note is null or length(btrim(note)) <= 200),
  token text not null,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  seated_at timestamptz,
  closed_at timestamptz,
  unique (tenant_id, id),
  unique (token),
  foreign key (tenant_id, branch_id) references public.branches (tenant_id, id) on delete restrict,
  foreign key (tenant_id, table_id) references public.dining_tables (tenant_id, id) on delete set null,
  constraint reservations_token_check check (token ~ '^[0-9a-f]{32}$')
);

create index if not exists reservations_day_idx
  on public.reservations (tenant_id, branch_id, reserved_for, status);

create index if not exists reservations_table_idx
  on public.reservations (tenant_id, table_id, reserved_for)
  where table_id is not null;

create trigger reservations_updated_at before update on public.reservations
  for each row execute function public.set_updated_at();

create table if not exists public.waitlist_entries (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  branch_id uuid not null,
  customer_name text not null check (length(btrim(customer_name)) between 1 and 60),
  customer_phone text check (customer_phone is null or length(btrim(customer_phone)) between 7 and 20),
  party_size smallint not null check (party_size between 1 and 99),
  status text not null default 'waiting'
    check (status in ('waiting', 'called', 'seated', 'left', 'cancelled')),
  quoted_minutes smallint check (quoted_minutes is null or quoted_minutes between 0 and 240),
  token text not null,
  note text check (note is null or length(btrim(note)) <= 200),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  called_at timestamptz,
  closed_at timestamptz,
  unique (tenant_id, id),
  unique (token),
  foreign key (tenant_id, branch_id) references public.branches (tenant_id, id) on delete restrict,
  constraint waitlist_token_check check (token ~ '^[0-9a-f]{32}$')
);

create index if not exists waitlist_open_idx
  on public.waitlist_entries (tenant_id, branch_id, status, created_at);

create trigger waitlist_entries_updated_at before update on public.waitlist_entries
  for each row execute function public.set_updated_at();

alter table public.reservations enable row level security;
alter table public.waitlist_entries enable row level security;

drop policy if exists reservations_staff on public.reservations;
create policy reservations_staff on public.reservations for all
  using (tenant_id = public.auth_tenant_id() and public.auth_role() in ('owner', 'manager', 'cashier', 'waiter'))
  with check (tenant_id = public.auth_tenant_id() and public.auth_role() in ('owner', 'manager', 'cashier', 'waiter'));

drop policy if exists waitlist_staff on public.waitlist_entries;
create policy waitlist_staff on public.waitlist_entries for all
  using (tenant_id = public.auth_tenant_id() and public.auth_role() in ('owner', 'manager', 'cashier', 'waiter'))
  with check (tenant_id = public.auth_tenant_id() and public.auth_role() in ('owner', 'manager', 'cashier', 'waiter'));

create or replace function public.reservation_table_free(
  p_tenant uuid,
  p_table uuid,
  p_start timestamptz,
  p_minutes integer,
  p_ignore uuid default null
) returns boolean
language sql stable security definer set search_path = public as $$
  select not exists (
    select 1 from public.reservations r
    where r.tenant_id = p_tenant
      and r.table_id = p_table
      and r.status in ('booked', 'seated')
      and (p_ignore is null or r.id <> p_ignore)
      and r.reserved_for < p_start + make_interval(mins => greatest(15, p_minutes))
      and p_start < r.reserved_for + make_interval(mins => r.duration_minutes)
  );
$$;

create or replace function public.reservation_create(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_tenant uuid := (p ->> 'tenant_id')::uuid;
  v_branch uuid := (p ->> 'branch_id')::uuid;
  v_table uuid := nullif(p ->> 'table_id', '')::uuid;
  v_start timestamptz := (p ->> 'reserved_for')::timestamptz;
  v_minutes integer := coalesce((p ->> 'duration_minutes')::integer, 90);
  v_row public.reservations;
begin
  if v_start is null then
    raise exception 'reserved_for required' using errcode = '22023';
  end if;

  if v_table is not null and not public.reservation_table_free(v_tenant, v_table, v_start, v_minutes) then
    raise exception 'table already booked' using errcode = '23505';
  end if;

  insert into public.reservations (
    tenant_id, branch_id, customer_name, customer_phone, party_size,
    reserved_for, duration_minutes, table_id, source, note, token, created_by
  ) values (
    v_tenant, v_branch,
    btrim(p ->> 'customer_name'),
    nullif(btrim(coalesce(p ->> 'customer_phone', '')), ''),
    coalesce((p ->> 'party_size')::smallint, 2),
    v_start,
    v_minutes,
    v_table,
    coalesce(nullif(p ->> 'source', ''), 'staff'),
    nullif(btrim(coalesce(p ->> 'note', '')), ''),
    replace(gen_random_uuid()::text, '-', ''),
    nullif(p ->> 'created_by', '')::uuid
  ) returning * into v_row;

  return jsonb_build_object('id', v_row.id, 'token', v_row.token);
end
$$;

create or replace function public.reservation_set_status(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_tenant uuid := (p ->> 'tenant_id')::uuid;
  v_id uuid := (p ->> 'id')::uuid;
  v_status text := coalesce(nullif(p ->> 'status', ''), 'booked');
  v_table uuid := nullif(p ->> 'table_id', '')::uuid;
  v_row public.reservations;
  v_session uuid;
begin
  select * into v_row from public.reservations
  where tenant_id = v_tenant and id = v_id for update;

  if v_row.id is null then
    raise exception 'reservation not found' using errcode = 'P0002';
  end if;
  if v_status not in ('booked', 'seated', 'completed', 'no_show', 'cancelled') then
    raise exception 'invalid status: %', v_status using errcode = '22023';
  end if;
  if v_status <> v_row.status and not (
    (v_row.status = 'booked' and v_status in ('seated', 'no_show', 'cancelled'))
    or (v_row.status = 'seated' and v_status in ('completed', 'cancelled'))
  ) then
    raise exception 'reservation already %', v_row.status using errcode = '22023';
  end if;

  v_table := coalesce(v_table, v_row.table_id);

  if v_status = 'seated' and v_table is not null
     and not public.reservation_table_free(v_tenant, v_table, v_row.reserved_for, v_row.duration_minutes, v_row.id) then
    raise exception 'table already booked' using errcode = '23505';
  end if;

  update public.reservations
  set status = v_status,
      table_id = case when v_status = 'seated' then v_table else table_id end,
      seated_at = case when v_status = 'seated' and seated_at is null then now() else seated_at end,
      closed_at = case when v_status in ('completed', 'no_show', 'cancelled') then now() else closed_at end,
      updated_at = now()
  where id = v_row.id
  returning * into v_row;

  if v_status = 'seated' and v_row.table_id is not null then
    v_session := public.table_session_open(jsonb_build_object(
      'tenant_id', v_row.tenant_id,
      'branch_id', v_row.branch_id,
      'table_id', v_row.table_id,
      'guest_count', v_row.party_size,
      'idle_minutes', v_row.duration_minutes
    ));
  end if;

  return jsonb_build_object('id', v_row.id, 'status', v_row.status, 'table_session_id', v_session);
end
$$;

create or replace function public.waitlist_add(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_tenant uuid := (p ->> 'tenant_id')::uuid;
  v_row public.waitlist_entries;
begin
  insert into public.waitlist_entries (
    tenant_id, branch_id, customer_name, customer_phone, party_size, quoted_minutes, note, token
  ) values (
    v_tenant,
    (p ->> 'branch_id')::uuid,
    btrim(p ->> 'customer_name'),
    nullif(btrim(coalesce(p ->> 'customer_phone', '')), ''),
    coalesce((p ->> 'party_size')::smallint, 2),
    (p ->> 'quoted_minutes')::smallint,
    nullif(btrim(coalesce(p ->> 'note', '')), ''),
    replace(gen_random_uuid()::text, '-', '')
  ) returning * into v_row;

  return jsonb_build_object('id', v_row.id, 'token', v_row.token);
end
$$;

create or replace function public.waitlist_set_status(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_tenant uuid := (p ->> 'tenant_id')::uuid;
  v_id uuid := (p ->> 'id')::uuid;
  v_status text := coalesce(nullif(p ->> 'status', ''), 'waiting');
  v_row public.waitlist_entries;
  v_quoted smallint := nullif(p ->> 'quoted_minutes', '')::smallint;
begin
  if v_status not in ('waiting', 'called', 'seated', 'left', 'cancelled') then
    raise exception 'invalid status: %', v_status using errcode = '22023';
  end if;

  update public.waitlist_entries
  set status = v_status,
      quoted_minutes = coalesce(v_quoted, quoted_minutes),
      called_at = case when v_status = 'called' and called_at is null then now() else called_at end,
      closed_at = case when v_status in ('seated', 'left', 'cancelled') then now() else closed_at end,
      updated_at = now()
  where tenant_id = v_tenant and id = v_id
  returning * into v_row;

  if v_row.id is null then
    raise exception 'waitlist entry not found' using errcode = 'P0002';
  end if;

  return jsonb_build_object('id', v_row.id, 'status', v_row.status);
end
$$;

create or replace function public.reservation_by_token(p_token text) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'id', r.id,
    'customer_name', r.customer_name,
    'party_size', r.party_size,
    'reserved_for', r.reserved_for,
    'status', r.status,
    'table_code', t.code,
    'restaurant', tn.name
  )
  from public.reservations r
  join public.tenants tn on tn.id = r.tenant_id
  left join public.dining_tables t on t.tenant_id = r.tenant_id and t.id = r.table_id
  where r.token = p_token;
$$;

create or replace function public.reservation_cancel_by_token(p_token text) returns boolean
language plpgsql security definer set search_path = public as $$
declare
  v_row public.reservations;
begin
  select * into v_row from public.reservations where token = p_token for update;
  if v_row.id is null then return false; end if;
  if v_row.status <> 'booked' then return false; end if;

  update public.reservations
  set status = 'cancelled', closed_at = now(), updated_at = now()
  where id = v_row.id;

  return true;
end
$$;

revoke all on function public.reservation_create(jsonb) from public;
revoke all on function public.reservation_set_status(jsonb) from public;
revoke all on function public.waitlist_add(jsonb) from public;
revoke all on function public.waitlist_set_status(jsonb) from public;
grant execute on function public.reservation_create(jsonb) to authenticated, service_role;
grant execute on function public.reservation_set_status(jsonb) to authenticated, service_role;
grant execute on function public.waitlist_add(jsonb) to authenticated, service_role;
grant execute on function public.waitlist_set_status(jsonb) to authenticated, service_role;
grant execute on function public.reservation_table_free(uuid, uuid, timestamptz, integer, uuid) to authenticated, service_role;
grant execute on function public.reservation_by_token(text) to authenticated, anon, service_role;
grant execute on function public.reservation_cancel_by_token(text) to authenticated, anon, service_role;
