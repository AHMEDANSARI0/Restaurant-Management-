-- Phase 2: kitchen display, order status history and 86 (out-of-stock) control.

-- ---------- 86 control ----------
alter table public.menu_items
  add column unavailable_reason text,
  add column unavailable_until timestamptz;

create or replace view public.pos_menu as
select
  c.id as category_id,
  c.name as category_name,
  c.name_ur as category_name_ur,
  c.sort_order as category_sort,
  i.id as item_id,
  i.name as item_name,
  i.name_ur as item_name_ur,
  i.sku,
  i.base_price_minor,
  i.is_weighed,
  i.is_available,
  i.sort_order as item_sort,
  t.id as tax_rate_id,
  t.name as tax_name,
  t.rate_bps as tax_rate_bps,
  t.is_inclusive as tax_inclusive,
  i.tenant_id,
  i.category_id as menu_category_id,
  i.unavailable_reason,
  i.unavailable_until
from public.menu_categories c
join public.menu_items i
  on i.category_id = c.id and i.tenant_id = c.tenant_id and i.is_active
left join public.tax_rates t
  on t.id = i.tax_rate_id and t.tenant_id = i.tenant_id and t.is_active
where c.is_active;

-- ---------- kitchen stations ----------
create table public.kds_stations (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  branch_id uuid not null,
  name text not null,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, id),
  unique (tenant_id, branch_id, name),
  foreign key (tenant_id, branch_id)
    references public.branches (tenant_id, id) on delete cascade
);

create table public.kds_station_categories (
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  station_id uuid not null,
  category_id uuid not null,
  primary key (station_id, category_id),
  foreign key (tenant_id, station_id)
    references public.kds_stations (tenant_id, id) on delete cascade,
  foreign key (tenant_id, category_id)
    references public.menu_categories (tenant_id, id) on delete cascade
);

create index kds_stations_branch_idx on public.kds_stations (tenant_id, branch_id) where is_active;

create trigger kds_stations_updated_at before update on public.kds_stations
  for each row execute function public.set_updated_at();

-- ---------- order status history (append-only) ----------
create table public.order_status_events (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  order_id uuid not null,
  from_status text,
  to_status text not null,
  reason text,
  changed_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  unique (tenant_id, id),
  foreign key (tenant_id, order_id)
    references public.orders (tenant_id, id) on delete cascade
);

create index order_status_events_order_idx on public.order_status_events (tenant_id, order_id, created_at);

alter table public.kds_stations enable row level security;
alter table public.kds_station_categories enable row level security;
alter table public.order_status_events enable row level security;

create policy kds_stations_all on public.kds_stations for all
  using (tenant_id = public.auth_tenant_id())
  with check (tenant_id = public.auth_tenant_id());

create policy kds_station_categories_all on public.kds_station_categories for all
  using (tenant_id = public.auth_tenant_id())
  with check (tenant_id = public.auth_tenant_id());

create policy order_status_events_select on public.order_status_events for select
  using (tenant_id = public.auth_tenant_id());

create policy order_status_events_insert on public.order_status_events for insert
  with check (tenant_id = public.auth_tenant_id());

-- history is immutable
create or replace rule order_status_events_no_update as
  on update to public.order_status_events do instead nothing;
create or replace rule order_status_events_no_delete as
  on delete to public.order_status_events do instead nothing;

-- ---------- status logging trigger ----------
create or replace function public.log_order_status_change() returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    insert into public.order_status_events (tenant_id, order_id, from_status, to_status, changed_by)
    values (new.tenant_id, new.id, null, new.status, new.created_by);
    return new;
  end if;

  if new.status is distinct from old.status then
    insert into public.order_status_events (tenant_id, order_id, from_status, to_status, reason, changed_by)
    values (
      new.tenant_id,
      new.id,
      old.status,
      new.status,
      nullif(current_setting('app.status_reason', true), ''),
      nullif(current_setting('app.status_changed_by', true), '')::uuid
    );
  end if;

  return new;
end;
$$;

create trigger orders_status_history_insert after insert on public.orders
  for each row execute function public.log_order_status_change();

create trigger orders_status_history_update after update of status on public.orders
  for each row execute function public.log_order_status_change();

-- ---------- guarded status transition ----------
create or replace function public.transition_order_status(
  p_order uuid,
  p_to text,
  p_changed_by uuid default null,
  p_reason text default null
) returns table (order_id uuid, status text)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_order public.orders;
  v_allowed text[];
begin
  select * into v_order from public.orders where id = p_order for update;
  if not found then
    raise exception 'order % not found', p_order using errcode = 'P0002';
  end if;

  v_allowed := case v_order.status
    when 'open' then array['sent_to_kitchen', 'voided']
    when 'sent_to_kitchen' then array['ready', 'voided']
    when 'ready' then array['served', 'voided']
    when 'served' then array['completed', 'voided']
    else array[]::text[]
  end;

  if not (p_to = any (v_allowed)) then
    raise exception 'cannot move order % from % to %', p_order, v_order.status, p_to
      using errcode = '22023';
  end if;

  perform set_config('app.status_reason', coalesce(p_reason, ''), true);
  perform set_config('app.status_changed_by', coalesce(p_changed_by::text, ''), true);

  update public.orders
    set status = p_to
    where id = p_order;

  perform set_config('app.status_reason', '', true);
  perform set_config('app.status_changed_by', '', true);

  return query select p_order, p_to;
end;
$$;

revoke all on function public.transition_order_status(uuid, text, uuid, text) from public;
grant execute on function public.transition_order_status(uuid, text, uuid, text) to service_role;

-- ---------- kitchen ticket queue ----------
create or replace view public.kds_tickets as
select
  o.id as order_id,
  o.tenant_id,
  o.branch_id,
  o.order_number,
  o.business_date,
  o.status,
  o.order_type,
  o.table_label,
  o.notes,
  o.created_at,
  o.updated_at,
  count(oi.id) as line_count,
  sum(oi.quantity_milli) as quantity_milli
from public.orders o
join public.order_items oi on oi.order_id = o.id and oi.tenant_id = o.tenant_id
where o.status in ('sent_to_kitchen', 'ready')
group by o.id;

comment on view public.kds_tickets is
  'Open kitchen tickets. Read through the service role with an explicit tenant and branch filter.';
