-- 0027_delivery_zones.sql
-- Phase 42: delivery zones, minimum order, delivery fee aur ETA.
--
-- Zone = "hum yahan tak deliver karte hain". Do shakl: circle (markaz + radius)
-- aur polygon (lat,lng ka band rasta). Distance haversine se, polygon ray-casting
-- se — PostGIS ki zaroorat nahi, is liye har Postgres (Supabase aur local) par
-- bilkul wahi nateeja aata hai.
--
-- Fee aur minimum ka faisla DATABASE karta hai: client jo bheje wo sirf tasdeeq
-- ke liye hai. Zone ke bahar order qabool nahi hota.

do $$
begin
  if to_regclass('public.orders') is null then
    raise exception '0004_orders.sql pehle chalayein — orders mojood nahi'
      using hint = 'Migrations tarteeb se chalayein (0001 → 0027).';
  end if;
end
$$;

-- ---------- 1. order par delivery ki tafseel ----------
alter table public.orders add column if not exists delivery_fee_minor bigint not null default 0;
alter table public.orders add column if not exists delivery_zone_id uuid;
alter table public.orders add column if not exists delivery_lat double precision;
alter table public.orders add column if not exists delivery_lng double precision;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'orders_delivery_fee_check'
  ) then
    alter table public.orders
      add constraint orders_delivery_fee_check check (delivery_fee_minor >= 0);
  end if;
end
$$;

create index if not exists orders_delivery_zone_idx
  on public.orders (tenant_id, delivery_zone_id)
  where delivery_zone_id is not null;

-- ---------- 2. zones ----------
create table if not exists public.delivery_zones (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  branch_id uuid not null,
  name text not null check (length(btrim(name)) between 2 and 60),
  kind text not null default 'circle' check (kind in ('circle', 'polygon')),
  center_lat double precision,
  center_lng double precision,
  radius_m integer,
  polygon jsonb,
  min_order_minor bigint not null default 0 check (min_order_minor >= 0),
  delivery_fee_minor bigint not null default 0 check (delivery_fee_minor >= 0),
  free_delivery_minor bigint check (free_delivery_minor is null or free_delivery_minor >= 0),
  eta_minutes smallint not null default 35 check (eta_minutes between 5 and 240),
  priority smallint not null default 0,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  unique (tenant_id, id),
  foreign key (tenant_id, branch_id) references public.branches (tenant_id, id) on delete restrict,
  constraint delivery_zone_shape check (
    (
      kind = 'circle'
      and center_lat between -90 and 90
      and center_lng between -180 and 180
      and radius_m between 100 and 50000
      and polygon is null
    )
    or (
      kind = 'polygon'
      and polygon is not null
      and jsonb_typeof(polygon) = 'array'
      and jsonb_array_length(polygon) between 3 and 40
      and center_lat is null
      and center_lng is null
      and radius_m is null
    )
  ),
  constraint delivery_zone_fee_check check (
    free_delivery_minor is null or free_delivery_minor >= min_order_minor
  )
);

create unique index if not exists delivery_zones_name_idx
  on public.delivery_zones (tenant_id, branch_id, lower(name))
  where deleted_at is null;

create index if not exists delivery_zones_branch_idx
  on public.delivery_zones (tenant_id, branch_id, is_active)
  where deleted_at is null;

create trigger delivery_zones_updated_at before update on public.delivery_zones
  for each row execute function public.set_updated_at();

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'orders_delivery_zone_fk'
  ) then
    alter table public.orders
      add constraint orders_delivery_zone_fk foreign key (tenant_id, delivery_zone_id)
      references public.delivery_zones (tenant_id, id) on delete set null;
  end if;
end
$$;

alter table public.delivery_zones enable row level security;

drop policy if exists delivery_zones_staff on public.delivery_zones;
create policy delivery_zones_staff on public.delivery_zones for all
  using (tenant_id = public.auth_tenant_id() and public.auth_role() in ('owner', 'manager', 'cashier'))
  with check (tenant_id = public.auth_tenant_id() and public.auth_role() in ('owner', 'manager', 'cashier'));

-- ---------- 3. hisaab ----------
create or replace function public.delivery_distance_m(
  p_lat1 double precision,
  p_lng1 double precision,
  p_lat2 double precision,
  p_lng2 double precision
) returns double precision
language sql immutable as $$
  select 6371000 * 2 * asin(
    sqrt(
      power(sin(radians(p_lat2 - p_lat1) / 2), 2)
      + cos(radians(p_lat1)) * cos(radians(p_lat2)) * power(sin(radians(p_lng2 - p_lng1) / 2), 2)
    )
  );
$$;

