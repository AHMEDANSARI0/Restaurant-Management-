-- 0036_website_marketing.sql
-- Phase 46.3 — marketing site (pack W1).
-- Public (anon) RPCs jo website ke marketing sections ko asli data dete hain:
--   * "kya hum aapke ilaqay mein deliver karte hain?"  -> site_delivery_check
--   * menu with diet / allergen filters                 -> site_menu
--   * approved reviews + rating (5 se kam par koi rating nahi) -> site_reviews
--   * verified-purchase review submit                   -> site_review_submit
--   * contact form -> owner inbox                       -> site_contact_submit
-- Sab kuch tenant slug se bandha hua hai: koi id guess nahi hoti, koi cross-tenant read nahi.

-- ---------- 1. delivery: "do we deliver to you?" ----------
create or replace function public.site_delivery_check(p_tenant_slug text, p_area text default null)
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_tenant public.tenants;
  v_area text := lower(btrim(coalesce(p_area, '')));
  v_areas jsonb;
  v_zone public.delivery_zones;
  v_branch text;
begin
  select * into v_tenant from public.tenants where slug = lower(btrim(coalesce(p_tenant_slug, '')));
  if v_tenant.id is null or v_tenant.status in ('suspended', 'cancelled') then
    raise exception 'restaurant not found' using errcode = 'P0002';
  end if;

  select coalesce(jsonb_agg(distinct z.name order by z.name), '[]'::jsonb) into v_areas
  from public.delivery_zones z
  where z.tenant_id = v_tenant.id and z.is_active and z.deleted_at is null;

  if jsonb_array_length(v_areas) = 0 then
    return jsonb_build_object('in_zone', null, 'areas', v_areas, 'zone_count', 0);
  end if;

  if length(v_area) < 2 then
    return jsonb_build_object('in_zone', null, 'areas', v_areas, 'zone_count', jsonb_array_length(v_areas));
  end if;

  select * into v_zone
  from public.delivery_zones z
  where z.tenant_id = v_tenant.id
    and z.is_active
    and z.deleted_at is null
    and lower(z.name) like '%' || v_area || '%'
  order by z.priority desc, z.delivery_fee_minor asc
  limit 1;

  if v_zone.id is null then
    return jsonb_build_object(
      'in_zone', false,
      'areas', v_areas,
      'zone_count', jsonb_array_length(v_areas),
      'query', v_area
    );
  end if;

  select b.name into v_branch from public.branches b where b.id = v_zone.branch_id;

  return jsonb_build_object(
    'in_zone', true,
    'zone_name', v_zone.name,
    'branch_name', v_branch,
    'fee_minor', v_zone.delivery_fee_minor,
    'min_order_minor', v_zone.min_order_minor,
    'free_delivery_minor', v_zone.free_delivery_minor,
    'eta_minutes', v_zone.eta_minutes,
    'areas', v_areas,
    'zone_count', jsonb_array_length(v_areas),
    'query', v_area
  );
end
$$;

-- ---------- 2. public menu (diet + allergen filters) ----------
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

-- ---------- 3. reviews (approved only, rating sirf 5+ par) ----------
create or replace function public.site_reviews(p_tenant_slug text, p_limit integer default 12)
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_tenant public.tenants;
  v_limit integer := least(greatest(coalesce(p_limit, 12), 1), 50);
  v_reviews jsonb;
  v_approved integer := 0;
  v_sum numeric := 0;
begin
  select * into v_tenant from public.tenants where slug = lower(btrim(coalesce(p_tenant_slug, '')));
  if v_tenant.id is null or v_tenant.status in ('suspended', 'cancelled') then
    raise exception 'restaurant not found' using errcode = 'P0002';
  end if;

  select count(*), coalesce(sum(r.rating), 0) into v_approved, v_sum
  from public.item_reviews r
  where r.tenant_id = v_tenant.id and r.status = 'approved';

  select coalesce(jsonb_agg(rev order by created_at desc), '[]'::jsonb) into v_reviews
  from (
    select
      jsonb_build_object(
        'id', r.id,
        'rating', r.rating,
        'body', r.body,
        'customer_name', r.customer_name,
        'reply', r.reply,
        'item_name', mi.name,
        'created_at', r.created_at
      ) as rev,
      r.created_at
    from public.item_reviews r
    left join public.menu_items mi on mi.id = r.item_id and mi.tenant_id = r.tenant_id
    where r.tenant_id = v_tenant.id and r.status = 'approved'
    order by r.created_at desc
    limit v_limit
  ) rows;

  return jsonb_build_object(
    'reviews', v_reviews,
    'count', v_approved,
    -- threshold: 5 se kam approved reviews par rating dikhana schema ke khilaf hai
    'average', case when v_approved >= 5 then round(v_sum / v_approved, 1) else null end,
    'threshold', 5
  );
end
$$;

