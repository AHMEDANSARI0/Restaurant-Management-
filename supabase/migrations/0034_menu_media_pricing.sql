-- ============================================================
--  0034_menu_media_pricing.sql
--  Phase 46.1 — website ka schema foundation (prompt pack ke mutabiq):
--    1) Dish extras: description (en/ur), prep time, kitchen station,
--       featured, refill policy, sold-out tak, online visibility
--    2) Photos — square crop, multiple sizes (AVIF/WebP), alt en + ur
--    3) Variants (Half/Full) aur per-channel price (dine-in/takeaway/online)
--    4) Tags + allergens (structured codes) aur availability windows
--    5) Reviews — verified purchase, moderation, reply
--    6) Contact form ka inbox
--  Run order: setup.sql -> 0001 .. 0034 -> this file.
-- ============================================================

-- ---------- 1. menu_items ke naye columns ----------
alter table public.menu_items
  add column if not exists description_en text,
  add column if not exists description_ur text,
  add column if not exists prep_time_minutes integer,
  add column if not exists kds_station_id uuid,
  add column if not exists is_featured boolean not null default false,
  add column if not exists refill_policy text not null default 'none',
  add column if not exists refill_limit integer,
  add column if not exists refill_discount_percent integer,
  add column if not exists sold_out_until timestamptz,
  add column if not exists online_visible boolean not null default true,
  add column if not exists calories_kcal integer;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'menu_items_refill_policy_chk') then
    alter table public.menu_items add constraint menu_items_refill_policy_chk
      check (refill_policy in ('none', 'free_unlimited', 'free_limited', 'discounted'));
  end if;

  if not exists (select 1 from pg_constraint where conname = 'menu_items_refill_limit_chk') then
    alter table public.menu_items add constraint menu_items_refill_limit_chk
      check (refill_limit is null or refill_limit between 1 and 20);
  end if;

  if not exists (select 1 from pg_constraint where conname = 'menu_items_refill_discount_chk') then
    alter table public.menu_items add constraint menu_items_refill_discount_chk
      check (refill_discount_percent is null or refill_discount_percent between 1 and 100);
  end if;

  if not exists (select 1 from pg_constraint where conname = 'menu_items_prep_time_chk') then
    alter table public.menu_items add constraint menu_items_prep_time_chk
      check (prep_time_minutes is null or prep_time_minutes between 0 and 240);
  end if;

  if not exists (select 1 from pg_constraint where conname = 'menu_items_calories_chk') then
    alter table public.menu_items add constraint menu_items_calories_chk
      check (calories_kcal is null or calories_kcal between 0 and 5000);
  end if;

  if not exists (select 1 from pg_constraint where conname = 'menu_items_desc_en_chk') then
    alter table public.menu_items add constraint menu_items_desc_en_chk
      check (description_en is null or length(btrim(description_en)) between 1 and 400);
  end if;

  if not exists (select 1 from pg_constraint where conname = 'menu_items_desc_ur_chk') then
    alter table public.menu_items add constraint menu_items_desc_ur_chk
      check (description_ur is null or length(btrim(description_ur)) between 1 and 400);
  end if;

  if not exists (select 1 from pg_constraint where conname = 'menu_items_station_fk') then
    alter table public.menu_items add constraint menu_items_station_fk
      foreign key (tenant_id, kds_station_id)
      references public.kds_stations (tenant_id, id) on delete set null;
  end if;

  if not exists (select 1 from pg_constraint where conname = 'menu_items_refill_needs_limit') then
    alter table public.menu_items add constraint menu_items_refill_needs_limit
      check (refill_policy <> 'free_limited' or refill_limit is not null);
  end if;

  if not exists (select 1 from pg_constraint where conname = 'menu_items_refill_needs_discount') then
    alter table public.menu_items add constraint menu_items_refill_needs_discount
      check (refill_policy <> 'discounted' or refill_discount_percent is not null);
  end if;
end $$;

create index if not exists menu_items_featured_idx
  on public.menu_items (tenant_id, sort_order) where is_featured and is_active;

-- ---------- 2. photos ----------
create table if not exists public.menu_item_media (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  item_id uuid not null,
  path text not null check (length(btrim(path)) between 3 and 300),
  sizes jsonb not null default '{}'::jsonb check (jsonb_typeof(sizes) = 'object'),
  blur_hash text check (blur_hash is null or length(blur_hash) between 4 and 120),
  is_square boolean not null default true,
  alt_en text not null check (length(btrim(alt_en)) between 1 and 160),
  alt_ur text not null check (length(btrim(alt_ur)) between 1 and 160),
  position smallint not null default 0 check (position between 0 and 9),
  is_primary boolean not null default false,
  is_active boolean not null default true,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, id),
  constraint menu_item_media_item_fk foreign key (tenant_id, item_id)
    references public.menu_items (tenant_id, id) on delete cascade
);

create index if not exists menu_item_media_item_idx
  on public.menu_item_media (tenant_id, item_id, position) where is_active;

create unique index if not exists menu_item_media_primary_idx
  on public.menu_item_media (tenant_id, item_id) where is_primary and is_active;

