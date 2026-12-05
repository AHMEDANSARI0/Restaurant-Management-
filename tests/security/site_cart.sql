-- Phase 48.3 — website cart: context, quote, order place (server-side pricing).

do $$
declare
  v_tenant uuid := 'c0000000-0000-0000-0000-000000000001';
  v_branch uuid := 'c0000000-0000-0000-0000-000000000002';
  v_cat uuid := 'c0000000-0000-0000-0000-000000000003';
  v_item uuid := 'c0000000-0000-0000-0000-000000000004';
  v_variant uuid := 'c0000000-0000-0000-0000-000000000005';
  v_zone uuid := 'c0000000-0000-0000-0000-000000000006';
  v_ctx jsonb;
  v_out jsonb;
  v_quote jsonb;
  v_total bigint;
begin
  insert into public.tenants (id, slug, name, status)
  values (v_tenant, 'cart-suite', 'Cart Suite', 'active');

  insert into public.branches (id, tenant_id, name, public_token, online_ordering_enabled)
  values (v_branch, v_tenant, 'Main', 'c0000000-0000-0000-0000-0000000000aa', true);

  insert into public.menu_categories (id, tenant_id, name) values (v_cat, v_tenant, 'Karahi');

  insert into public.menu_items (id, tenant_id, category_id, name, base_price_minor)
  values (v_item, v_tenant, v_cat, 'Chicken Karahi', 145000);

  insert into public.menu_item_variants (id, tenant_id, item_id, name_en, price_minor, is_default)
  values (v_variant, v_tenant, v_item, 'Half', 120000, true);

  insert into public.delivery_zones (
    id, tenant_id, branch_id, name, kind, center_lat, center_lng, radius_m,
    min_order_minor, delivery_fee_minor, free_delivery_minor, eta_minutes, is_active
  ) values (
    v_zone, v_tenant, v_branch, 'Gulshan', 'circle', 24.9200, 67.0900, 6000,
    200000, 15000, 500000, 40, true
  );

  -- ---------- 1. context ----------
  v_ctx := public.site_order_context('cart-suite');
  if (v_ctx ->> 'can_order')::boolean is not true then
    raise exception 'context ne order band bata diya: %', v_ctx;
  end if;
  if (v_ctx ->> 'currency') <> 'PKR' then
    raise exception 'currency ghalat: %', v_ctx ->> 'currency';
  end if;
  if not (v_ctx -> 'areas') @> jsonb_build_array('Gulshan') then
    raise exception 'areas mein zone nahi: %', v_ctx -> 'areas';
  end if;

  -- ghayab restaurant
  begin
    perform public.site_order_context('koi-nahi');
    raise exception 'ghayab restaurant ka context mil gaya';
  exception
    when sqlstate 'P0002' then null;
  end;

  -- ---------- 2. delivery quote (server-side fee) ----------
  v_quote := public.site_delivery_quote('cart-suite', 'Gulshan', 100000);
  if (v_quote ->> 'fee_minor')::bigint <> 15000 then
    raise exception 'quote fee ghalat: %', v_quote;
  end if;
  if (v_quote ->> 'in_zone')::boolean is not true then
    raise exception 'zone mein nahi bata raha: %', v_quote;
  end if;

  -- free delivery threshold
  v_quote := public.site_delivery_quote('cart-suite', 'Gulshan', 600000);
  if (v_quote ->> 'fee_minor')::bigint <> 0 then
    raise exception 'free delivery ke baad bhi fee: %', v_quote;
  end if;

  -- ---------- 3. asli order (client price par bharosa nahi) ----------
  v_out := public.site_place_order(jsonb_build_object(
    'slug', 'cart-suite',
    'customer_name', 'Ali Raza',
    'customer_phone', '03001234567',
    'order_type', 'takeaway',
    'items', jsonb_build_array(jsonb_build_object(
      'itemId', v_item, 'quantity', 2, 'unit_price_minor', 1, 'total_minor', 2
    ))
  ));

  -- item ka default variant (Half 1,200) chalti hai; client ne 1 paisa bheja tha
  if (v_out ->> 'total_minor')::bigint <> 240000 then
    raise exception 'client ki price maan li gayi: %', v_out;
  end if;
  if (v_out ->> 'delivery_fee_minor')::bigint <> 0 then
    raise exception 'takeaway par delivery fee lag gayi';
  end if;
  if (v_out ->> 'public_token') is null then
    raise exception 'order token nahi mila';
  end if;

  select total_minor into v_total from public.orders where id = (v_out ->> 'order_id')::uuid;
  if v_total <> 240000 then
    raise exception 'DB mein total ghalat: %', v_total;
  end if;

  -- tracking link kaam karta hai
  if public.public_order_status((v_out ->> 'public_token')::uuid) is null then
    raise exception 'public order status khali hai';
  end if;

  -- ---------- 4. variant ki price lagti hai ----------
  v_out := public.site_place_order(jsonb_build_object(
    'slug', 'cart-suite',
    'customer_name', 'Sara',
    'customer_phone', '03211234567',
    'order_type', 'pickup',
    'items', jsonb_build_array(jsonb_build_object(
      'itemId', v_item, 'variantId', v_variant, 'quantity', 1
    ))
  ));
  if (v_out ->> 'total_minor')::bigint <> 120000 then
    raise exception 'variant price nahi lagi: %', v_out;
  end if;

  -- ---------- 5. delivery order: fee + address ----------
  v_out := public.site_place_order(jsonb_build_object(
    'slug', 'cart-suite',
    'customer_name', 'Bilal',
    'customer_phone', '03331234567',
    'order_type', 'delivery',
    'area', 'Gulshan',
    'address', 'House 12, Block 6, Gulshan',
    'items', jsonb_build_array(jsonb_build_object('itemId', v_item, 'quantity', 2))
  ));
  if (v_out ->> 'delivery_fee_minor')::bigint <> 15000 then
    raise exception 'delivery fee ghalat: %', v_out;
  end if;
  if (v_out ->> 'total_minor')::bigint <> 255000 then
    raise exception 'delivery total ghalat: %', v_out;
  end if;

  -- ---------- 6. mana hone wale cases ----------
  -- khaali cart
  begin
    perform public.site_place_order(jsonb_build_object(
      'slug', 'cart-suite', 'customer_name', 'Ali', 'customer_phone', '03001234567',
      'order_type', 'takeaway', 'items', '[]'::jsonb
    ));
    raise exception 'khaali cart se order ban gaya';
  exception
    when sqlstate '22023' then null;
  end;

  -- phone chhota
  begin
    perform public.site_place_order(jsonb_build_object(
      'slug', 'cart-suite', 'customer_name', 'Ali', 'customer_phone', '123',
      'order_type', 'takeaway',
      'items', jsonb_build_array(jsonb_build_object('itemId', v_item, 'quantity', 1))
    ));
    raise exception 'adhoora phone qabool ho gaya';
  exception
    when sqlstate '23514' then null;
  end;

  -- quantity 0
  begin
    perform public.site_place_order(jsonb_build_object(
      'slug', 'cart-suite', 'customer_name', 'Ali', 'customer_phone', '03001234567',
      'order_type', 'takeaway',
      'items', jsonb_build_array(jsonb_build_object('itemId', v_item, 'quantity', 0))
    ));
    raise exception 'quantity 0 qabool ho gayi';
  exception
    when sqlstate '22023' then null;
  end;

  -- delivery bina address
  begin
    perform public.site_place_order(jsonb_build_object(
      'slug', 'cart-suite', 'customer_name', 'Ali', 'customer_phone', '03001234567',
      'order_type', 'delivery', 'area', 'Gulshan',
      'items', jsonb_build_array(jsonb_build_object('itemId', v_item, 'quantity', 1))
    ));
    raise exception 'bina address delivery qabool ho gayi';
  exception
    when sqlstate '23514' then null;
  end;

  -- bahir ka area
  begin
    perform public.site_place_order(jsonb_build_object(
      'slug', 'cart-suite', 'customer_name', 'Ali', 'customer_phone', '03001234567',
      'order_type', 'delivery', 'area', 'Sialkot', 'address', 'House 1, Sialkot',
      'items', jsonb_build_array(jsonb_build_object('itemId', v_item, 'quantity', 1))
    ));
    raise exception 'bahir ke area par delivery qabool ho gayi';
  exception
    when sqlstate '23514' then null;
  end;

  -- minimum order se kam delivery
  begin
    perform public.site_place_order(jsonb_build_object(
      'slug', 'cart-suite', 'customer_name', 'Ali', 'customer_phone', '03001234567',
      'order_type', 'delivery', 'area', 'Gulshan', 'address', 'House 1, Gulshan',
      'items', jsonb_build_array(jsonb_build_object('itemId', v_item, 'quantity', 1, 'unit_price_minor', 1))
    ));
    raise exception 'minimum order check nahi hua (client price ka effect?)';
  exception
    when sqlstate '23514' then null;
  end;

  -- ghalat item (dusre tenant ka)
  begin
    perform public.site_place_order(jsonb_build_object(
      'slug', 'cart-suite', 'customer_name', 'Ali', 'customer_phone', '03001234567',
      'order_type', 'takeaway',
      'items', jsonb_build_array(jsonb_build_object(
        'itemId', 'c0000000-0000-0000-0000-0000000000ff', 'quantity', 1
      ))
    ));
    raise exception 'ghayab item se order ban gaya';
  exception
    when sqlstate '23514' then null;
  end;

  -- ---------- 7. kitchen paused ----------
  insert into public.ordering_settings (tenant_id, busy_paused, busy_note)
  values (v_tenant, true, 'Bohot rush hai')
  on conflict (tenant_id) do update set busy_paused = true;

  v_ctx := public.site_order_context('cart-suite');
  if (v_ctx ->> 'can_order')::boolean is not false then
    raise exception 'paused kitchen par can_order true: %', v_ctx;
  end if;

  begin
    perform public.site_place_order(jsonb_build_object(
      'slug', 'cart-suite', 'customer_name', 'Ali', 'customer_phone', '03001234567',
      'order_type', 'takeaway',
      'items', jsonb_build_array(jsonb_build_object('itemId', v_item, 'quantity', 1))
    ));
    raise exception 'paused kitchen par order chala gaya';
  exception
    when sqlstate '23514' then null;
  end;

  update public.ordering_settings set busy_paused = false where tenant_id = v_tenant;

  -- ---------- 8. online ordering band branch ----------
  update public.branches set online_ordering_enabled = false where id = v_branch;
  begin
    perform public.site_place_order(jsonb_build_object(
      'slug', 'cart-suite', 'customer_name', 'Ali', 'customer_phone', '03001234567',
      'order_type', 'takeaway',
      'items', jsonb_build_array(jsonb_build_object('itemId', v_item, 'quantity', 1))
    ));
    raise exception 'band online ordering par order chala gaya';
  exception
    when sqlstate '23514' then null;
  end;
  update public.branches set online_ordering_enabled = true where id = v_branch;

  -- ---------- 9. suspended tenant ----------
  update public.tenants set status = 'suspended' where id = v_tenant;
  begin
    perform public.site_place_order(jsonb_build_object(
      'slug', 'cart-suite', 'customer_name', 'Ali', 'customer_phone', '03001234567',
      'order_type', 'takeaway',
      'items', jsonb_build_array(jsonb_build_object('itemId', v_item, 'quantity', 1))
    ));
    raise exception 'suspended tenant ka order chala gaya';
  exception
    when sqlstate 'P0002' then null;
  end;
  update public.tenants set status = 'active' where id = v_tenant;

  raise notice 'site_cart: OK';
end
$$;
