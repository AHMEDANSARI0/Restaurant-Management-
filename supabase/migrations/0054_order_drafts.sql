-- 0054_order_drafts.sql
-- Phase 51 (M2) — server-side working order (draft), versioning, locks aur line-event history.
--
-- Design (master prompt §6.1):
--   * Working order **pehle tap se server par** hota hai: `order_drafts` + `order_draft_lines`.
--     `orders` table (jo sent/billed order hai) ko chhua nahi gaya — expand-and-contract.
--   * `row_version` har change par barhta hai. Save `draft_save_guard` se guzarta hai: expected version
--     match na kare to 409 (silent overwrite kabhi nahi).
--   * Lock lease: ek waqt par ek device. Lease khatam ho to dusra device le sakta hai.
--   * `order_line_events` append-only hai (update/delete par trigger error) — undo/redo aur audit isi se.
--   * Draft delete = soft (status `abandoned` + `archived_at`); kuch bhi silently gayab nahi hota.
--   * Stale drafts `draft_archive_stale()` se archive hote hain, delete nahi.

-- ---------- 0. preflight ----------
do $$
begin
  if to_regclass('public.orders') is null then
    raise exception '0004_orders.sql pehle chalayein — orders table mojood nahi';
  end if;
  if to_regclass('public.profiles') is null then
    raise exception '0001_foundation.sql pehle chalayein — profiles table mojood nahi';
  end if;
end
$$;

-- ---------- 1. order_drafts ----------
create table if not exists public.order_drafts (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  branch_id uuid not null,
  business_date date not null default current_date,
  status text not null default 'draft'
    check (status in ('draft', 'held', 'converted', 'abandoned')),
  order_type text not null default 'dine_in'
    check (order_type in ('dine_in', 'takeaway', 'delivery', 'pickup')),
  table_id uuid references public.dining_tables (id) on delete set null,
  table_label text,
  customer_name text,
  customer_phone text,
  notes text,
  label text,
  device_id text,
  created_by uuid references public.profiles (id) on delete set null,
  row_version integer not null default 1 check (row_version > 0),
  lock_token uuid,
  lock_expires_at timestamptz,
  converted_order_id uuid references public.orders (id) on delete set null,
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, id),
  foreign key (tenant_id, branch_id) references public.branches (tenant_id, id) on delete restrict
);

create index if not exists order_drafts_open_idx
  on public.order_drafts (tenant_id, branch_id, status, updated_at desc);

-- ---------- 2. lines ----------
create table if not exists public.order_draft_lines (
  id uuid primary key default gen_random_uuid(),
  draft_id uuid not null references public.order_drafts (id) on delete cascade,
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  seq integer not null default 1,
  item_id uuid,
  name text not null,
  unit_price_minor bigint not null default 0 check (unit_price_minor >= 0),
  quantity_milli integer not null default 1000 check (quantity_milli > 0),
  modifiers jsonb not null default '[]'::jsonb,
  notes text,
  course smallint,
  seat smallint,
  line_discount_minor bigint not null default 0 check (line_discount_minor >= 0),
  status text not null default 'active' check (status in ('active', 'voided')),
  void_reason text,
  void_by uuid references public.profiles (id) on delete set null,
  void_manager_pin boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, id)
);

create index if not exists order_draft_lines_draft_idx on public.order_draft_lines (draft_id, seq);

