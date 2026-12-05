-- ============================================================
--  0047_menu_depth.sql
--  Phase 48.2 — dish ki poori tafseel, aik jagah: photo, half/full variants,
--  channel price (dine-in / takeaway / online), tags, allergens.
--
--  Masla: 0034 mein ye saari tables aur RPCs ban chuke thay magar **koi screen
--  unhein use nahi karti thi** (0 use). Is liye owner ke paas photo daalne,
--  half/full price rakhne ya delivery ka price alag karne ka koi raasta nahi tha.
--
--  Ye migration sirf **parhne** ka raasta deti hai (likhna 0034 ke RPCs se hota hai):
--    * menu_item_detail(tenant, item)  — aik call mein poora dish
--    * menu_item_photos_public(slug)    — website ke liye sirf photos (public read)
--    * menu-media bucket ka guard (agar storage schema mojood ho)
-- ============================================================

-- ---------- 1. dish detail (admin) ----------
create or replace function public.menu_item_detail(p jsonb)
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_tenant uuid := (p ->> 'tenant_id')::uuid;
  v_item uuid := (p ->> 'item_id')::uuid;
  v_row public.menu_items;
  v_json jsonb;
begin
  if v_tenant is null or v_item is null then
    raise exception 'tenant_id aur item_id zaroori hain' using errcode = '22023';
  end if;

  select * into v_row from public.menu_items
   where id = v_item and tenant_id = v_tenant;

  if v_row.id is null then
    raise exception 'menu item not found' using errcode = 'P0002';
  end if;

  select jsonb_build_object(
    'item', jsonb_build_object(
      'id', v_row.id,
      'name', v_row.name,
      'name_ur', v_row.name_ur,
      'sku', v_row.sku,
      'category_id', v_row.category_id,
      'base_price_minor', v_row.base_price_minor,
      'is_available', v_row.is_available,
      'is_active', v_row.is_active,
      'recipe_note', (to_jsonb(v_row) ->> 'recipe_note')
    ),
    'photos', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', m.id, 'path', m.path, 'sizes', m.sizes, 'blur_hash', m.blur_hash,
        'alt_en', m.alt_en, 'alt_ur', m.alt_ur, 'position', m.position, 'is_primary', m.is_primary
      ) order by m.is_primary desc, m.position, m.created_at)
      from public.menu_item_media m
      where m.tenant_id = v_tenant and m.item_id = v_item and m.is_active
    ), '[]'::jsonb),
    'variants', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', v.id, 'name_en', v.name_en, 'name_ur', v.name_ur,
        'price_minor', v.price_minor, 'is_default', v.is_default, 'sort_order', v.sort_order
      ) order by v.is_default desc, v.sort_order, v.created_at)
      from public.menu_item_variants v
      where v.tenant_id = v_tenant and v.item_id = v_item and v.is_active
    ), '[]'::jsonb),
    'channels', coalesce((
      select jsonb_object_agg(c.channel, jsonb_build_object(
        'price_minor', c.price_minor, 'is_active', c.is_active
      ))
      from public.menu_item_channels c
      where c.tenant_id = v_tenant and c.item_id = v_item
    ), '{}'::jsonb),
    'effective_prices', jsonb_build_object(
      'dine_in', public.menu_item_effective_price(v_item, 'dine_in'),
      'takeaway', public.menu_item_effective_price(v_item, 'takeaway'),
      'online', public.menu_item_effective_price(v_item, 'online')
    ),
    'tags', coalesce((
      select jsonb_agg(t.tag order by t.tag) from public.menu_item_tags t
      where t.tenant_id = v_tenant and t.item_id = v_item
    ), '[]'::jsonb),
    'allergens', coalesce((
      select jsonb_agg(a.allergen order by a.allergen) from public.menu_item_allergens a
      where a.tenant_id = v_tenant and a.item_id = v_item
    ), '[]'::jsonb)
  ) into v_json;

  return v_json;
end
$$;

-- ---------- 2. website ke liye photos (public, sirf published dishes) ----------
create or replace function public.menu_item_photos_public(p_slug text)
returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_object_agg(x.item_id, x.photos), '{}'::jsonb)
  from (
    select m.item_id,
           jsonb_agg(jsonb_build_object(
             'path', m.path, 'sizes', m.sizes, 'blur_hash', m.blur_hash, 'alt_en', m.alt_en
           ) order by m.is_primary desc, m.position) as photos
    from public.menu_item_media m
    join public.tenants t on t.id = m.tenant_id
    join public.menu_items i on i.id = m.item_id and i.is_active
    where t.slug = p_slug and m.is_active
    group by m.item_id
  ) x;
$$;

-- ---------- 2b. site_menu ab half/full bhi deta hai ----------
-- (0036 ka function, sirf `variants` ki gardan barhai gayi hai — website par
--  "Half 1,450 · Full 2,750" dikhane ke liye.)