-- ---------- 4. verified-purchase review ----------
create or replace function public.site_review_submit(p jsonb)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_tenant public.tenants;
  v_order public.orders;
  v_item uuid := nullif(btrim(coalesce(p ->> 'item_id', '')), '')::uuid;
  v_token uuid := nullif(btrim(coalesce(p ->> 'order_token', '')), '')::uuid;
  v_rating smallint := coalesce((p ->> 'rating')::smallint, 0);
  v_body text := nullif(btrim(coalesce(p ->> 'body', '')), '');
  v_name text := nullif(btrim(coalesce(p ->> 'customer_name', '')), '');
  v_result jsonb;
begin
  select * into v_tenant from public.tenants where slug = lower(btrim(coalesce(p ->> 'tenant_slug', '')));
  if v_tenant.id is null or v_tenant.status in ('suspended', 'cancelled') then
    raise exception 'restaurant not found' using errcode = 'P0002';
  end if;

  if v_rating < 1 or v_rating > 5 then
    raise exception 'rating must be between 1 and 5' using errcode = '22023';
  end if;
  if v_body is not null and length(v_body) < 3 then
    raise exception 'review is too short' using errcode = '22023';
  end if;

  if v_token is null then
    raise exception 'order token is required' using errcode = '22023';
  end if;

  select * into v_order from public.orders
  where tenant_id = v_tenant.id and public_token = v_token;

  if v_order.id is null then
    raise exception 'order not found' using errcode = 'P0002';
  end if;
  if v_order.status not in ('served', 'completed') then
    raise exception 'order not finished' using errcode = '22023';
  end if;
  if v_item is null then
    raise exception 'dish is required' using errcode = '22023';
  end if;
  if not exists (
    select 1 from public.order_items oi
    where oi.order_id = v_order.id and oi.tenant_id = v_tenant.id and oi.menu_item_id = v_item
  ) then
    raise exception 'this dish was not in the order' using errcode = '22023';
  end if;

  v_result := public.item_review_create(jsonb_build_object(
    'tenant_id', v_tenant.id,
    'item_id', v_item,
    'order_id', v_order.id,
    'source', 'website',
    'rating', v_rating,
    'body', coalesce(v_body, ''),
    'customer_name', coalesce(v_name, '')
  ));

  return jsonb_build_object(
    'id', v_result ->> 'id',
    'status', 'pending',
    'message', 'shukriya — review owner ki manzoori ke baad dikhega'
  );
end
$$;

-- ---------- 5. contact form -> inbox ----------
create or replace function public.site_contact_submit(p jsonb)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_tenant public.tenants;
  v_name text := btrim(coalesce(p ->> 'name', ''));
  v_phone text := regexp_replace(coalesce(p ->> 'phone', ''), '[^0-9+]', '', 'g');
  v_message text := btrim(coalesce(p ->> 'message', ''));
  v_existing uuid;
  v_id uuid;
begin
  select * into v_tenant from public.tenants where slug = lower(btrim(coalesce(p ->> 'tenant_slug', '')));
  if v_tenant.id is null or v_tenant.status in ('suspended', 'cancelled') then
    raise exception 'restaurant not found' using errcode = 'P0002';
  end if;

  if length(v_name) < 2 then
    raise exception 'name is too short' using errcode = '22023';
  end if;
  if length(v_phone) < 7 or length(v_phone) > 20 then
    raise exception 'phone is not valid' using errcode = '22023';
  end if;
  if length(v_message) < 5 then
    raise exception 'message is too short' using errcode = '22023';
  end if;
  if length(v_message) > 1000 then
    raise exception 'message is too long' using errcode = '22023';
  end if;

  -- dobara wahi paigham (6 ghante) -> purana hi wapas, inbox bharta nahi
  select id into v_existing from public.contact_messages
  where tenant_id = v_tenant.id
    and phone = v_phone
    and message = v_message
    and created_at > now() - interval '6 hours'
  order by created_at desc
  limit 1;

  if v_existing is not null then
    return jsonb_build_object('id', v_existing, 'duplicate', true);
  end if;

  insert into public.contact_messages (tenant_id, name, phone, message, status, forwarded_to)
  values (v_tenant.id, v_name, v_phone, v_message, 'new', 'none')
  returning id into v_id;

  return jsonb_build_object('id', v_id, 'duplicate', false);
end
$$;

-- ---------- 6. grants ----------
revoke all on function public.site_delivery_check(text, text) from public;
revoke all on function public.site_menu(text, text, text, text) from public;
revoke all on function public.site_reviews(text, integer) from public;
revoke all on function public.site_review_submit(jsonb) from public;
revoke all on function public.site_contact_submit(jsonb) from public;

grant execute on function public.site_delivery_check(text, text) to anon, authenticated, service_role;
grant execute on function public.site_menu(text, text, text, text) to anon, authenticated, service_role;
grant execute on function public.site_reviews(text, integer) to anon, authenticated, service_role;
grant execute on function public.site_review_submit(jsonb) to anon, authenticated, service_role;
grant execute on function public.site_contact_submit(jsonb) to anon, authenticated, service_role;