drop trigger if exists menu_item_media_updated_at on public.menu_item_media;
create trigger menu_item_media_updated_at before update on public.menu_item_media
  for each row execute function public.set_updated_at();

-- ---------- 3. variants + channel price ----------
create table if not exists public.menu_item_variants (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  item_id uuid not null,
  name_en text not null check (length(btrim(name_en)) between 1 and 40),
  name_ur text check (name_ur is null or length(btrim(name_ur)) between 1 and 40),
  price_minor bigint not null check (price_minor >= 0),
  is_default boolean not null default false,
  sort_order smallint not null default 0 check (sort_order between 0 and 99),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, id),
  constraint menu_item_variants_item_fk foreign key (tenant_id, item_id)
    references public.menu_items (tenant_id, id) on delete cascade
);

create index if not exists menu_item_variants_item_idx
  on public.menu_item_variants (tenant_id, item_id, sort_order) where is_active;

create unique index if not exists menu_item_variants_default_idx
  on public.menu_item_variants (tenant_id, item_id) where is_default and is_active;

drop trigger if exists menu_item_variants_updated_at on public.menu_item_variants;
create trigger menu_item_variants_updated_at before update on public.menu_item_variants
  for each row execute function public.set_updated_at();

create table if not exists public.menu_item_channels (
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  item_id uuid not null,
  channel text not null check (channel in ('dine_in', 'takeaway', 'online', 'aggregator')),
  price_minor bigint not null check (price_minor >= 0),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (item_id, channel),
  constraint menu_item_channels_item_fk foreign key (tenant_id, item_id)
    references public.menu_items (tenant_id, id) on delete cascade
);

create index if not exists menu_item_channels_tenant_idx
  on public.menu_item_channels (tenant_id, channel) where is_active;

drop trigger if exists menu_item_channels_updated_at on public.menu_item_channels;
create trigger menu_item_channels_updated_at before update on public.menu_item_channels
  for each row execute function public.set_updated_at();

-- ---------- 4. tags + allergens + availability ----------
create table if not exists public.menu_item_tags (
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  item_id uuid not null,
  tag text not null check (tag in (
    'veg', 'vegan', 'spicy', 'new', 'chef_pick', 'popular', 'gluten_free', 'jain'
  )),
  primary key (item_id, tag),
  constraint menu_item_tags_item_fk foreign key (tenant_id, item_id)
    references public.menu_items (tenant_id, id) on delete cascade
);

create table if not exists public.menu_item_allergens (
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  item_id uuid not null,
  allergen text not null check (allergen in (
    'gluten', 'dairy', 'nuts', 'peanuts', 'egg', 'soy', 'shellfish', 'fish', 'sesame', 'mustard'
  )),
  primary key (item_id, allergen),
  constraint menu_item_allergens_item_fk foreign key (tenant_id, item_id)
    references public.menu_items (tenant_id, id) on delete cascade
);

create table if not exists public.menu_item_availability (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  item_id uuid not null,
  day_of_week smallint check (day_of_week between 0 and 6),
  start_time time not null,
  end_time time not null,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (tenant_id, id),
  constraint menu_item_availability_item_fk foreign key (tenant_id, item_id)
    references public.menu_items (tenant_id, id) on delete cascade,
  constraint menu_item_availability_window_chk check (start_time < end_time)
);

create index if not exists menu_item_availability_item_idx
  on public.menu_item_availability (tenant_id, item_id) where is_active;

-- ---------- 5. reviews ----------
create table if not exists public.item_reviews (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  item_id uuid,
  order_id uuid,
  source text not null default 'receipt' check (source in ('receipt', 'qr', 'website')),
  rating smallint not null check (rating between 1 and 5),
  body text check (body is null or length(btrim(body)) between 1 and 600),
  customer_name text check (customer_name is null or length(btrim(customer_name)) between 1 and 60),
  status text not null default 'pending' check (status in ('pending', 'approved', 'hidden')),
  reply text check (reply is null or length(btrim(reply)) between 1 and 600),
  moderated_by uuid references public.profiles (id) on delete set null,
  moderated_at timestamptz,
  created_at timestamptz not null default now(),
  unique (tenant_id, id),
  constraint item_reviews_item_fk foreign key (tenant_id, item_id)
    references public.menu_items (tenant_id, id) on delete set null,
  constraint item_reviews_order_fk foreign key (tenant_id, order_id)
    references public.orders (tenant_id, id) on delete set null
);

create unique index if not exists item_reviews_order_item_idx
  on public.item_reviews (tenant_id, order_id, item_id) where order_id is not null;

create index if not exists item_reviews_status_idx
  on public.item_reviews (tenant_id, status, created_at desc);

create index if not exists item_reviews_item_idx
  on public.item_reviews (tenant_id, item_id, status);