create or replace function public.delivery_in_polygon(
  p_lat double precision,
  p_lng double precision,
  p_polygon jsonb
) returns boolean
language plpgsql immutable as $$
declare
  v_count integer := jsonb_array_length(p_polygon);
  v_inside boolean := false;
  v_i integer := 0;
  v_j integer;
  v_lat_i double precision;
  v_lng_i double precision;
  v_lat_j double precision;
  v_lng_j double precision;
begin
  if v_count is null or v_count < 3 then
    return false;
  end if;

  v_j := v_count - 1;

  for v_i in 0..v_count - 1 loop
    v_lat_i := (p_polygon -> v_i ->> 0)::double precision;
    v_lng_i := (p_polygon -> v_i ->> 1)::double precision;
    v_lat_j := (p_polygon -> v_j ->> 0)::double precision;
    v_lng_j := (p_polygon -> v_j ->> 1)::double precision;

    if ((v_lng_i > p_lng) <> (v_lng_j > p_lng))
       and (p_lat < (v_lat_j - v_lat_i) * (p_lng - v_lng_i) / nullif(v_lng_j - v_lng_i, 0) + v_lat_i) then
      v_inside := not v_inside;
    end if;

    v_j := v_i;
  end loop;

  return v_inside;
end
$$;

create or replace function public.delivery_zone_quote(p jsonb) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_tenant uuid := (p ->> 'tenant_id')::uuid;
  v_branch uuid := (p ->> 'branch_id')::uuid;
  v_lat double precision := nullif(p ->> 'lat', '')::double precision;
  v_lng double precision := nullif(p ->> 'lng', '')::double precision;
  v_subtotal bigint := coalesce((p ->> 'subtotal_minor')::bigint, 0);
  v_row public.delivery_zones;
  v_distance double precision;
  v_fee bigint;
begin
  if v_lat is null or v_lng is null then
    raise exception 'location required' using errcode = '22023';
  end if;
  if v_lat < -90 or v_lat > 90 or v_lng < -180 or v_lng > 180 then
    raise exception 'location out of range' using errcode = '22023';
  end if;

  select * into v_row
  from public.delivery_zones z
  where z.tenant_id = v_tenant
    and z.branch_id = v_branch
    and z.is_active
    and z.deleted_at is null
    and case z.kind
      when 'circle' then public.delivery_distance_m(v_lat, v_lng, z.center_lat, z.center_lng) <= z.radius_m
      else public.delivery_in_polygon(v_lat, v_lng, z.polygon)
    end
  order by
    z.priority desc,
    case z.kind
      when 'circle' then public.delivery_distance_m(v_lat, v_lng, z.center_lat, z.center_lng)
      else 0
    end asc,
    z.delivery_fee_minor asc
  limit 1;

  if v_row.id is null then
    return jsonb_build_object('in_zone', false, 'subtotal_minor', v_subtotal);
  end if;

  if v_row.kind = 'circle' then
    v_distance := public.delivery_distance_m(v_lat, v_lng, v_row.center_lat, v_row.center_lng);
  end if;

  if v_row.free_delivery_minor is not null and v_subtotal >= v_row.free_delivery_minor then
    v_fee := 0;
  else
    v_fee := v_row.delivery_fee_minor;
  end if;

  return jsonb_build_object(
    'in_zone', true,
    'zone_id', v_row.id,
    'zone_name', v_row.name,
    'kind', v_row.kind,
    'fee_minor', v_fee,
    'list_fee_minor', v_row.delivery_fee_minor,
    'min_order_minor', v_row.min_order_minor,
    'meets_minimum', v_subtotal >= v_row.min_order_minor,
    'free_delivery_minor', v_row.free_delivery_minor,
    'eta_minutes', v_row.eta_minutes,
    'distance_m', case when v_distance is null then null else round(v_distance::numeric)::bigint end,
    'subtotal_minor', v_subtotal
  );
end
$$;

