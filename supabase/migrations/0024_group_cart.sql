-- 0024_group_cart.sql
-- Phase 39: group cart (ek table, kai phone) + guest-wise split ke liye labels.
--
-- Guest apni marzi ka item "shared cart" mein daalta hai; koi bhi guest "Send" dabaye to
-- sab lines ek hi order mein kitchen jati hain — har line par us ka guest label rehta hai.
-- Isi label se baad mein bill guest ke hisaab se bant sakta hai.

do $$
begin
  if to_regclass('public.table_sessions') is null then
    raise exception '0023_sessions.sql pehle chalayein — table_sessions mojood nahi'
      using hint = 'Migrations tarteeb se chalayein (0001 → 0024).';
  end if;
  if to_regclass('public.order_items') is null then
    raise exception '0004_orders.sql pehle chalayein — order_items mojood nahi';
  end if;
end
$$;

alter table public.order_items add column if not exists guest_label text;

alter table public.order_items drop constraint if exists order_items_guest_label_check;
alter table public.order_items
  add constraint order_items_guest_label_check
  check (guest_label is null or length(btrim(guest_label)) between 1 and 24);

create table if not exists public.table_cart_lines (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  branch_id uuid not null,
  table_session_id uuid not null,
  guest_session_id uuid not null,
  guest_label text not null,
  menu_item_id uuid not null,
  name text not null,
  unit_price_minor bigint not null check (unit_price_minor >= 0),
  quantity_milli integer not null check (quantity_milli between 250 and 50_000),
  note text not null default '' check (length(btrim(note)) <= 120),
  course_no smallint not null default 1 check (course_no between 1 and 9),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, id),
  unique (tenant_id, table_session_id, guest_session_id, menu_item_id, note, course_no),
  foreign key (tenant_id, branch_id) references public.branches (tenant_id, id) on delete restrict,
  foreign key (tenant_id, table_session_id)
    references public.table_sessions (tenant_id, id) on delete cascade
);

create index if not exists table_cart_lines_session_idx
  on public.table_cart_lines (tenant_id, table_session_id, created_at);

create trigger table_cart_lines_updated_at before update on public.table_cart_lines
  for each row execute function public.set_updated_at();

alter table public.table_cart_lines enable row level security;

drop policy if exists table_cart_lines_staff on public.table_cart_lines;
create policy table_cart_lines_staff on public.table_cart_lines for select
  using (tenant_id = public.auth_tenant_id() and public.auth_role() in ('owner', 'manager', 'cashier', 'waiter'));

create or replace function public.cart_add(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_session uuid := (p ->> 'table_session_id')::uuid;
  v_guest uuid := (p ->> 'guest_session_id')::uuid;
  v_item uuid := (p ->> 'menu_item_id')::uuid;
  v_qty integer := coalesce((p ->> 'quantity_milli')::integer, 1000);
  v_course smallint := coalesce((p ->> 'course_no')::smallint, 1);
  v_note text := btrim(coalesce(p ->> 'note', ''));
  v_s public.table_sessions;
  v_g public.guest_sessions;
  v_row public.table_cart_lines;
begin
  select * into v_s from public.table_sessions where id = v_session;
  if v_s.id is null then
    raise exception 'session not found' using errcode = 'P0002';
  end if;
  if v_s.status <> 'open' or v_s.expires_at < now() then
    raise exception 'session closed' using errcode = '22023';
  end if;

  select * into v_g from public.guest_sessions
  where id = v_guest and table_session_id = v_session and revoked_at is null;
  if v_g.id is null then
    raise exception 'guest not found' using errcode = 'P0002';
  end if;

  insert into public.table_cart_lines (
    tenant_id, branch_id, table_session_id, guest_session_id, guest_label,
    menu_item_id, name, unit_price_minor, quantity_milli, note, course_no
  )
  select
    v_s.tenant_id, v_s.branch_id, v_s.id, v_g.id, v_g.label,
    m.id, m.name, m.base_price_minor, v_qty, v_note, v_course
  from public.menu_items m
  where m.tenant_id = v_s.tenant_id and m.id = v_item and m.is_available
  on conflict (tenant_id, table_session_id, guest_session_id, menu_item_id, note, course_no)
  do update set quantity_milli = least(50_000, public.table_cart_lines.quantity_milli + excluded.quantity_milli)
  returning * into v_row;

  if v_row.id is null then
    raise exception 'item not available' using errcode = 'P0002';
  end if;

  update public.table_sessions set last_activity_at = now() where id = v_s.id;

  return jsonb_build_object('id', v_row.id, 'quantity_milli', v_row.quantity_milli);
end
$$;

create or replace function public.cart_remove(p jsonb) returns boolean
language plpgsql security definer set search_path = public as $$
declare
  v_session uuid := (p ->> 'table_session_id')::uuid;
  v_guest uuid := nullif(p ->> 'guest_session_id', '')::uuid;
  v_line uuid := nullif(p ->> 'line_id', '')::uuid;
  v_item uuid := nullif(p ->> 'menu_item_id', '')::uuid;
  v_qty integer := coalesce((p ->> 'quantity_milli')::integer, 0);
  v_row public.table_cart_lines;
begin
  if v_line is not null then
    delete from public.table_cart_lines
    where tenant_id = (select tenant_id from public.table_sessions where id = v_session)
      and id = v_line and table_session_id = v_session
    returning * into v_row;
    return v_row.id is not null;
  end if;

  if v_item is null then return false; end if;

  select * into v_row from public.table_cart_lines
  where table_session_id = v_session and menu_item_id = v_item
    and (v_guest is null or guest_session_id = v_guest)
  order by created_at limit 1;

  if v_row.id is null then return false; end if;

  if v_qty > 0 and v_row.quantity_milli > v_qty then
    update public.table_cart_lines set quantity_milli = quantity_milli - v_qty where id = v_row.id;
  else
    delete from public.table_cart_lines where id = v_row.id;
  end if;

  return true;
end
$$;

create or replace function public.cart_clear(p jsonb) returns integer
language plpgsql security definer set search_path = public as $$
declare
  v_session uuid := (p ->> 'table_session_id')::uuid;
  v_count integer;
begin
  with gone as (
    delete from public.table_cart_lines where table_session_id = v_session returning id
  )
  select count(*) into v_count from gone;
  return v_count;
end
$$;

create or replace function public.cart_list(p jsonb) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(
    jsonb_build_object(
      'id', c.id,
      'guest_label', c.guest_label,
      'menu_item_id', c.menu_item_id,
      'name', c.name,
      'unit_price_minor', c.unit_price_minor,
      'quantity_milli', c.quantity_milli,
      'note', c.note,
      'course_no', c.course_no
    ) order by c.created_at
  ), '[]'::jsonb)
  from public.table_cart_lines c
  where c.table_session_id = (p ->> 'table_session_id')::uuid;
$$;

revoke all on function public.cart_add(jsonb) from public;
revoke all on function public.cart_remove(jsonb) from public;
revoke all on function public.cart_clear(jsonb) from public;
revoke all on function public.cart_list(jsonb) from public;
grant execute on function public.cart_add(jsonb) to authenticated, anon, service_role;
grant execute on function public.cart_remove(jsonb) to authenticated, anon, service_role;
grant execute on function public.cart_clear(jsonb) to authenticated, anon, service_role;
grant execute on function public.cart_list(jsonb) to authenticated, anon, service_role;