-- ---------- 6. contact inbox ----------
create table if not exists public.contact_messages (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  branch_id uuid,
  name text not null check (length(btrim(name)) between 2 and 80),
  phone text not null check (length(btrim(phone)) between 7 and 20),
  message text not null check (length(btrim(message)) between 5 and 1000),
  status text not null default 'new' check (status in ('new', 'handled', 'spam')),
  forwarded_to text check (forwarded_to is null or forwarded_to in ('whatsapp', 'email', 'none')),
  handled_by uuid references public.profiles (id) on delete set null,
  handled_at timestamptz,
  created_at timestamptz not null default now(),
  unique (tenant_id, id),
  constraint contact_messages_branch_fk foreign key (tenant_id, branch_id)
    references public.branches (tenant_id, id) on delete set null
);

create index if not exists contact_messages_status_idx
  on public.contact_messages (tenant_id, status, created_at desc);

-- ---------- 7. helpers ----------
create or replace function public.menu_item_effective_price(p_item uuid, p_channel text default 'dine_in')
returns bigint
language sql stable security definer set search_path = public as $$
  select coalesce(
    (select c.price_minor
     from public.menu_item_channels c
     where c.item_id = mi.id and c.tenant_id = mi.tenant_id
       and c.channel = case when p_channel in ('dine_in', 'takeaway', 'online', 'aggregator')
                            then p_channel else 'dine_in' end
       and c.is_active),
    (select v.price_minor
     from public.menu_item_variants v
     where v.item_id = mi.id and v.tenant_id = mi.tenant_id and v.is_default and v.is_active
     limit 1),
    mi.base_price_minor,
    0
  )
  from public.menu_items mi
  where mi.id = p_item;
$$;

create or replace function public.menu_item_refill(p_item uuid)
returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'policy', mi.refill_policy,
    'limit', mi.refill_limit,
    'discount_percent', mi.refill_discount_percent
  )
  from public.menu_items mi
  where mi.id = p_item;
$$;

create or replace function public.menu_item_available_now(p_item uuid, p_at timestamptz default now())
returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((
    select mi.is_active
       and mi.is_available
       and (mi.sold_out_until is null or mi.sold_out_until <= p_at)
       and (
         not exists (
           select 1 from public.menu_item_availability a
           where a.tenant_id = mi.tenant_id and a.item_id = mi.id and a.is_active
         )
         or exists (
           select 1 from public.menu_item_availability a
           where a.tenant_id = mi.tenant_id and a.item_id = mi.id and a.is_active
             and (a.day_of_week is null or a.day_of_week = extract(dow from p_at)::int)
             and p_at::time >= a.start_time
             and p_at::time < a.end_time
         )
       )
    from public.menu_items mi
    where mi.id = p_item
  ), false);
$$;

-- ---------- 8. admin RPCs — dish extras ----------
create or replace function public.menu_item_meta_save(p jsonb)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_tenant uuid := (p ->> 'tenant_id')::uuid;
  v_item uuid := (p ->> 'item_id')::uuid;
  v_desc_en text := nullif(btrim(coalesce(p ->> 'description_en', '')), '');
  v_desc_ur text := nullif(btrim(coalesce(p ->> 'description_ur', '')), '');
  v_prep integer := nullif(coalesce(p ->> 'prep_time_minutes', ''), '')::integer;
  v_station uuid := nullif(btrim(coalesce(p ->> 'kds_station_id', '')), '')::uuid;
  v_featured boolean := coalesce((p ->> 'is_featured')::boolean, false);
  v_policy text := coalesce(nullif(btrim(coalesce(p ->> 'refill_policy', '')), ''), 'none');
  v_limit integer := nullif(coalesce(p ->> 'refill_limit', ''), '')::integer;
  v_discount integer := nullif(coalesce(p ->> 'refill_discount_percent', ''), '')::integer;
  v_sold_out timestamptz := nullif(btrim(coalesce(p ->> 'sold_out_until', '')), '')::timestamptz;
  v_online boolean := coalesce((p ->> 'online_visible')::boolean, true);
  v_kcal integer := nullif(coalesce(p ->> 'calories_kcal', ''), '')::integer;
begin
  if not exists (select 1 from public.menu_items where id = v_item and tenant_id = v_tenant) then
    raise exception 'menu item not found' using errcode = 'P0002';
  end if;

  if v_policy not in ('none', 'free_unlimited', 'free_limited', 'discounted') then
    raise exception 'refill policy is not valid' using errcode = '22023';
  end if;

  if v_policy = 'free_limited' and v_limit is null then
    raise exception 'refill limit is required for limited refills' using errcode = '22023';
  end if;

  if v_policy = 'discounted' and v_discount is null then
    raise exception 'refill discount percent is required for discounted refills' using errcode = '22023';
  end if;

  if v_station is not null
     and not exists (select 1 from public.kds_stations where id = v_station and tenant_id = v_tenant) then
    raise exception 'kitchen station not found' using errcode = 'P0002';
  end if;

  if v_prep is not null and (v_prep < 0 or v_prep > 240) then
    raise exception 'prep time must be between 0 and 240 minutes' using errcode = '22023';
  end if;

  if v_kcal is not null and (v_kcal < 0 or v_kcal > 5000) then
    raise exception 'calories must be between 0 and 5000' using errcode = '22023';
  end if;

  update public.menu_items
     set description_en = v_desc_en,
         description_ur = v_desc_ur,
         prep_time_minutes = v_prep,
         kds_station_id = v_station,
         is_featured = v_featured,
         refill_policy = v_policy,
         refill_limit = case when v_policy = 'free_limited' then v_limit else null end,
         refill_discount_percent = case when v_policy = 'discounted' then v_discount else null end,
         sold_out_until = v_sold_out,
         online_visible = v_online,
         calories_kcal = v_kcal
   where id = v_item and tenant_id = v_tenant;

  return jsonb_build_object(
    'item_id', v_item,
    'refill', public.menu_item_refill(v_item),
    'price_dine_in', public.menu_item_effective_price(v_item, 'dine_in'),
    'available_now', public.menu_item_available_now(v_item)
  );
