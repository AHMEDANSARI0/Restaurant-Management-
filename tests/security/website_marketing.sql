-- Phase 46.3 — marketing site: delivery check, menu filters, reviews, contact inbox.
-- Run order: setup.sql -> 0001 .. 0036 -> this file.

do $$
declare
  v_tenant uuid := '11111111-1111-1111-1111-111111111111';
  v_slug text;
  v_branch uuid;
  v_zone uuid;
  v_item uuid;
  v_item2 uuid;
  v_order uuid;
  v_token uuid;
  v_order_rec record;
  v_json jsonb;
  v_int integer;
  v_text text;
begin
  select slug into v_slug from public.tenants where id = v_tenant;
  if v_slug is null then
    raise exception 'seed tenant mojood nahi';
  end if;

  select id into v_branch from public.branches where tenant_id = v_tenant order by created_at limit 1;
  if v_branch is null then
    raise exception 'seed branch mojood nahi';
  end if;

  -- 0. saaf shuruaat
  delete from public.delivery_zones where tenant_id = v_tenant;
  delete from public.contact_messages where tenant_id = v_tenant;
  delete from public.item_reviews where tenant_id = v_tenant;

  -- ================= 1. "kya hum aapke ilaqay mein deliver karte hain?" =================
  -- koi zone nahi -> jawab "pata nahi" (null), jhoota "haan" nahi
  v_json := public.site_delivery_check(v_slug, 'DHA');
  if (v_json ->> 'in_zone') is not null then
    raise exception 'zones ke baghair jawab null hona chahiye: %', v_json;
  end if;
  if (v_json ->> 'zone_count')::int <> 0 then
    raise exception 'zone count 0 hona chahiye';
  end if;

  insert into public.delivery_zones (tenant_id, branch_id, name, kind, center_lat, center_lng, radius_m,
                                     min_order_minor, delivery_fee_minor, eta_minutes)
  values (v_tenant, v_branch, 'DHA Phase 5', 'circle', 24.8, 67.05, 3000, 50000, 9900, 30)
  returning id into v_zone;

  v_json := public.site_delivery_check(v_slug, 'dha phase');
  if not (v_json ->> 'in_zone')::boolean then
    raise exception 'DHA Phase 5 zone match nahi hui: %', v_json;
  end if;
  if (v_json ->> 'fee_minor')::bigint <> 9900 then
    raise exception 'delivery fee ghalat: %', v_json;
  end if;
  if (v_json ->> 'min_order_minor')::bigint <> 50000 then
    raise exception 'min order ghalat';
  end if;
  if jsonb_array_length(v_json -> 'areas') <> 1 then
    raise exception 'areas list ghalat: %', v_json -> 'areas';
  end if;

  -- doosra ilaqa -> imandari se "nahi"
  v_json := public.site_delivery_check(v_slug, 'Gulshan');
  if (v_json ->> 'in_zone')::boolean then
    raise exception 'bahar ka ilaqa in-zone dikh gaya';
  end if;

  -- khaali query -> list, koi faisla nahi
  v_json := public.site_delivery_check(v_slug, ' ');
  if (v_json ->> 'in_zone') is not null then
    raise exception 'khaali area par faisla nahi hona chahiye';
  end if;

  -- ================= 2. public menu + filters =================
  select id into v_item from public.menu_items
  where tenant_id = v_tenant and is_active order by sort_order, name limit 1;
  select id into v_item2 from public.menu_items
  where tenant_id = v_tenant and is_active and id <> v_item order by sort_order, name limit 1;
  if v_item is null then
    raise exception 'seed menu items mojood nahi';
  end if;

  insert into public.menu_item_tags (tenant_id, item_id, tag) values (v_tenant, v_item, 'veg')
  on conflict do nothing;
  insert into public.menu_item_allergens (tenant_id, item_id, allergen) values (v_tenant, v_item, 'nuts')
  on conflict do nothing;
  if v_item2 is not null then
    delete from public.menu_item_allergens where tenant_id = v_tenant and item_id = v_item2;
    delete from public.menu_item_tags where tenant_id = v_tenant and item_id = v_item2 and tag in ('veg', 'vegan', 'gluten_free', 'jain');
  end if;

  v_json := public.site_menu(v_slug);
  if (v_json ->> 'count')::int < 1 then
    raise exception 'public menu khaali hai';
  end if;
  if not exists (
    select 1 from jsonb_array_elements(v_json -> 'items') it
    where (it ->> 'id')::uuid = v_item
  ) then
    raise exception 'menu item list mein nahi aya';
  end if;
  if not exists (
    select 1 from jsonb_array_elements(v_json -> 'items') it
    where (it ->> 'id')::uuid = v_item and (it -> 'tags') ? 'veg'
  ) then
    raise exception 'item tags nahi aye';
  end if;

  -- diet filter: sirf veg items
  v_json := public.site_menu(v_slug, 'veg');
  if exists (
    select 1 from jsonb_array_elements(v_json -> 'items') it
    where not ((it -> 'tags') ? 'veg')
  ) then
    raise exception 'diet filter kaam nahi kiya';
  end if;

  -- allergen filter: nuts-free (v_item bahar)
  v_json := public.site_menu(v_slug, null, 'nuts');
  if exists (
    select 1 from jsonb_array_elements(v_json -> 'items') it
    where (it ->> 'id')::uuid = v_item
  ) then
    raise exception 'allergen filter kaam nahi kiya';
  end if;

  -- ghalat filter mana jaye
  begin
    perform public.site_menu(v_slug, 'keto');
    raise exception 'ghalat diet filter qabool ho gaya';
  exception
    when sqlstate '22023' then null;
  end;

  -- ================= 3. reviews: verified + threshold =================
  v_json := public.site_reviews(v_slug);
  if (v_json ->> 'average') is not null then
    raise exception 'khaali reviews par average nahi hona chahiye';
  end if;
  if (v_json ->> 'threshold')::int <> 5 then
    raise exception 'threshold 5 hona chahiye';
  end if;

  -- order seed menu se (pehli dish = Chai/Biryani jo seed mein hai)
  v_item := 'cc000000-0000-0000-0000-000000000001';

  select * into v_order_rec from public.create_order(jsonb_build_object(
    'tenant_id', v_tenant,
    'branch_id', 'a1111111-1111-1111-1111-111111111111',
    'business_date', current_date,
    'client_order_id', gen_random_uuid(),
    'idempotency_key', 'website-review-' || gen_random_uuid()::text,
    'order_type', 'dine_in',
    'currency', 'PKR',
    'currency_exponent', 2,
    'tax_mode', 'inclusive',
    'subtotal_minor', 45000,
    'discount_minor', 0,
    'service_charge_minor', 0,
    'tax_minor', 6207,
    'tip_minor', 0,
    'rounding_minor', 0,
    'total_minor', 45000,
    'tax_breakdown', '[]'::jsonb,
    'lines', jsonb_build_array(jsonb_build_object(
      'menu_item_id', v_item,
      'name', 'Chai',
      'unit_price_minor', 45000,
      'quantity_milli', 1000,
      'gross_minor', 45000,
      'discount_minor', 0,
      'tax_rate_id', 'c1000000-0000-0000-0000-000000000001',
      'tax_name', 'GST 16%',
      'tax_rate_bps', 1600,
      'tax_inclusive', true,
      'tax_minor', 6207,
      'total_minor', 45000,
      'modifiers', '[]'::jsonb
    ))
  ));

  v_order := v_order_rec.order_id;
  if v_order is null then
    raise exception 'order seed nahi bana';
  end if;

  update public.orders
  set status = 'served', public_token = gen_random_uuid()
  where id = v_order;

  select public_token into v_token from public.orders where id = v_order;

  -- token ke baghair review nahi (claim != purchase)
  begin
    perform public.site_review_submit(jsonb_build_object(
      'tenant_slug', v_slug, 'item_id', v_item, 'rating', 5
    ));
    raise exception 'token ke baghair review qabool ho gaya';
  exception
    when sqlstate '22023' then null;
  end;

  -- galat token
  begin
    perform public.site_review_submit(jsonb_build_object(
      'tenant_slug', v_slug, 'item_id', v_item, 'rating', 5, 'order_token', gen_random_uuid()
    ));
    raise exception 'ghalat token qabool ho gaya';
  exception
    when sqlstate 'P0002' then null;
  end;

  -- jo dish order mein nahi thi
  if v_item2 is not null then
    begin
      perform public.site_review_submit(jsonb_build_object(
        'tenant_slug', v_slug, 'item_id', v_item2, 'rating', 5, 'order_token', v_token
      ));
      raise exception 'order ke bahar ki dish qabool ho gayi';
    exception
      when sqlstate '22023' then null;
    end;
  end if;

  -- asli review -> pending
  v_json := public.site_review_submit(jsonb_build_object(
    'tenant_slug', v_slug, 'item_id', v_item, 'rating', 5,
    'body', 'Biryani zabardast thi', 'customer_name', 'Ali', 'order_token', v_token
  ));
  if (v_json ->> 'status') <> 'pending' then
    raise exception 'review pending nahi bana: %', v_json;
  end if;

  -- pending review public par nahi
  v_json := public.site_reviews(v_slug);
  if (v_json ->> 'count')::int <> 0 then
    raise exception 'pending review public list mein aa gaya';
  end if;

  -- moderate -> approved, phir public par
  perform public.item_review_moderate(jsonb_build_object(
    'tenant_id', v_tenant,
    'id', (select id from public.item_reviews where tenant_id = v_tenant limit 1),
    'status', 'approved'
  ));

  v_json := public.site_reviews(v_slug);
  if (v_json ->> 'count')::int <> 1 then
    raise exception 'approved review public list mein nahi aya';
  end if;
  if (v_json ->> 'average') is not null then
    raise exception '1 review par rating dikh gayi';
  end if;

  -- 5 approved reviews -> ab rating dikhti hai
  for v_int in 1..4 loop
    insert into public.item_reviews (tenant_id, item_id, rating, body, customer_name, status, source)
    values (v_tenant, v_item, 4, 'Achi thi', 'Guest ' || v_int, 'approved', 'receipt');
  end loop;

  v_json := public.site_reviews(v_slug);
  if (v_json ->> 'count')::int <> 5 then
    raise exception 'approved count ghalat: %', v_json ->> 'count';
  end if;
  if round((v_json ->> 'average')::numeric, 1) <> 4.2 then
    raise exception 'average ghalat: %', v_json ->> 'average';
  end if;

  -- hidden review list se nikal jata hai
  update public.item_reviews set status = 'hidden'
  where tenant_id = v_tenant and customer_name = 'Guest 4';
  v_json := public.site_reviews(v_slug);
  if (v_json ->> 'count')::int <> 4 then
    raise exception 'hidden review count se nahi nikla';
  end if;
  if (v_json ->> 'average') is not null then
    raise exception '4 reviews par rating wapas dikh gayi';
  end if;

  -- ================= 4. contact form -> inbox =================
  v_json := public.site_contact_submit(jsonb_build_object(
    'tenant_slug', v_slug, 'name', 'Sara', 'phone', '0300-1234567',
    'message', 'Bara order karna hai Shaadi ke liye'
  ));
  if (v_json ->> 'id') is null then
    raise exception 'contact message save nahi hua';
  end if;
  if (v_json ->> 'duplicate')::boolean then
    raise exception 'pehla paigham duplicate kyun';
  end if;

  select phone into v_text from public.contact_messages where tenant_id = v_tenant;
  if v_text <> '03001234567' then
    raise exception 'phone normalize nahi hua: %', v_text;
  end if;

  -- wahi paigham dobara -> duplicate, inbox nahi bharta
  v_json := public.site_contact_submit(jsonb_build_object(
    'tenant_slug', v_slug, 'name', 'Sara', 'phone', '03001234567',
    'message', 'Bara order karna hai Shaadi ke liye'
  ));
  if not (v_json ->> 'duplicate')::boolean then
    raise exception 'duplicate detect nahi hua';
  end if;
  select count(*) into v_int from public.contact_messages where tenant_id = v_tenant;
  if v_int <> 1 then
    raise exception 'duplicate message inbox mein add ho gaya: %', v_int;
  end if;

  -- chhota paigham mana
  begin
    perform public.site_contact_submit(jsonb_build_object(
      'tenant_slug', v_slug, 'name', 'Sara', 'phone', '03001234567', 'message', 'hi'
    ));
    raise exception 'chhota paigham qabool ho gaya';
  exception
    when sqlstate '22023' then null;
  end;

  -- inbox owner ke paas (list RPC)
  v_json := public.contact_message_list(jsonb_build_object('tenant_id', v_tenant));
  if jsonb_array_length(coalesce(v_json -> 'messages', v_json)) < 1 then
    raise exception 'inbox mein message nazar nahi aya: %', v_json;
  end if;

  -- ================= 5. tenant isolation =================
  begin
    perform public.site_menu('aisa-tenant-nahi');
    raise exception 'ghair-mojood tenant par menu mila';
  exception
    when sqlstate 'P0002' then null;
  end;
end
$$;