-- ---------- 3. append-only events ----------
create table if not exists public.order_line_events (
  id bigserial primary key,
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  draft_id uuid not null references public.order_drafts (id) on delete cascade,
  line_id uuid,
  event text not null check (
    event in (
      'draft_created', 'draft_held', 'draft_recalled', 'draft_archived', 'draft_abandoned',
      'line_added', 'line_qty_changed', 'line_removed', 'line_voided', 'line_discount_changed',
      'line_moved', 'order_converted', 'undo', 'redo'
    )
  ),
  payload jsonb not null default '{}'::jsonb,
  actor uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists order_line_events_draft_idx on public.order_line_events (draft_id, id);

create or replace function public.order_line_events_immutable()
returns trigger
language plpgsql
as $$
begin
  raise exception 'order_line_events append-only hai — % mana hai', tg_op
    using errcode = '23514';
end;
$$;

drop trigger if exists order_line_events_no_change on public.order_line_events;
create trigger order_line_events_no_change
  before update or delete on public.order_line_events
  for each row execute function public.order_line_events_immutable();

-- ---------- 4. save guard (row_version) ----------
create or replace function public.draft_save_guard(p_draft uuid, p_expected_version integer)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_current integer;
begin
  select row_version into v_current
    from public.order_drafts
   where id = p_draft
   for update;

  if v_current is null then
    raise exception 'draft nahi mila' using errcode = 'P0002';
  end if;

  if p_expected_version is not null and p_expected_version <> v_current then
    raise exception 'draft version conflict (expected %, actual %)', p_expected_version, v_current
      using errcode = '40001';
  end if;

  update public.order_drafts
     set row_version = v_current + 1,
         updated_at = now()
   where id = p_draft;

  return v_current + 1;
end;
$$;

-- ---------- 5. lock lease ----------
create or replace function public.draft_lock(
  p_draft uuid,
  p_device text,
  p_lease_seconds integer default 120
)
returns table (acquired boolean, holder_device text, expires_at timestamptz)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.order_drafts;
begin
  select * into v_row from public.order_drafts where id = p_draft for update;
  if v_row.id is null then
    raise exception 'draft nahi mila' using errcode = 'P0002';
  end if;

  if v_row.lock_expires_at is not null
     and v_row.lock_expires_at > now()
     and v_row.device_id is distinct from p_device then
    return query select false, v_row.device_id, v_row.lock_expires_at;
    return;
  end if;

  update public.order_drafts
     set device_id = p_device,
         lock_token = gen_random_uuid(),
         lock_expires_at = now() + make_interval(secs => greatest(p_lease_seconds, 30))
   where id = p_draft;

  return query
    select true, p_device, now() + make_interval(secs => greatest(p_lease_seconds, 30));
end;
$$;

-- ---------- 6. line void (reason lazmi) ----------
create or replace function public.draft_void_line(
  p_draft uuid,
  p_line uuid,
  p_reason text,
  p_actor uuid,
  p_manager_pin boolean default false
)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_status text;
  v_reason text := btrim(coalesce(p_reason, ''));
  v_version integer;
begin
  if length(v_reason) < 3 then
    raise exception 'void ke liye reason likhna zaroori hai' using errcode = '22023';
  end if;

  select status into v_status from public.order_draft_lines where id = p_line and draft_id = p_draft;
  if v_status is null then
    raise exception 'line nahi mili' using errcode = 'P0002';
  end if;
  if v_status = 'voided' then
    raise exception 'line pehle hi void hai' using errcode = '23505';
  end if;

  update public.order_draft_lines
     set status = 'voided',
         void_reason = v_reason,
         void_by = p_actor,
         void_manager_pin = coalesce(p_manager_pin, false),
         updated_at = now()
   where id = p_line;

  insert into public.order_line_events (tenant_id, draft_id, line_id, event, payload, actor)
  select tenant_id, draft_id, id, 'line_voided',
         jsonb_build_object('reason', v_reason, 'managerPin', coalesce(p_manager_pin, false)),
         p_actor
    from public.order_draft_lines
   where id = p_line;

  v_version := public.draft_save_guard(p_draft, null);
  return v_version;
end;
$$;

-- ---------- 7. archive stale drafts ----------
create or replace function public.draft_archive_stale(p_tenant uuid, p_hours integer default 24)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count integer;
begin
  with stale as (
    update public.order_drafts
       set status = 'abandoned',
           archived_at = now()
     where tenant_id = p_tenant
       and status in ('draft', 'held')
       and updated_at < now() - make_interval(hours => greatest(p_hours, 1))
    returning id
  )
  select count(*) into v_count from stale;

  insert into public.order_line_events (tenant_id, draft_id, event, payload)
  select p_tenant, id, 'draft_archived', jsonb_build_object('hours', p_hours)
    from public.order_drafts
   where tenant_id = p_tenant and archived_at is not null
     and archived_at > now() - interval '10 seconds';

  return v_count;
end;
$$;

-- ---------- 8. RLS ----------
alter table public.order_drafts enable row level security;
alter table public.order_draft_lines enable row level security;
alter table public.order_line_events enable row level security;

drop policy if exists order_drafts_select on public.order_drafts;
create policy order_drafts_select on public.order_drafts for select
  using (tenant_id = public.auth_tenant_id() or public.is_platform_admin());

drop policy if exists order_draft_lines_select on public.order_draft_lines;
create policy order_draft_lines_select on public.order_draft_lines for select
  using (tenant_id = public.auth_tenant_id() or public.is_platform_admin());

drop policy if exists order_line_events_select on public.order_line_events;
create policy order_line_events_select on public.order_line_events for select
  using (tenant_id = public.auth_tenant_id() or public.is_platform_admin());

-- Writes: koi policy nahi => sirf service role (server routes). POS client seedha DB nahi chhoota.

-- ---------- 9. verification ----------
do $$
declare
  v_trigger boolean;
begin
  select exists (
    select 1 from pg_trigger
     where tgname = 'order_line_events_no_change'
       and tgrelid = 'public.order_line_events'::regclass
  ) into v_trigger;

  if not v_trigger then
    raise exception '0054: line-events ka immutability trigger nahi bana';
  end if;
end
$$;