end;
$$;

-- ---------- 9. admin RPCs — photos ----------
create or replace function public.menu_item_media_save(p jsonb)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_tenant uuid := (p ->> 'tenant_id')::uuid;
  v_item uuid := (p ->> 'item_id')::uuid;
  v_id uuid := nullif(btrim(coalesce(p ->> 'id', '')), '')::uuid;
  v_path text := btrim(coalesce(p ->> 'path', ''));
  v_sizes jsonb := coalesce(p -> 'sizes', '{}'::jsonb);
  v_blur text := nullif(btrim(coalesce(p ->> 'blur_hash', '')), '');
  v_alt_en text := btrim(coalesce(p ->> 'alt_en', ''));
  v_alt_ur text := btrim(coalesce(p ->> 'alt_ur', ''));
  v_position smallint := coalesce((p ->> 'position')::smallint, 0);
  v_primary boolean := coalesce((p ->> 'is_primary')::boolean, false);
  v_by uuid := nullif(btrim(coalesce(p ->> 'created_by', '')), '')::uuid;
  v_count integer;
begin
  if not exists (select 1 from public.menu_items where id = v_item and tenant_id = v_tenant) then
    raise exception 'menu item not found' using errcode = 'P0002';
  end if;

  if length(v_path) < 3 then
    raise exception 'photo path is required' using errcode = '22023';
  end if;

  if length(v_alt_en) < 1 or length(v_alt_ur) < 1 then
    raise exception 'alt text is required in both languages' using errcode = '22023';
  end if;

  if jsonb_typeof(v_sizes) <> 'object' then
    raise exception 'sizes must be an object' using errcode = '22023';
  end if;

  select count(*) into v_count
  from public.menu_item_media
  where tenant_id = v_tenant and item_id = v_item and is_active and id is distinct from v_id;

  if v_count >= 5 then
    raise exception 'a dish can have at most 5 photos' using errcode = '22023';
  end if;

  if v_primary then
    update public.menu_item_media
       set is_primary = false
     where tenant_id = v_tenant and item_id = v_item and is_primary;
  end if;

  if v_id is null then
    insert into public.menu_item_media
      (tenant_id, item_id, path, sizes, blur_hash, alt_en, alt_ur, position, is_primary, created_by)
    values
      (v_tenant, v_item, v_path, v_sizes, v_blur, v_alt_en, v_alt_ur, v_position, v_primary, v_by)
    returning id into v_id;
  else
    update public.menu_item_media
       set path = v_path,
           sizes = v_sizes,
           blur_hash = v_blur,
           alt_en = v_alt_en,
           alt_ur = v_alt_ur,
           position = v_position,
           is_primary = v_primary
     where id = v_id and tenant_id = v_tenant and item_id = v_item;

    if not found then
      raise exception 'photo not found' using errcode = 'P0002';
    end if;
  end if;

  return jsonb_build_object('id', v_id, 'item_id', v_item, 'is_primary', v_primary);
end;
$$;

create or replace function public.menu_item_media_remove(p jsonb)
returns boolean
language plpgsql security definer set search_path = public as $$
declare
  v_tenant uuid := (p ->> 'tenant_id')::uuid;
  v_id uuid := (p ->> 'id')::uuid;
begin
  update public.menu_item_media
     set is_active = false, is_primary = false
   where id = v_id and tenant_id = v_tenant;

  if not found then
    raise exception 'photo not found' using errcode = 'P0002';
  end if;

  return true;
end;
$$;

-- ---------- 10. admin RPCs — variants + channel prices ----------
create or replace function public.menu_item_variant_save(p jsonb)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_tenant uuid := (p ->> 'tenant_id')::uuid;
  v_item uuid := (p ->> 'item_id')::uuid;
  v_id uuid := nullif(btrim(coalesce(p ->> 'id', '')), '')::uuid;
  v_name text := btrim(coalesce(p ->> 'name_en', ''));
  v_name_ur text := nullif(btrim(coalesce(p ->> 'name_ur', '')), '');
  v_price bigint := coalesce((p ->> 'price_minor')::bigint, -1);
  v_default boolean := coalesce((p ->> 'is_default')::boolean, false);
  v_sort smallint := coalesce((p ->> 'sort_order')::smallint, 0);
