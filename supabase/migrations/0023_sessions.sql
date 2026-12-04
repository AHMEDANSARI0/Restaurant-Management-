-- 0023_sessions.sql
-- Phase 38: dine-in table session + guest session + service requests.
--
-- Table session = server ki taraf se khuli hui ek "baithe hue logon ki baithak".
-- Guest session = ek phone ka order karne ka haq, usi baithak se bandha hua.
-- Session band = QR link band. Risk signals par order pehle waiter ki tasdeeq mangta hai.

do $$
begin
  if to_regclass('public.dining_tables') is null then
    raise exception '0018_tables.sql pehle chalayein — dining_tables mojood nahi'
      using hint = 'Migrations tarteeb se chalayein (0001 → 0023).';
  end if;
  if to_regclass('public.orders') is null then
    raise exception '0004_orders.sql pehle chalayein — orders mojood nahi';
  end if;
end
$$;

create table if not exists public.table_sessions (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  branch_id uuid not null,
  table_id uuid not null,
  status text not null default 'open' check (status in ('open', 'closed')),
  guest_count smallint not null default 1 check (guest_count between 0 and 99),
  opened_by uuid,
  opened_at timestamptz not null default now(),
  last_activity_at timestamptz not null default now(),
  expires_at timestamptz not null,
  closed_at timestamptz,
  close_reason text check (close_reason is null or close_reason in ('paid', 'staff', 'idle', 'merged')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, id),
  foreign key (tenant_id, branch_id) references public.branches (tenant_id, id) on delete restrict,
  foreign key (tenant_id, table_id) references public.dining_tables (tenant_id, id) on delete restrict
);

create unique index if not exists table_sessions_one_open_idx
  on public.table_sessions (tenant_id, table_id)
  where status = 'open';

create index if not exists table_sessions_board_idx
  on public.table_sessions (tenant_id, branch_id, status, opened_at desc);

create trigger table_sessions_updated_at before update on public.table_sessions
  for each row execute function public.set_updated_at();

create table if not exists public.guest_sessions (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  branch_id uuid not null,
  table_session_id uuid not null,
  label text not null,
  device_hash text,
  token text not null,
  created_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  revoked_at timestamptz,
  unique (tenant_id, id),
  unique (token),
  foreign key (tenant_id, table_session_id)
    references public.table_sessions (tenant_id, id) on delete cascade,
  constraint guest_sessions_token_check check (token ~ '^[0-9a-f]{32}$'),
  constraint guest_sessions_label_check check (length(btrim(label)) between 1 and 24)
);

create index if not exists guest_sessions_session_idx
  on public.guest_sessions (tenant_id, table_session_id)
  where revoked_at is null;

create index if not exists guest_sessions_device_idx
  on public.guest_sessions (tenant_id, table_session_id, device_hash)
  where device_hash is not null;

create table if not exists public.service_requests (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  branch_id uuid not null,
  table_id uuid not null,
  table_session_id uuid,
  guest_session_id uuid,
  kind text not null check (kind in ('water', 'cutlery', 'clean', 'complaint', 'bill', 'other')),
  note text check (note is null or length(btrim(note)) <= 200),
  status text not null default 'open' check (status in ('open', 'done')),
  created_at timestamptz not null default now(),
  resolved_at timestamptz,
  resolved_by uuid,
  unique (tenant_id, id),
  foreign key (tenant_id, branch_id) references public.branches (tenant_id, id) on delete restrict,
  foreign key (tenant_id, table_id) references public.dining_tables (tenant_id, id) on delete restrict,
  foreign key (tenant_id, table_session_id)
    references public.table_sessions (tenant_id, id) on delete set null
);

create index if not exists service_requests_open_idx
  on public.service_requests (tenant_id, branch_id, status, created_at);

alter table public.orders add column if not exists table_session_id uuid;
alter table public.orders add column if not exists needs_confirmation boolean not null default false;

alter table public.orders drop constraint if exists orders_table_session_fk;
alter table public.orders
  add constraint orders_table_session_fk foreign key (tenant_id, table_session_id)
  references public.table_sessions (tenant_id, id) on delete set null;

create index if not exists orders_table_session_idx
  on public.orders (tenant_id, table_session_id)
  where table_session_id is not null;

create index if not exists orders_needs_confirmation_idx
  on public.orders (tenant_id, branch_id, needs_confirmation)
  where needs_confirmation;

alter table public.table_sessions enable row level security;
alter table public.guest_sessions enable row level security;
alter table public.service_requests enable row level security;

drop policy if exists table_sessions_staff on public.table_sessions;
create policy table_sessions_staff on public.table_sessions for all
  using (tenant_id = public.auth_tenant_id() and public.auth_role() in ('owner', 'manager', 'cashier', 'waiter'))
  with check (tenant_id = public.auth_tenant_id() and public.auth_role() in ('owner', 'manager', 'cashier', 'waiter'));