-- ---------- 4. zone likhna (admin) ----------
create or replace function public.delivery_zone_save(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_tenant uuid := (p ->> 'tenant_id')::uuid;
  v_id uuid := nullif(p ->> 'id', '')::uuid;
  v_kind text := coalesce(nullif(p ->> 'kind', ''), 'circle');
  v_row public.delivery_zones;
  v_polygon jsonb := case
    when coalesce(nullif(p ->> 'kind', ''), 'circle') = 'polygon' then p -> 'polygon'
    else null
  end;
begin
  if v_kind not in ('circle', 'polygon') then
    raise exception 'invalid zone kind: %', v_kind using errcode = '22023';
  end if;

  if v_id is null then
    insert into public.delivery_zones (
      tenant_id, branch_id, name, kind, center_lat, center_lng, radius_m, polygon,
      min_order_minor, delivery_fee_minor, free_delivery_minor, eta_minutes, priority, is_active
    ) values (
      v_tenant,
      (p ->> 'branch_id')::uuid,
      btrim(p ->> 'name'),
      v_kind,
      case when v_kind = 'circle' then (p ->> 'center_lat')::double precision else null end,
      case when v_kind = 'circle' then (p ->> 'center_lng')::double precision else null end,
      case when v_kind = 'circle' then (p ->> 'radius_m')::integer else null end,
      v_polygon,
      coalesce((p ->> 'min_order_minor')::bigint, 0),
      coalesce((p ->> 'delivery_fee_minor')::bigint, 0),
      nullif(p ->> 'free_delivery_minor', '')::bigint,
      coalesce((p ->> 'eta_minutes')::smallint, 35),
      coalesce((p ->> 'priority')::smallint, 0),
      coalesce((p ->> 'is_active')::boolean, true)
    ) returning * into v_row;
  else
    select * into v_row from public.delivery_zones
    where tenant_id = v_tenant and id = v_id and deleted_at is null
    for update;

    if v_row.id is null then
      raise exception 'zone not found' using errcode = 'P0002';
    end if;

    update public.delivery_zones
    set name = btrim(coalesce(nullif(p ->> 'name', ''), name)),
        kind = v_kind,
        center_lat = case when v_kind = 'circle' then (p ->> 'center_lat')::double precision else null end,
        center_lng = case when v_kind = 'circle' then (p ->> 'center_lng')::double precision else null end,
        radius_m = case when v_kind = 'circle' then (p ->> 'radius_m')::integer else null end,
        polygon = v_polygon,
        min_order_minor = coalesce((p ->> 'min_order_minor')::bigint, min_order_minor),
        delivery_fee_minor = coalesce((p ->> 'delivery_fee_minor')::bigint, delivery_fee_minor),
        free_delivery_minor = case
          when p ? 'free_delivery_minor' then nullif(p ->> 'free_delivery_minor', '')::bigint
          else free_delivery_minor
        end,
        eta_minutes = coalesce((p ->> 'eta_minutes')::smallint, eta_minutes),
        priority = coalesce((p ->> 'priority')::smallint, priority),
        is_active = coalesce((p ->> 'is_active')::boolean, is_active),
        updated_at = now()
    where id = v_row.id
    returning * into v_row;
  end if;

  return jsonb_build_object(
    'id', v_row.id,
    'kind', v_row.kind,
    'is_active', v_row.is_active,
    'delivery_fee_minor', v_row.delivery_fee_minor
  );
end
$$;

create or replace function public.delivery_zone_remove(p jsonb) returns boolean
language plpgsql security definer set search_path = public as $$
declare
  v_tenant uuid := (p ->> 'tenant_id')::uuid;
  v_row public.delivery_zones;
begin
  select * into v_row from public.delivery_zones
  where tenant_id = v_tenant and id = (p ->> 'id')::uuid and deleted_at is null
  for update;

  if v_row.id is null then
    raise exception 'zone not found' using errcode = 'P0002';
  end if;

  update public.delivery_zones
  set deleted_at = now(), is_active = false, updated_at = now()
  where id = v_row.id;

  return true;
end
$$;

-- ---------- 5. public order: delivery ki shartein ----------
create or replace function public.create_public_order(p_payload jsonb)
returns table (order_id uuid, order_number integer, public_token uuid, tenant_id uuid, branch_id uuid)
language plpgsql security definer set search_path = public
as $$
declare
  v_token uuid := nullif(p_payload ->> 'public_token', '')::uuid;
  v_branch record;
  v_payload jsonb;
  v_created record;
  v_public_token uuid := gen_random_uuid();
  v_name text := btrim(coalesce(p_payload ->> 'customer_name', ''));
  v_phone text := btrim(coalesce(p_payload ->> 'customer_phone', ''));
  v_type text := coalesce(p_payload ->> 'order_type', 'takeaway');
  v_table text := nullif(btrim(coalesce(p_payload ->> 'table_label', '')), '');
  v_address text := btrim(coalesce(p_payload ->> 'delivery_address', ''));
  v_landmark text := nullif(btrim(coalesce(p_payload ->> 'delivery_landmark', '')), '');
  v_lat double precision := nullif(p_payload ->> 'delivery_lat', '')::double precision;
  v_lng double precision := nullif(p_payload ->> 'delivery_lng', '')::double precision;
  v_quote jsonb;
  v_fee bigint := 0;
  v_zone uuid;
begin
  if v_token is null then
    raise exception 'public_token is required' using errcode = '22023';
  end if;

  select * into v_branch from public.branch_by_public_token(v_token);
  if not found then
    raise exception 'public link is invalid or inactive' using errcode = 'P0002';
  end if;

  if not v_branch.online_ordering_enabled then
    raise exception 'online ordering is turned off for this branch' using errcode = '23514';
  end if;

  if v_type not in ('dine_in', 'takeaway', 'pickup', 'delivery') then
    raise exception 'unknown order type %', v_type using errcode = '22023';
  end if;

  if length(v_phone) < 7 then
    raise exception 'a phone number is required for online orders' using errcode = '23514';
  end if;

  if v_name = '' then
    raise exception 'a name is required for online orders' using errcode = '23514';
  end if;

  if v_type = 'delivery' then
    if length(v_address) < 10 then
      raise exception 'a delivery address is required' using errcode = '23514';
    end if;
    if v_lat is null or v_lng is null then
      raise exception 'delivery location is required' using errcode = '23514';
    end if;

    v_quote := public.delivery_zone_quote(jsonb_build_object(
      'tenant_id', v_branch.tenant_id,
      'branch_id', v_branch.branch_id,
      'lat', v_lat,
      'lng', v_lng,
      'subtotal_minor', coalesce((p_payload ->> 'subtotal_minor')::bigint, 0)
    ));

    if not (v_quote ->> 'in_zone')::boolean then
      raise exception 'we do not deliver to this location' using errcode = '23514';
    end if;

    if not (v_quote ->> 'meets_minimum')::boolean then
      raise exception 'below the minimum order for this area' using errcode = '23514';
    end if;

    v_fee := (v_quote ->> 'fee_minor')::bigint;
    v_zone := (v_quote ->> 'zone_id')::uuid;

    if coalesce((p_payload ->> 'delivery_fee_minor')::bigint, -1) <> v_fee then
      raise exception 'delivery fee does not match this area' using errcode = '23514';
    end if;
  end if;

  v_payload := p_payload
    || jsonb_build_object(
      'tenant_id', v_branch.tenant_id,
      'branch_id', v_branch.branch_id,
      'source', 'qr',
      'status', coalesce(p_payload ->> 'status', 'sent_to_kitchen'),
      'customer_name', v_name,
      'customer_phone', v_phone,
      'order_type', v_type,
      'table_label', v_table,
      'delivery_address', case when v_type = 'delivery' then v_address else null end,
      'delivery_landmark', case when v_type = 'delivery' then v_landmark else null end,
      'delivery_fee_minor', v_fee
    );

  select c.* into v_created from public.create_order(v_payload) c;

  update public.orders
  set public_token = v_public_token,
      delivery_fee_minor = v_fee,
      delivery_zone_id = v_zone,
      delivery_lat = case when v_type = 'delivery' then v_lat else null end,
      delivery_lng = case when v_type = 'delivery' then v_lng else null end,
      delivery_address = case when v_type = 'delivery' then v_address else delivery_address end,
      delivery_landmark = case when v_type = 'delivery' then v_landmark else delivery_landmark end
  where id = v_created.order_id;

  return query select v_created.order_id, v_created.order_number, v_public_token,
    v_branch.tenant_id, v_branch.branch_id;
end
$$;

-- ---------- 6. halat par delivery ki tafseel ----------
create or replace function public.public_order_status(p_token uuid)
returns jsonb
language sql stable security definer set search_path = public
as $$
  select jsonb_build_object(
    'order_number', o.order_number,
    'status', o.status,
    'order_type', o.order_type,
    'table_label', o.table_label,
    'currency', o.currency,
    'currency_exponent', o.currency_exponent,
    'total_minor', o.total_minor,
    'delivery_fee_minor', o.delivery_fee_minor,
    'delivery_address', o.delivery_address,
    'eta_minutes', (
      select r.eta_minutes from public.delivery_runs r
      where r.tenant_id = o.tenant_id and r.order_id = o.id
      limit 1
    ),
    'placed_at', o.created_at,
    'branch_name', b.name,
    'tenant_name', t.name,
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
        'name', i.name,
        'quantity_milli', i.quantity_milli,
        'total_minor', i.total_minor
      ) order by i.line_no)
      from public.order_items i
      where i.order_id = o.id
    ), '[]'::jsonb)
  )
  from public.orders o
  join public.branches b on b.id = o.branch_id
  join public.tenants t on t.id = o.tenant_id
  where o.public_token = p_token;
$$;

revoke all on function public.delivery_zone_save(jsonb) from public;
revoke all on function public.delivery_zone_remove(jsonb) from public;
revoke all on function public.create_public_order(jsonb) from public;
revoke all on function public.public_order_status(uuid) from public;

grant execute on function public.delivery_zone_save(jsonb) to authenticated, service_role;
grant execute on function public.delivery_zone_remove(jsonb) to authenticated, service_role;
grant execute on function public.delivery_zone_quote(jsonb) to authenticated, anon, service_role;
grant execute on function public.create_public_order(jsonb) to service_role;
grant execute on function public.public_order_status(uuid) to service_role;