begin
  if not exists (select 1 from public.menu_items where id = v_item and tenant_id = v_tenant) then
    raise exception 'menu item not found' using errcode = 'P0002';
  end if;

  if length(v_name) < 1 or length(v_name) > 40 then
    raise exception 'variant name is required (1-40 characters)' using errcode = '22023';
  end if;

  if v_price < 0 then
    raise exception 'variant price cannot be negative' using errcode = '22023';
  end if;

  if v_default then
    update public.menu_item_variants
       set is_default = false
     where tenant_id = v_tenant and item_id = v_item and is_default and id is distinct from v_id;
  end if;

  if v_id is null then
    insert into public.menu_item_variants
      (tenant_id, item_id, name_en, name_ur, price_minor, is_default, sort_order)
    values
      (v_tenant, v_item, v_name, v_name_ur, v_price, v_default, v_sort)
    returning id into v_id;
  else
    update public.menu_item_variants
       set name_en = v_name,
           name_ur = v_name_ur,
           price_minor = v_price,
           is_default = v_default,
           sort_order = v_sort,
           is_active = true
     where id = v_id and tenant_id = v_tenant and item_id = v_item;

    if not found then
      raise exception 'variant not found' using errcode = 'P0002';
    end if;
  end if;

  return jsonb_build_object(
    'id', v_id,
    'price_dine_in', public.menu_item_effective_price(v_item, 'dine_in')
  );
end;
$$;

create or replace function public.menu_item_variant_remove(p jsonb)
returns boolean
language plpgsql security definer set search_path = public as $$
declare
  v_tenant uuid := (p ->> 'tenant_id')::uuid;
  v_id uuid := (p ->> 'id')::uuid;
begin
  update public.menu_item_variants
     set is_active = false, is_default = false
   where id = v_id and tenant_id = v_tenant;

  if not found then
    raise exception 'variant not found' using errcode = 'P0002';
  end if;

  return true;
end;
$$;

create or replace function public.menu_item_channel_save(p jsonb)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_tenant uuid := (p ->> 'tenant_id')::uuid;
  v_item uuid := (p ->> 'item_id')::uuid;
  v_channel text := coalesce(nullif(btrim(coalesce(p ->> 'channel', '')), ''), 'online');
  v_price bigint := coalesce((p ->> 'price_minor')::bigint, -1);
  v_active boolean := coalesce((p ->> 'is_active')::boolean, true);
begin
  if not exists (select 1 from public.menu_items where id = v_item and tenant_id = v_tenant) then
    raise exception 'menu item not found' using errcode = 'P0002';
  end if;

  if v_channel not in ('dine_in', 'takeaway', 'online', 'aggregator') then
    raise exception 'channel is not valid' using errcode = '22023';
  end if;

  if v_price < 0 then
    raise exception 'channel price cannot be negative' using errcode = '22023';
  end if;

  insert into public.menu_item_channels (tenant_id, item_id, channel, price_minor, is_active)
  values (v_tenant, v_item, v_channel, v_price, v_active)
  on conflict (item_id, channel) do update
    set price_minor = excluded.price_minor,
        is_active = excluded.is_active;

  return jsonb_build_object(
    'item_id', v_item,
    'channel', v_channel,
    'price_minor', public.menu_item_effective_price(v_item, v_channel)
  );
end;
$$;

-- ---------- 11. admin RPCs — tags, allergens, availability ----------
create or replace function public.menu_item_tags_save(p jsonb)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_tenant uuid := (p ->> 'tenant_id')::uuid;
  v_item uuid := (p ->> 'item_id')::uuid;
  v_tags text[];
  v_allergens text[];
  v_bad text;
begin
  select coalesce(array_agg(distinct value), '{}')
    into v_tags
  from jsonb_array_elements_text(coalesce(p -> 'tags', '[]'::jsonb)) as value;

  select coalesce(array_agg(distinct value), '{}')
    into v_allergens
  from jsonb_array_elements_text(coalesce(p -> 'allergens', '[]'::jsonb)) as value;

  if not exists (select 1 from public.menu_items where id = v_item and tenant_id = v_tenant) then
    raise exception 'menu item not found' using errcode = 'P0002';
  end if;

  foreach v_bad in array v_tags loop
    if v_bad not in ('veg', 'vegan', 'spicy', 'new', 'chef_pick', 'popular', 'gluten_free', 'jain') then
      raise exception 'tag is not valid: %', v_bad using errcode = '22023';
    end if;
  end loop;

  foreach v_bad in array v_allergens loop
    if v_bad not in ('gluten', 'dairy', 'nuts', 'peanuts', 'egg', 'soy', 'shellfish', 'fish', 'sesame', 'mustard') then
      raise exception 'allergen is not valid: %', v_bad using errcode = '22023';
    end if;
  end loop;

  delete from public.menu_item_tags where tenant_id = v_tenant and item_id = v_item;
  delete from public.menu_item_allergens where tenant_id = v_tenant and item_id = v_item;

  insert into public.menu_item_tags (tenant_id, item_id, tag)
  select v_tenant, v_item, value from unnest(v_tags) as value;

  insert into public.menu_item_allergens (tenant_id, item_id, allergen)
  select v_tenant, v_item, value from unnest(v_allergens) as value;

  return jsonb_build_object('item_id', v_item, 'tags', v_tags, 'allergens', v_allergens);
end;
$$;