drop policy if exists guest_sessions_staff on public.guest_sessions;
create policy guest_sessions_staff on public.guest_sessions for select
  using (tenant_id = public.auth_tenant_id() and public.auth_role() in ('owner', 'manager', 'cashier', 'waiter'));

drop policy if exists service_requests_staff on public.service_requests;
create policy service_requests_staff on public.service_requests for all
  using (tenant_id = public.auth_tenant_id() and public.auth_role() in ('owner', 'manager', 'cashier', 'waiter'))
  with check (tenant_id = public.auth_tenant_id() and public.auth_role() in ('owner', 'manager', 'cashier', 'waiter'));

create or replace function public.table_session_open(p jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_tenant uuid := (p ->> 'tenant_id')::uuid;
  v_branch uuid := (p ->> 'branch_id')::uuid;
  v_table uuid := (p ->> 'table_id')::uuid;
  v_guests smallint := coalesce((p ->> 'guest_count')::smallint, 1);
  v_idle integer := coalesce((p ->> 'idle_minutes')::integer, 90);
  v_id uuid;
begin
  if not exists (
    select 1 from public.dining_tables
    where tenant_id = v_tenant and id = v_table and branch_id = v_branch and is_active
  ) then
    raise exception 'table not found' using errcode = 'P0002';
  end if;

  select id into v_id from public.table_sessions
  where tenant_id = v_tenant and table_id = v_table and status = 'open';

  if v_id is not null then
    update public.table_sessions
    set last_activity_at = now(),
        expires_at = now() + make_interval(mins => greatest(5, v_idle)),
        guest_count = greatest(guest_count, v_guests)
    where id = v_id;
    return v_id;
  end if;

  insert into public.table_sessions (
    tenant_id, branch_id, table_id, guest_count, opened_by, expires_at
  ) values (
    v_tenant, v_branch, v_table, greatest(1, v_guests), nullif(p ->> 'opened_by', '')::uuid,
    now() + make_interval(mins => greatest(5, v_idle))
  ) returning id into v_id;

  return v_id;
end
$$;

create or replace function public.table_session_close(p jsonb) returns integer
language plpgsql security definer set search_path = public as $$
declare
  v_tenant uuid := (p ->> 'tenant_id')::uuid;
  v_table uuid := nullif(p ->> 'table_id', '')::uuid;
  v_session uuid := nullif(p ->> 'session_id', '')::uuid;
  v_reason text := coalesce(nullif(p ->> 'reason', ''), 'staff');
  v_count integer := 0;
begin
  if v_reason not in ('paid', 'staff', 'idle', 'merged') then
    raise exception 'invalid reason: %', v_reason using errcode = '22023';
  end if;

  with closed as (
    update public.table_sessions
    set status = 'closed', closed_at = now(), close_reason = v_reason
    where tenant_id = v_tenant
      and status = 'open'
      and (v_session is null or id = v_session)
      and (v_table is null or table_id = v_table)
    returning id
  )
  select count(*) into v_count from closed;

  update public.guest_sessions g
  set revoked_at = now()
  where g.tenant_id = v_tenant and g.revoked_at is null
    and exists (
      select 1 from public.table_sessions s
      where s.tenant_id = g.tenant_id and s.id = g.table_session_id
        and s.status = 'closed' and v_reason = s.close_reason
    );

  return v_count;
end
$$;

create or replace function public.guest_session_join(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_session uuid := (p ->> 'table_session_id')::uuid;
  v_device text := nullif(p ->> 'device_hash', '');
  v_row public.guest_sessions;
  v_next integer;
  v_s public.table_sessions;
begin
  select * into v_s from public.table_sessions where id = v_session for update;

  if v_s.id is null then
    raise exception 'session not found' using errcode = 'P0002';
  end if;
  if v_s.status <> 'open' then
    raise exception 'session closed' using errcode = '22023';
  end if;
  if v_s.expires_at < now() then
    update public.table_sessions set status = 'closed', closed_at = now(), close_reason = 'idle'
    where id = v_s.id;
    raise exception 'session expired' using errcode = '22023';
  end if;

  if v_device is not null then
    select * into v_row from public.guest_sessions
    where tenant_id = v_s.tenant_id and table_session_id = v_s.id
      and device_hash = v_device and revoked_at is null
    order by created_at limit 1;

    if v_row.id is not null then
      update public.guest_sessions set last_seen_at = now() where id = v_row.id;
      update public.table_sessions set last_activity_at = now() where id = v_s.id;
      return jsonb_build_object('guest_session_id', v_row.id, 'token', v_row.token, 'label', v_row.label);
    end if;
  end if;

  select coalesce(count(*), 0) + 1 into v_next
  from public.guest_sessions
  where tenant_id = v_s.tenant_id and table_session_id = v_s.id and revoked_at is null;

  insert into public.guest_sessions (
    tenant_id, branch_id, table_session_id, label, device_hash, token
  ) values (
    v_s.tenant_id, v_s.branch_id, v_s.id,
    'Guest ' || v_next, v_device, replace(gen_random_uuid()::text, '-', '')
  ) returning * into v_row;

  update public.table_sessions
  set last_activity_at = now(), guest_count = greatest(guest_count, v_next)
  where id = v_s.id;

  return jsonb_build_object('guest_session_id', v_row.id, 'token', v_row.token, 'label', v_row.label);
end
$$;

create or replace function public.guest_session_check(p_token text) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'guest_session_id', g.id,
    'label', g.label,
    'tenant_id', s.tenant_id,
    'branch_id', s.branch_id,
    'table_id', s.table_id,
    'table_session_id', s.id,
    'session_open', (s.status = 'open' and s.expires_at >= now() and g.revoked_at is null)
  )
  from public.guest_sessions g
  join public.table_sessions s on s.tenant_id = g.tenant_id and s.id = g.table_session_id
  where g.token = p_token;
$$;

create or replace function public.service_request_create(p jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_tenant uuid := (p ->> 'tenant_id')::uuid;
  v_table uuid := (p ->> 'table_id')::uuid;
  v_session uuid := nullif(p ->> 'table_session_id', '')::uuid;
  v_guest uuid := nullif(p ->> 'guest_session_id', '')::uuid;
  v_kind text := coalesce(nullif(p ->> 'kind', ''), 'other');
  v_id uuid;
begin
  if v_kind not in ('water', 'cutlery', 'clean', 'complaint', 'bill', 'other') then
    raise exception 'invalid kind: %', v_kind using errcode = '22023';
  end if;

  if not exists (
    select 1 from public.dining_tables where tenant_id = v_tenant and id = v_table
  ) then
    raise exception 'table not found' using errcode = 'P0002';
  end if;

  if exists (
    select 1 from public.service_requests
    where tenant_id = v_tenant and table_id = v_table and kind = v_kind and status = 'open'
      and created_at > now() - interval '2 minutes'
  ) then
    return null;
  end if;

  insert into public.service_requests (
    tenant_id, branch_id, table_id, table_session_id, guest_session_id, kind, note
  )
  select v_tenant, d.branch_id, v_table, v_session, v_guest, v_kind, nullif(p ->> 'note', '')
  from public.dining_tables d
  where d.tenant_id = v_tenant and d.id = v_table
  returning id into v_id;

  return v_id;
end
$$;

create or replace function public.service_request_resolve(p jsonb) returns boolean
language plpgsql security definer set search_path = public as $$
declare
  v_tenant uuid := (p ->> 'tenant_id')::uuid;
  v_id uuid := (p ->> 'id')::uuid;
begin
  update public.service_requests
  set status = 'done', resolved_at = now(), resolved_by = nullif(p ->> 'resolved_by', '')::uuid
  where tenant_id = v_tenant and id = v_id and status = 'open';

  return found;
end
$$;

create or replace function public.table_session_sweep(p jsonb) returns integer
language plpgsql security definer set search_path = public as $$
declare
  v_tenant uuid := (p ->> 'tenant_id')::uuid;
  v_count integer;
begin
  with swept as (
    update public.table_sessions
    set status = 'closed', closed_at = now(), close_reason = 'idle'
    where tenant_id = v_tenant and status = 'open' and expires_at < now()
    returning id
  )
  select count(*) into v_count from swept;

  update public.guest_sessions g
  set revoked_at = now()
  where g.tenant_id = v_tenant and g.revoked_at is null
    and exists (
      select 1 from public.table_sessions s
      where s.tenant_id = g.tenant_id and s.id = g.table_session_id and s.status = 'closed'
    );

  return v_count;
end
$$;

revoke all on function public.table_session_open(jsonb) from public;
revoke all on function public.table_session_close(jsonb) from public;
revoke all on function public.guest_session_join(jsonb) from public;
revoke all on function public.service_request_create(jsonb) from public;
revoke all on function public.service_request_resolve(jsonb) from public;
revoke all on function public.table_session_sweep(jsonb) from public;
grant execute on function public.table_session_open(jsonb) to authenticated, service_role;
grant execute on function public.table_session_close(jsonb) to authenticated, service_role;
grant execute on function public.guest_session_join(jsonb) to authenticated, anon, service_role;
grant execute on function public.guest_session_check(text) to authenticated, anon, service_role;
grant execute on function public.service_request_create(jsonb) to authenticated, anon, service_role;
grant execute on function public.service_request_resolve(jsonb) to authenticated, service_role;
grant execute on function public.table_session_sweep(jsonb) to authenticated, service_role;