create or replace function public.site_menu(
  p_tenant_slug text,
  p_diet text default null,
  p_free text default null,
  p_channel text default 'online'
)
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_tenant public.tenants;
  v_diet text := nullif(lower(btrim(coalesce(p_diet, ''))), '');
  v_free text := nullif(lower(btrim(coalesce(p_free, ''))), '');
  v_channel text := lower(btrim(coalesce(p_channel, 'online')));
  v_items jsonb;
begin
  select * into v_tenant from public.tenants where slug = lower(btrim(coalesce(p_tenant_slug, '')));
  if v_tenant.id is null or v_tenant.status in ('suspended', 'cancelled') then
    raise exception 'restaurant not found' using errcode = 'P0002';
  end if;

  if v_diet is not null and v_diet not in ('veg', 'vegan', 'gluten_free', 'jain') then
    raise exception 'diet filter is not valid' using errcode = '22023';
  end if;
  if v_free is not null and v_free not in (
    'gluten', 'dairy', 'nuts', 'peanuts', 'egg', 'soy', 'shellfish', 'fish', 'sesame', 'mustard'
  ) then
    raise exception 'allergen filter is not valid' using errcode = '22023';
  end if;
  if v_channel not in ('dine_in', 'takeaway', 'online', 'aggregator') then
    v_channel := 'online';
  end if;

  select coalesce(jsonb_agg(item order by category_sort, item_sort, name), '[]'::jsonb) into v_items
  from (
    select
      jsonb_build_object(
        'id', mi.id,
        'name', mi.name,
        'name_ur', mi.name_ur,
        'category', c.name,
        'category_ur', c.name_ur,
        'price_minor', public.menu_item_effective_price(mi.id, v_channel),
        'available', public.menu_item_available_now(mi.id),
        'photo', (
          select jsonb_build_object(
            'path', m.path,
            'sizes', m.sizes,
            'alt_en', m.alt_en,
            'alt_ur', m.alt_ur
          )
          from public.menu_item_media m
          where m.tenant_id = mi.tenant_id and m.item_id = mi.id and m.is_primary and m.is_active
          limit 1
        ),
        'tags', coalesce((
          select jsonb_agg(t.tag order by t.tag) from public.menu_item_tags t
          where t.tenant_id = mi.tenant_id and t.item_id = mi.id
        ), '[]'::jsonb),
        'allergens', coalesce((
          select jsonb_agg(a.allergen order by a.allergen) from public.menu_item_allergens a
          where a.tenant_id = mi.tenant_id and a.item_id = mi.id
        ), '[]'::jsonb),
        'variants', coalesce((
          select jsonb_agg(jsonb_build_object('id', v.id, 'name_en', v.name_en, 'name_ur', v.name_ur, 'price_minor', v.price_minor)
                           order by v.is_default desc, v.sort_order, v.created_at)
          from public.menu_item_variants v
          where v.tenant_id = mi.tenant_id and v.item_id = mi.id and v.is_active
        ), '[]'::jsonb)
      ) as item,
      c.sort_order as category_sort,
      mi.sort_order as item_sort,
      mi.name
    from public.menu_items mi
    join public.menu_categories c on c.id = mi.category_id and c.tenant_id = mi.tenant_id
    where mi.tenant_id = v_tenant.id
      and mi.is_active
      and c.is_active
      and (
        v_diet is null
        or exists (
          select 1 from public.menu_item_tags t
          where t.tenant_id = mi.tenant_id and t.item_id = mi.id and t.tag = v_diet
        )
      )
      and (
        v_free is null
        or not exists (
          select 1 from public.menu_item_allergens a
          where a.tenant_id = mi.tenant_id and a.item_id = mi.id and a.allergen = v_free
        )
      )
    order by c.sort_order, mi.sort_order, mi.name
    limit 200
  ) rows;

  return jsonb_build_object(
    'items', v_items,
    'count', jsonb_array_length(v_items),
    'diet', v_diet,
    'free', v_free,
    'channel', v_channel
  );
end
$$;

-- ---------- 3. menu-media bucket (sirf agar storage schema mojood ho) ----------
do $$
begin
  if exists (select 1 from information_schema.schemata where schema_name = 'storage') then
    insert into storage.buckets (id, name, public)
    values ('menu-media', 'menu-media', true)
    on conflict (id) do nothing;
  end if;
exception
  when others then null;  -- PGlite/local DB mein storage na ho to koi masla nahi
end
$$;

-- ---------- 4. grants ----------
revoke all on function public.menu_item_detail(jsonb) from public;
revoke all on function public.menu_item_photos_public(text) from public;

grant execute on function public.menu_item_detail(jsonb) to authenticated, service_role;
grant execute on function public.menu_item_photos_public(text) to anon, authenticated, service_role;