create or replace function public.menu_item_availability_save(p jsonb)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_tenant uuid := (p ->> 'tenant_id')::uuid;
  v_item uuid := (p ->> 'item_id')::uuid;
  v_id uuid := nullif(btrim(coalesce(p ->> 'id', '')), '')::uuid;
  v_day smallint := nullif(coalesce(p ->> 'day_of_week', ''), '')::smallint;
  v_start time := nullif(btrim(coalesce(p ->> 'start_time', '')), '')::time;
  v_end time := nullif(btrim(coalesce(p ->> 'end_time', '')), '')::time;
begin
  if not exists (select 1 from public.menu_items where id = v_item and tenant_id = v_tenant) then
    raise exception 'menu item not found' using errcode = 'P0002';
  end if;

  if v_start is null or v_end is null or v_start >= v_end then
    raise exception 'availability window needs start before end' using errcode = '22023';
  end if;

  if v_day is not null and (v_day < 0 or v_day > 6) then
    raise exception 'day of week must be between 0 and 6' using errcode = '22023';
  end if;

  if v_id is null then
    insert into public.menu_item_availability (tenant_id, item_id, day_of_week, start_time, end_time)
    values (v_tenant, v_item, v_day, v_start, v_end)
    returning id into v_id;
  else
    update public.menu_item_availability
       set day_of_week = v_day, start_time = v_start, end_time = v_end, is_active = true
     where id = v_id and tenant_id = v_tenant and item_id = v_item;

    if not found then
      raise exception 'availability window not found' using errcode = 'P0002';
    end if;
  end if;

  return jsonb_build_object('id', v_id, 'item_id', v_item);
end;
$$;

create or replace function public.menu_item_availability_remove(p jsonb)
returns boolean
language plpgsql security definer set search_path = public as $$
declare
  v_tenant uuid := (p ->> 'tenant_id')::uuid;
  v_id uuid := (p ->> 'id')::uuid;
begin
  update public.menu_item_availability
     set is_active = false
   where id = v_id and tenant_id = v_tenant;

  if not found then
    raise exception 'availability window not found' using errcode = 'P0002';
  end if;

  return true;
end;
$$;

-- ---------- 12. reviews ----------
create or replace function public.item_review_create(p jsonb)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_tenant uuid := (p ->> 'tenant_id')::uuid;
  v_item uuid := (p ->> 'item_id')::uuid;
  v_order uuid := nullif(btrim(coalesce(p ->> 'order_id', '')), '')::uuid;
  v_rating smallint := coalesce((p ->> 'rating')::smallint, 0);
  v_body text := nullif(btrim(coalesce(p ->> 'body', '')), '');
  v_name text := nullif(btrim(coalesce(p ->> 'customer_name', '')), '');
  v_source text := coalesce(nullif(btrim(coalesce(p ->> 'source', '')), ''), 'receipt');
  v_id uuid;
begin
  if v_rating < 1 or v_rating > 5 then
    raise exception 'rating must be between 1 and 5' using errcode = '22023';
  end if;

  if not exists (select 1 from public.menu_items where id = v_item and tenant_id = v_tenant) then
    raise exception 'menu item not found' using errcode = 'P0002';
  end if;

  if v_order is null then
    raise exception 'a verified order is required for a review' using errcode = '22023';
  end if;

  if not exists (
    select 1 from public.orders
    where id = v_order and tenant_id = v_tenant and status in ('served', 'completed')
  ) then
    raise exception 'order not found or not finished' using errcode = 'P0002';
  end if;

  if not exists (
    select 1 from public.order_items
    where order_id = v_order and tenant_id = v_tenant and menu_item_id = v_item
  ) then
    raise exception 'this item was not part of the order' using errcode = '22023';
  end if;

  if v_source not in ('receipt', 'qr', 'website') then
    raise exception 'review source is not valid' using errcode = '22023';
  end if;

  insert into public.item_reviews
    (tenant_id, item_id, order_id, source, rating, body, customer_name)
  values
    (v_tenant, v_item, v_order, v_source, v_rating, v_body, v_name)
  on conflict (tenant_id, order_id, item_id) where order_id is not null do update
    set rating = excluded.rating,
        body = coalesce(excluded.body, public.item_reviews.body),
        customer_name = coalesce(excluded.customer_name, public.item_reviews.customer_name),
        status = 'pending'
  returning id into v_id;

  return jsonb_build_object('id', v_id, 'status', 'pending');
end;
$$;

create or replace function public.item_review_moderate(p jsonb)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_tenant uuid := (p ->> 'tenant_id')::uuid;
  v_id uuid := (p ->> 'id')::uuid;
  v_status text := coalesce(nullif(btrim(coalesce(p ->> 'status', '')), ''), 'approved');
  v_reply text := nullif(btrim(coalesce(p ->> 'reply', '')), '');
  v_by uuid := nullif(btrim(coalesce(p ->> 'moderated_by', '')), '')::uuid;
