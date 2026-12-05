-- Phase 48.2 — dish detail (photos, variants, channels, tags, allergens).

do $$
declare
  v_tenant uuid := '99999999-1111-2222-3333-444444444444';
  v_cat uuid := '99999999-2222-3333-4444-555555555555';
  v_item uuid := '99999999-3333-4444-5555-666666666666';
  v_json jsonb;
begin
  insert into public.tenants (id, slug, name, status)
  values (v_tenant, 'depth-demo', 'Depth Demo', 'active')
  on conflict do nothing;

  insert into public.menu_categories (id, tenant_id, name)
  values (v_cat, v_tenant, 'Karahi')
  on conflict do nothing;

  insert into public.menu_items (id, tenant_id, category_id, name, base_price_minor)
  values (v_item, v_tenant, v_cat, 'Chicken Karahi', 145000)
  on conflict do nothing;

  -- ---------- 1. khaali dish ----------
  v_json := public.menu_item_detail(jsonb_build_object('tenant_id', v_tenant, 'item_id', v_item));
  if v_json -> 'item' ->> 'name' <> 'Chicken Karahi' then
    raise exception 'item naam ghalat: %', v_json -> 'item';
  end if;
  if jsonb_array_length(v_json -> 'photos') <> 0 then
    raise exception 'naye dish mein photo dikh gayi';
  end if;
  if (v_json -> 'effective_prices' ->> 'dine_in')::bigint <> 145000 then
    raise exception 'effective price ghalat: %', v_json -> 'effective_prices';
  end if;

  -- ghalat item
  begin
    perform public.menu_item_detail(jsonb_build_object(
      'tenant_id', v_tenant, 'item_id', '99999999-9999-9999-9999-999999999999'
    ));
    raise exception 'ghayab item par detail mil gayi';
  exception
    when sqlstate 'P0002' then null;
  end;

  -- ---------- 2. photos (max 5, alt text lazmi) ----------
  perform public.menu_item_media_save(jsonb_build_object(
    'tenant_id', v_tenant, 'item_id', v_item, 'path', 'tenants/x/karahi-1.jpg',
    'alt_en', 'Chicken karahi in a black pan', 'alt_ur', 'کالی کڑاہی میں چکن',
    'sizes', jsonb_build_object('800', 'https://example.com/800.jpg'), 'is_primary', true
  ));

  perform public.menu_item_media_save(jsonb_build_object(
    'tenant_id', v_tenant, 'item_id', v_item, 'path', 'tenants/x/karahi-2.jpg',
    'alt_en', 'Karahi close up', 'alt_ur', 'کڑاہی قریب سے', 'position', 1
  ));

  v_json := public.menu_item_detail(jsonb_build_object('tenant_id', v_tenant, 'item_id', v_item));
  if jsonb_array_length(v_json -> 'photos') <> 2 then
    raise exception 'photos 2 nahi: %', v_json -> 'photos';
  end if;
  if (v_json -> 'photos' -> 0 ->> 'is_primary')::boolean is not true then
    raise exception 'primary photo pehle nahi aayi';
  end if;

  -- alt text ke baghair photo mana
  begin
    perform public.menu_item_media_save(jsonb_build_object(
      'tenant_id', v_tenant, 'item_id', v_item, 'path', 'x.jpg'
    ));
    raise exception 'bina alt text photo qabool ho gayi';
  exception
    when sqlstate '22023' then null;
  end;

  -- 6th photo mana
  perform public.menu_item_media_save(jsonb_build_object(
    'tenant_id', v_tenant, 'item_id', v_item, 'path', 'karahi-3.jpg', 'alt_en', 'a', 'alt_ur', 'ب'
  ));
  perform public.menu_item_media_save(jsonb_build_object(
    'tenant_id', v_tenant, 'item_id', v_item, 'path', 'karahi-4.jpg', 'alt_en', 'b', 'alt_ur', 'پ'
  ));
  perform public.menu_item_media_save(jsonb_build_object(
    'tenant_id', v_tenant, 'item_id', v_item, 'path', 'karahi-5.jpg', 'alt_en', 'c', 'alt_ur', 'ت'
  ));
  begin
    perform public.menu_item_media_save(jsonb_build_object(
      'tenant_id', v_tenant, 'item_id', v_item, 'path', 'karahi-6.jpg', 'alt_en', 'd', 'alt_ur', 'ٹ'
    ));
    raise exception '5 se zyada photo qabool ho gayi';
  exception
    when sqlstate '22023' then null;
  end;

  -- ---------- 3. variants (half/full) ----------
  perform public.menu_item_variant_save(jsonb_build_object(
    'tenant_id', v_tenant, 'item_id', v_item, 'name_en', 'Half', 'name_ur', 'آدھی',
    'price_minor', 145000, 'is_default', true
  ));
  perform public.menu_item_variant_save(jsonb_build_object(
    'tenant_id', v_tenant, 'item_id', v_item, 'name_en', 'Full', 'name_ur', 'پوری',
    'price_minor', 275000, 'sort_order', 1
  ));

  v_json := public.menu_item_detail(jsonb_build_object('tenant_id', v_tenant, 'item_id', v_item));
  if jsonb_array_length(v_json -> 'variants') <> 2 then
    raise exception 'variants 2 nahi: %', v_json -> 'variants';
  end if;
  if (v_json -> 'variants' -> 0 ->> 'name_en') <> 'Half' then
    raise exception 'default variant pehle nahi: %', v_json -> 'variants';
  end if;

  -- ---------- 4. channel price (delivery mehnga) ----------
  perform public.menu_item_channel_save(jsonb_build_object(
    'tenant_id', v_tenant, 'item_id', v_item, 'channel', 'online', 'price_minor', 165000
  ));
  perform public.menu_item_channel_save(jsonb_build_object(
    'tenant_id', v_tenant, 'item_id', v_item, 'channel', 'takeaway', 'price_minor', 150000
  ));

  v_json := public.menu_item_detail(jsonb_build_object('tenant_id', v_tenant, 'item_id', v_item));
  if (v_json -> 'effective_prices' ->> 'online')::bigint <> 165000 then
    raise exception 'online price ghalat: %', v_json -> 'effective_prices';
  end if;
  if (v_json -> 'effective_prices' ->> 'takeaway')::bigint <> 150000 then
    raise exception 'takeaway price ghalat';
  end if;
  if (v_json -> 'channels' -> 'online' ->> 'price_minor')::bigint <> 165000 then
    raise exception 'channels map ghalat: %', v_json -> 'channels';
  end if;

  -- ghalat channel mana
  begin
    perform public.menu_item_channel_save(jsonb_build_object(
      'tenant_id', v_tenant, 'item_id', v_item, 'channel', 'dinein', 'price_minor', 100
    ));
    raise exception 'ghalat channel qabool ho gaya';
  exception
    when sqlstate '22023' then null;
  end;

  -- ---------- 5. tags + allergens ----------
  perform public.menu_item_tags_save(jsonb_build_object(
    'tenant_id', v_tenant, 'item_id', v_item,
    'tags', jsonb_build_array('spicy', 'popular'),
    'allergens', jsonb_build_array('dairy', 'nuts')
  ));

  v_json := public.menu_item_detail(jsonb_build_object('tenant_id', v_tenant, 'item_id', v_item));
  if jsonb_array_length(v_json -> 'tags') <> 2 or jsonb_array_length(v_json -> 'allergens') <> 2 then
    raise exception 'tags/allergens ghalat: % | %', v_json -> 'tags', v_json -> 'allergens';
  end if;

  begin
    perform public.menu_item_tags_save(jsonb_build_object(
      'tenant_id', v_tenant, 'item_id', v_item, 'tags', jsonb_build_array('halal-ish')
    ));
    raise exception 'ghalat tag qabool ho gaya';
  exception
    when sqlstate '22023' then null;
  end;

  -- ---------- 6. public photos (website) ----------
  v_json := public.menu_item_photos_public('depth-demo');
  if v_json -> v_item::text is null then
    raise exception 'public photos mein item nahi: %', v_json;
  end if;
  if jsonb_array_length(v_json -> v_item::text) < 2 then
    raise exception 'public photos kam hain';
  end if;

  -- dusre slug par kuch nahi
  if public.menu_item_photos_public('kisi-aur-ka-slug') <> '{}'::jsonb then
    raise exception 'dusre slug par photos leak ho gayin';
  end if;

  raise notice 'menu_depth: OK';
end
$$;
