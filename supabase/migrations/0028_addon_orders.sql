-- 0028_addon_orders.sql
-- Phase 43: bill ke baad add-on order (dusra round).
--
-- Mehman khana kha kar bill de chuka hai, phir chai ya dessert mangta hai. Us waqt
-- purana bill chhedna nahi — naya order usi table par banta hai, purane settled bill
-- se jur jata hai (`addon_of`), aur cashier sirf naye round ka paisa leta hai.
--
-- Shartein database mein:
--   * pichla order (aakhri, voided nahi) poora **settled** ho (paid - refunded >= total)
--   * add-on order usi table aur usi branch par ho
--   * round khud barhta hai (1 → 2 → 3), koi bhi number nahi likh sakta

do $$
begin
  if to_regclass('public.orders') is null then
    raise exception '0004_orders.sql pehle chalayein — orders mojood nahi'
      using hint = 'Migrations tarteeb se chalayein (0001 → 0028).';
  end if;
  if to_regclass('public.table_sessions') is null then
    raise exception '0023_sessions.sql pehle chalayein — table_sessions mojood nahi'
      using hint = 'Migrations tarteeb se chalayein (0001 → 0028).';
  end if;
end
$$;

-- ---------- 1. columns ----------
alter table public.orders add column if not exists addon_of uuid;
alter table public.orders add column if not exists addon_round smallint not null default 1;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'orders_addon_round_check') then
    alter table public.orders
      add constraint orders_addon_round_check check (addon_round between 1 and 99);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'orders_addon_self_check') then
    alter table public.orders
      add constraint orders_addon_self_check check (addon_of is null or addon_of <> id);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'orders_addon_fk') then
    alter table public.orders
      add constraint orders_addon_fk foreign key (tenant_id, addon_of)
      references public.orders (tenant_id, id) on delete set null;
  end if;
end
$$;

create index if not exists orders_addon_idx
  on public.orders (tenant_id, addon_of)
  where addon_of is not null;

create index if not exists orders_round_idx
  on public.orders (tenant_id, table_id, created_at desc)
  where table_id is not null;

-- ---------- 2. settled? ----------
create or replace function public.order_is_settled(p_tenant uuid, p_order uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((
    select o.status <> 'voided'
       and public.refundable_amount(o.id) >= o.total_minor
    from public.orders o
    where o.tenant_id = p_tenant and o.id = p_order
  ), false);
$$;

-- ---------- 3. naya round kholna ----------
create or replace function public.order_addon_open(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_tenant uuid := (p ->> 'tenant_id')::uuid;
  v_branch uuid := (p ->> 'branch_id')::uuid;
  v_table uuid := (p ->> 'table_id')::uuid;
  v_parent public.orders;
  v_session uuid;
  v_opened boolean := false;
begin
  if not exists (
    select 1 from public.dining_tables
    where tenant_id = v_tenant and id = v_table and branch_id = v_branch and is_active
  ) then
    raise exception 'table not found' using errcode = 'P0002';
  end if;

  select * into v_parent
  from public.orders
  where tenant_id = v_tenant and branch_id = v_branch and table_id = v_table
    and status <> 'voided'
  order by created_at desc
  limit 1;

  if v_parent.id is null then
    raise exception 'there is no previous order on this table' using errcode = '23514';
  end if;

  if not public.order_is_settled(v_tenant, v_parent.id) then
    raise exception 'the last order on this table is not settled yet' using errcode = '23514';
  end if;

  select id into v_session
  from public.table_sessions
  where tenant_id = v_tenant and table_id = v_table and status = 'open'
  limit 1;

  if v_session is null then
    v_session := public.table_session_open(jsonb_build_object(
      'tenant_id', v_tenant,
      'branch_id', v_branch,
      'table_id', v_table,
      'guest_count', coalesce((p ->> 'guest_count')::smallint, 2),
      'idle_minutes', coalesce((p ->> 'idle_minutes')::integer, 90)
    ));
    v_opened := true;
  end if;

  return jsonb_build_object(
    'parent_order_id', v_parent.id,
    'parent_order_number', v_parent.order_number,
    'round', least(v_parent.addon_round + 1, 99),
    'table_session_id', v_session,
    'opened_session', v_opened
  );
end
$$;

-- ---------- 4. naye order ko purane se jorna ----------
create or replace function public.order_addon_link(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_tenant uuid := (p ->> 'tenant_id')::uuid;
  v_child public.orders;
  v_parent public.orders;
  v_round smallint;
begin
  select * into v_child from public.orders
  where tenant_id = v_tenant and id = (p ->> 'order_id')::uuid
  for update;

  if v_child.id is null then
    raise exception 'order not found' using errcode = 'P0002';
  end if;

  select * into v_parent from public.orders
  where tenant_id = v_tenant and id = (p ->> 'parent_order_id')::uuid
  for update;

  if v_parent.id is null then
    raise exception 'parent order not found' using errcode = 'P0002';
  end if;

  if v_child.id = v_parent.id then
    raise exception 'an order cannot be its own add-on' using errcode = '22023';
  end if;

  if v_child.addon_of is not null then
    raise exception 'this order is already an add-on' using errcode = '22023';
  end if;

  if v_child.branch_id <> v_parent.branch_id or v_child.table_id is distinct from v_parent.table_id then
    raise exception 'an add-on must be on the same table' using errcode = '23514';
  end if;

  if not public.order_is_settled(v_tenant, v_parent.id) then
    raise exception 'the previous round is not settled yet' using errcode = '23514';
  end if;

  v_round := least(v_parent.addon_round + 1, 99);

  update public.orders
  set addon_of = v_parent.id,
      addon_round = v_round
  where id = v_child.id;

  return jsonb_build_object(
    'order_id', v_child.id,
    'addon_of', v_parent.id,
    'addon_round', v_round
  );
end
$$;

-- ---------- 5. table ka poora safar (rounds) ----------
create or replace function public.table_rounds(p_tenant uuid, p_table uuid, p_limit integer default 12)
returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'order_id', o.id,
    'order_number', o.order_number,
    'status', o.status,
    'total_minor', o.total_minor,
    'addon_of', o.addon_of,
    'addon_round', o.addon_round,
    'settled', public.order_is_settled(p_tenant, o.id),
    'created_at', o.created_at
  ) order by o.created_at), '[]'::jsonb)
  from (
    select * from public.orders
    where tenant_id = p_tenant and table_id = p_table and status <> 'voided'
    order by created_at desc
    limit greatest(1, least(coalesce(p_limit, 12), 50))
  ) o;
$$;

revoke all on function public.order_addon_open(jsonb) from public;
revoke all on function public.order_addon_link(jsonb) from public;

grant execute on function public.order_addon_open(jsonb) to authenticated, anon, service_role;
grant execute on function public.order_addon_link(jsonb) to authenticated, service_role;
grant execute on function public.order_is_settled(uuid, uuid) to authenticated, anon, service_role;
grant execute on function public.table_rounds(uuid, uuid, integer) to authenticated, service_role;