begin
  if v_status not in ('approved', 'hidden', 'pending') then
    raise exception 'review status is not valid' using errcode = '22023';
  end if;

  update public.item_reviews
     set status = v_status,
         reply = coalesce(v_reply, reply),
         moderated_by = v_by,
         moderated_at = now()
   where id = v_id and tenant_id = v_tenant;

  if not found then
    raise exception 'review not found' using errcode = 'P0002';
  end if;

  return jsonb_build_object('id', v_id, 'status', v_status);
end;
$$;

create or replace function public.item_review_list(p jsonb)
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_tenant uuid := (p ->> 'tenant_id')::uuid;
  v_status text := nullif(btrim(coalesce(p ->> 'status', '')), '');
  v_limit int := least(greatest(coalesce((p ->> 'limit')::int, 50), 1), 200);
begin
  return coalesce((
    select jsonb_agg(row order by created_at desc)
    from (
      select jsonb_build_object(
        'id', r.id,
        'item_id', r.item_id,
        'item_name', mi.name,
        'rating', r.rating,
        'body', r.body,
        'customer_name', r.customer_name,
        'status', r.status,
        'reply', r.reply,
        'source', r.source,
        'created_at', r.created_at
      ) as row,
      r.created_at
      from public.item_reviews r
      left join public.menu_items mi on mi.id = r.item_id and mi.tenant_id = r.tenant_id
      where r.tenant_id = v_tenant
        and (v_status is null or r.status = v_status)
      order by r.created_at desc
      limit v_limit
    ) rows
  ), '[]'::jsonb);
end;
$$;

create or replace function public.item_rating_summary(p_item uuid)
returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'item_id', p_item,
    'count', count(*) filter (where status = 'approved'),
    'average', round(coalesce(avg(rating) filter (where status = 'approved'), 0)::numeric, 2),
    'published', count(*) filter (where status = 'approved') >= 5
  )
  from public.item_reviews
  where item_id = p_item;
$$;

-- ---------- 13. contact inbox ----------
create or replace function public.contact_message_create(p jsonb)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_tenant uuid := (p ->> 'tenant_id')::uuid;
  v_branch uuid := nullif(btrim(coalesce(p ->> 'branch_id', '')), '')::uuid;
  v_name text := btrim(coalesce(p ->> 'name', ''));
  v_phone text := regexp_replace(coalesce(p ->> 'phone', ''), '[^0-9+]', '', 'g');
  v_message text := btrim(coalesce(p ->> 'message', ''));
  v_id uuid;
begin
  if length(v_name) < 2 or length(v_name) > 80 then
    raise exception 'name is required (2-80 characters)' using errcode = '22023';
  end if;

  if length(v_phone) < 7 or length(v_phone) > 20 then
    raise exception 'phone is required (7-20 digits)' using errcode = '22023';
  end if;

  if length(v_message) < 5 or length(v_message) > 1000 then
    raise exception 'message is required (5-1000 characters)' using errcode = '22023';
  end if;

  if not exists (select 1 from public.tenants where id = v_tenant) then
    raise exception 'tenant not found' using errcode = 'P0002';
  end if;

  insert into public.contact_messages (tenant_id, branch_id, name, phone, message)
  values (v_tenant, v_branch, v_name, v_phone, v_message)
  returning id into v_id;

  return jsonb_build_object('id', v_id, 'status', 'new');
end;
$$;

create or replace function public.contact_message_list(p jsonb)
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_tenant uuid := (p ->> 'tenant_id')::uuid;
  v_status text := nullif(btrim(coalesce(p ->> 'status', '')), '');
  v_limit int := least(greatest(coalesce((p ->> 'limit')::int, 50), 1), 200);
begin
  return coalesce((
    select jsonb_agg(row order by created_at desc)
    from (
      select jsonb_build_object(
        'id', c.id,
        'name', c.name,
        'phone', c.phone,
        'message', c.message,
        'status', c.status,
        'forwarded_to', c.forwarded_to,
        'created_at', c.created_at
      ) as row,
      c.created_at
      from public.contact_messages c
      where c.tenant_id = v_tenant
        and (v_status is null or c.status = v_status)
      order by c.created_at desc
      limit v_limit
    ) rows
  ), '[]'::jsonb);
end;
$$;

create or replace function public.contact_message_handle(p jsonb)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_tenant uuid := (p ->> 'tenant_id')::uuid;
  v_id uuid := (p ->> 'id')::uuid;
  v_status text := coalesce(nullif(btrim(coalesce(p ->> 'status', '')), ''), 'handled');
  v_by uuid := nullif(btrim(coalesce(p ->> 'handled_by', '')), '')::uuid;
  v_forward text := nullif(btrim(coalesce(p ->> 'forwarded_to', '')), '');
begin
  if v_status not in ('new', 'handled', 'spam') then
    raise exception 'message status is not valid' using errcode = '22023';
  end if;

  if v_forward is not null and v_forward not in ('whatsapp', 'email', 'none') then
    raise exception 'forward target is not valid' using errcode = '22023';
  end if;

  update public.contact_messages
     set status = v_status,
         forwarded_to = coalesce(v_forward, forwarded_to),
         handled_by = v_by,
         handled_at = now()
   where id = v_id and tenant_id = v_tenant;

  if not found then
    raise exception 'message not found' using errcode = 'P0002';
  end if;

  return jsonb_build_object('id', v_id, 'status', v_status);
end;
$$;

-- ---------- 14. RLS + no delete ----------
alter table public.menu_item_media enable row level security;
alter table public.menu_item_variants enable row level security;
alter table public.menu_item_channels enable row level security;
alter table public.menu_item_tags enable row level security;
alter table public.menu_item_allergens enable row level security;
alter table public.menu_item_availability enable row level security;
alter table public.item_reviews enable row level security;
alter table public.contact_messages enable row level security;

drop policy if exists menu_item_media_all on public.menu_item_media;
create policy menu_item_media_all on public.menu_item_media for all
  using (tenant_id = public.auth_tenant_id())
  with check (tenant_id = public.auth_tenant_id());

drop policy if exists menu_item_variants_all on public.menu_item_variants;
create policy menu_item_variants_all on public.menu_item_variants for all
  using (tenant_id = public.auth_tenant_id())
  with check (tenant_id = public.auth_tenant_id());

drop policy if exists menu_item_channels_all on public.menu_item_channels;
create policy menu_item_channels_all on public.menu_item_channels for all
  using (tenant_id = public.auth_tenant_id())
  with check (tenant_id = public.auth_tenant_id());

drop policy if exists menu_item_tags_all on public.menu_item_tags;
create policy menu_item_tags_all on public.menu_item_tags for all
  using (tenant_id = public.auth_tenant_id())
  with check (tenant_id = public.auth_tenant_id());

drop policy if exists menu_item_allergens_all on public.menu_item_allergens;
create policy menu_item_allergens_all on public.menu_item_allergens for all
  using (tenant_id = public.auth_tenant_id())
  with check (tenant_id = public.auth_tenant_id());

drop policy if exists menu_item_availability_all on public.menu_item_availability;
create policy menu_item_availability_all on public.menu_item_availability for all
  using (tenant_id = public.auth_tenant_id())
  with check (tenant_id = public.auth_tenant_id());

drop policy if exists item_reviews_all on public.item_reviews;
create policy item_reviews_all on public.item_reviews for all
  using (tenant_id = public.auth_tenant_id())
  with check (tenant_id = public.auth_tenant_id());

drop policy if exists contact_messages_all on public.contact_messages;
create policy contact_messages_all on public.contact_messages for all
  using (tenant_id = public.auth_tenant_id())
  with check (tenant_id = public.auth_tenant_id());

drop rule if exists item_reviews_no_delete on public.item_reviews;
create rule item_reviews_no_delete as on delete to public.item_reviews do instead nothing;

drop rule if exists contact_messages_no_delete on public.contact_messages;
create rule contact_messages_no_delete as on delete to public.contact_messages do instead nothing;

-- ---------- 15. grants ----------
revoke all on function public.menu_item_meta_save(jsonb) from public;
revoke all on function public.menu_item_media_save(jsonb) from public;
revoke all on function public.menu_item_media_remove(jsonb) from public;
revoke all on function public.menu_item_variant_save(jsonb) from public;
revoke all on function public.menu_item_variant_remove(jsonb) from public;
revoke all on function public.menu_item_channel_save(jsonb) from public;
revoke all on function public.menu_item_tags_save(jsonb) from public;
revoke all on function public.menu_item_availability_save(jsonb) from public;
revoke all on function public.menu_item_availability_remove(jsonb) from public;
revoke all on function public.item_review_create(jsonb) from public;
revoke all on function public.item_review_moderate(jsonb) from public;
revoke all on function public.item_review_list(jsonb) from public;
revoke all on function public.contact_message_create(jsonb) from public;
revoke all on function public.contact_message_list(jsonb) from public;
revoke all on function public.contact_message_handle(jsonb) from public;

grant execute on function public.menu_item_meta_save(jsonb) to service_role;
grant execute on function public.menu_item_media_save(jsonb) to service_role;
grant execute on function public.menu_item_media_remove(jsonb) to service_role;
grant execute on function public.menu_item_variant_save(jsonb) to service_role;
grant execute on function public.menu_item_variant_remove(jsonb) to service_role;
grant execute on function public.menu_item_channel_save(jsonb) to service_role;
grant execute on function public.menu_item_tags_save(jsonb) to service_role;
grant execute on function public.menu_item_availability_save(jsonb) to service_role;
grant execute on function public.menu_item_availability_remove(jsonb) to service_role;
grant execute on function public.item_review_create(jsonb) to service_role;
grant execute on function public.item_review_moderate(jsonb) to service_role;
grant execute on function public.item_review_list(jsonb) to service_role;
grant execute on function public.contact_message_create(jsonb) to service_role;
grant execute on function public.contact_message_list(jsonb) to service_role;
grant execute on function public.contact_message_handle(jsonb) to service_role;

grant execute on function public.menu_item_effective_price(uuid, text) to authenticated, service_role;
grant execute on function public.menu_item_refill(uuid) to authenticated, service_role;
grant execute on function public.menu_item_available_now(uuid, timestamptz) to authenticated, service_role;
grant execute on function public.item_rating_summary(uuid) to authenticated, service_role;
