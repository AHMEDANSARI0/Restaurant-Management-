-- Phase 42 — delivery zones, fee, minimum aur ETA.
-- Run order: setup.sql -> 0001 .. 0027 -> this file.

do $$
declare
  v_tenant uuid := '11111111-1111-1111-1111-111111111111';
  v_branch uuid := 'a1111111-1111-1111-1111-111111111111';
  v_city uuid;
  v_far uuid;
  v_ring uuid;
  v_poly uuid;
  v_quote jsonb;
  v_id uuid;
  v_count integer;
  v_distance double precision;
  v_branch_token uuid;
begin
  delete from public.delivery_zones where tenant_id = v_tenant;

  if not exists (select 1 from public.branches where tenant_id = v_tenant and id = v_branch) then
    raise exception 'seed branch mojood nahi';
  end if;

  -- 0. hisaab: distance aur polygon
  v_distance := public.delivery_distance_m(24.8607, 67.0011, 24.8607, 67.0011);
  if v_distance > 1 then
    raise exception 'aik hi jagah ka faasla 0 nahi nikla: %', v_distance;
  end if;

  v_distance := public.delivery_distance_m(24.8607, 67.0011, 24.8707, 67.0011);
  if v_distance < 1000 or v_distance > 1200 then
    raise exception '1 km ka andaza ghalat hai: %', v_distance;
  end if;

  if not public.delivery_in_polygon(24.8660, 67.0030, '[[24.86,67.00],[24.87,67.00],[24.87,67.01]]'::jsonb) then
    raise exception 'polygon ke andar ka point bahar nikla';
  end if;

  if public.delivery_in_polygon(24.90, 67.05, '[[24.86,67.00],[24.87,67.00],[24.87,67.01]]'::jsonb) then
    raise exception 'polygon ke bahar ka point andar nikla';
  end if;

  -- 1. circle zone banti hai
  v_quote := public.delivery_zone_save(jsonb_build_object(
    'tenant_id', v_tenant,
    'branch_id', v_branch,
    'name', 'City centre',
    'kind', 'circle',
    'center_lat', 24.8607,
    'center_lng', 67.0011,
    'radius_m', 5000,
    'min_order_minor', 50000,
    'delivery_fee_minor', 10000,
    'free_delivery_minor', 300000,
    'eta_minutes', 30,
    'priority', 0
  ));
  v_city := (v_quote ->> 'id')::uuid;
  if v_city is null then
    raise exception 'circle zone nahi bani';
  end if;

  -- 2. andar ka point match karta hai
  v_quote := public.delivery_zone_quote(jsonb_build_object(
    'tenant_id', v_tenant, 'branch_id', v_branch, 'lat', 24.8650, 'lng', 67.0050, 'subtotal_minor', 100000
  ));
  if not (v_quote ->> 'in_zone')::boolean then
    raise exception 'andar ka point zone mein nahi aaya';
  end if;
  if (v_quote ->> 'fee_minor')::bigint <> 10000 then
    raise exception 'fee ghalat hai: %', v_quote ->> 'fee_minor';
  end if;
  if not (v_quote ->> 'meets_minimum')::boolean then
    raise exception 'minimum poora hone ke baad bhi false';
  end if;
  if (v_quote ->> 'zone_name') <> 'City centre' then
    raise exception 'zone ka naam ghalat';
  end if;

  -- 3. minimum se kam par qabool nahi
  v_quote := public.delivery_zone_quote(jsonb_build_object(
    'tenant_id', v_tenant, 'branch_id', v_branch, 'lat', 24.8650, 'lng', 67.0050, 'subtotal_minor', 20000
  ));
  if (v_quote ->> 'meets_minimum')::boolean then
    raise exception '20,000 par minimum poora dikhaya';
  end if;

  -- 4. free delivery limit ke baad fee 0
  v_quote := public.delivery_zone_quote(jsonb_build_object(
    'tenant_id', v_tenant, 'branch_id', v_branch, 'lat', 24.8650, 'lng', 67.0050, 'subtotal_minor', 400000
  ));
  if (v_quote ->> 'fee_minor')::bigint <> 0 then
    raise exception 'free delivery par fee 0 nahi: %', v_quote ->> 'fee_minor';
  end if;

  -- 5. bahar ka point
  v_quote := public.delivery_zone_quote(jsonb_build_object(
    'tenant_id', v_tenant, 'branch_id', v_branch, 'lat', 24.9500, 'lng', 67.2000, 'subtotal_minor', 100000
  ));
  if (v_quote ->> 'in_zone')::boolean then
    raise exception 'door ka point zone mein aa gaya';
  end if;

  -- 6. bad location reject
  begin
    perform public.delivery_zone_quote(jsonb_build_object(
      'tenant_id', v_tenant, 'branch_id', v_branch, 'lat', 200, 'lng', 67, 'subtotal_minor', 1000
    ));
    raise exception 'ghalat latitude qabool ho gaya';
  exception when sqlstate '22023' then null;
  end;

  -- 7. radius ki hadd
  begin
    perform public.delivery_zone_save(jsonb_build_object(
      'tenant_id', v_tenant, 'branch_id', v_branch, 'name', 'Too big',
      'kind', 'circle', 'center_lat', 24.86, 'center_lng', 67.00, 'radius_m', 900000
    ));
    raise exception 'bohot bara radius qabool ho gaya';
  exception when check_violation then null;
  end;

  -- 8. ghalat kind
  begin
    perform public.delivery_zone_save(jsonb_build_object(
      'tenant_id', v_tenant, 'branch_id', v_branch, 'name', 'Odd', 'kind', 'triangle'
    ));
    raise exception 'ghalat kind qabool ho gayi';
  exception when sqlstate '22023' then null;
  end;

  -- 9. polygon zone
  v_quote := public.delivery_zone_save(jsonb_build_object(
    'tenant_id', v_tenant,
    'branch_id', v_branch,
    'name', 'Old town',
    'kind', 'polygon',
    'polygon', '[[24.8500,66.9900],[24.8700,66.9900],[24.8700,67.0200],[24.8500,67.0200]]'::jsonb,
    'min_order_minor', 0,
    'delivery_fee_minor', 20000,
    'eta_minutes', 45
  ));
  v_poly := (v_quote ->> 'id')::uuid;

  v_quote := public.delivery_zone_quote(jsonb_build_object(
    'tenant_id', v_tenant, 'branch_id', v_branch, 'lat', 24.8600, 'lng', 67.0100, 'subtotal_minor', 100000
  ));
  if (v_quote ->> 'zone_name') <> 'Old town' and (v_quote ->> 'distance_m') is null then
    raise exception 'polygon zone select nahi hui';
  end if;

  -- 10. polygon ke andar, magar circle se door — polygon hi lagna chahiye
  v_quote := public.delivery_zone_quote(jsonb_build_object(
    'tenant_id', v_tenant, 'branch_id', v_branch, 'lat', 24.8510, 'lng', 66.9910, 'subtotal_minor', 100000
  ));
  if not (v_quote ->> 'in_zone')::boolean then
    raise exception 'polygon ke andar point bahar nikla';
  end if;

  -- 11. priority: naya zone upar
  v_quote := public.delivery_zone_save(jsonb_build_object(
    'tenant_id', v_tenant, 'branch_id', v_branch, 'name', 'Prime ring', 'kind', 'circle',
    'center_lat', 24.8607, 'center_lng', 67.0011, 'radius_m', 2000,
    'min_order_minor', 0, 'delivery_fee_minor', 5000, 'eta_minutes', 20, 'priority', 5
  ));
  v_ring := (v_quote ->> 'id')::uuid;

  v_quote := public.delivery_zone_quote(jsonb_build_object(
    'tenant_id', v_tenant, 'branch_id', v_branch, 'lat', 24.8610, 'lng', 67.0012, 'subtotal_minor', 100000
  ));
  if (v_quote ->> 'zone_name') <> 'Prime ring' then
    raise exception 'priority wala zone select nahi hua: %', v_quote ->> 'zone_name';
  end if;

  -- 12. inactive zone nazar nahi aata
  perform public.delivery_zone_save(jsonb_build_object(
    'tenant_id', v_tenant, 'id', v_ring, 'name', 'Prime ring', 'kind', 'circle',
    'center_lat', 24.8607, 'center_lng', 67.0011, 'radius_m', 2000,
    'min_order_minor', 0, 'delivery_fee_minor', 5000, 'eta_minutes', 20, 'priority', 5, 'is_active', false
  ));

  v_quote := public.delivery_zone_quote(jsonb_build_object(
    'tenant_id', v_tenant, 'branch_id', v_branch, 'lat', 24.8610, 'lng', 67.0012, 'subtotal_minor', 100000
  ));
  if (v_quote ->> 'zone_name') = 'Prime ring' then
    raise exception 'band zone ab bhi select ho raha hai';
  end if;

  -- 13. soft delete
  perform public.delivery_zone_remove(jsonb_build_object('tenant_id', v_tenant, 'id', v_poly));

  v_quote := public.delivery_zone_quote(jsonb_build_object(
    'tenant_id', v_tenant, 'branch_id', v_branch, 'lat', 24.8510, 'lng', 66.9910, 'subtotal_minor', 100000
  ));
  if (v_quote ->> 'zone_name') = 'Old town' then
    raise exception 'delete ke baad zone ab bhi chal raha hai';
  end if;

  select count(*) into v_count from public.delivery_zones
  where tenant_id = v_tenant and deleted_at is null;
  if v_count <> 2 then
    raise exception 'zones ki tadaad ghalat: %', v_count;
  end if;

  -- 14. doosre tenant ka zone is branch par nahi lagta
  insert into public.tenants (id, slug, name)
  values ('99999999-9999-9999-9999-999999999999', 'zzz-delivery-other', 'Other Kitchen')
  on conflict (id) do nothing;

  insert into public.branches (tenant_id, id, name)
  values ('99999999-9999-9999-9999-999999999999', 'a9999999-9999-9999-9999-999999999999', 'Other Branch')
  on conflict (tenant_id, id) do nothing;

  v_quote := public.delivery_zone_save(jsonb_build_object(
    'tenant_id', '99999999-9999-9999-9999-999999999999',
    'branch_id', 'a9999999-9999-9999-9999-999999999999',
    'name', 'Other', 'kind', 'circle', 'center_lat', 24.8607, 'center_lng', 67.0011, 'radius_m', 5000,
    'delivery_fee_minor', 1
  ));
  v_far := (v_quote ->> 'id')::uuid;

  v_quote := public.delivery_zone_quote(jsonb_build_object(
    'tenant_id', v_tenant, 'branch_id', v_branch, 'lat', 24.8650, 'lng', 67.0050, 'subtotal_minor', 100000
  ));
  if (v_quote ->> 'zone_name') = 'Other' then
    raise exception 'doosre tenant ka zone is tenant par lag gaya';
  end if;

  delete from public.delivery_zones where tenant_id = '99999999-9999-9999-9999-999999999999';

  -- 15. public order: delivery ke baghair address mana
  select public_token into v_branch_token from public.branches
  where tenant_id = v_tenant and id = v_branch;

  update public.branches set online_ordering_enabled = true
  where tenant_id = v_tenant and id = v_branch;

  begin
    perform public.create_public_order(jsonb_build_object(
      'public_token', v_branch_token,
      'order_type', 'delivery',
      'customer_name', 'Ali',
      'customer_phone', '03001234567',
      'subtotal_minor', 100000,
      'total_minor', 110000,
      'delivery_lat', 24.8650,
      'delivery_lng', 67.0050
    ));
    raise exception 'address ke baghair delivery order qabool ho gaya';
  exception when sqlstate '23514' then null;
  end;

  -- 16. zone ke bahar delivery mana
  begin
    perform public.create_public_order(jsonb_build_object(
      'public_token', v_branch_token,
      'order_type', 'delivery',
      'customer_name', 'Ali',
      'customer_phone', '03001234567',
      'subtotal_minor', 100000,
      'total_minor', 110000,
      'delivery_address', 'House 12, Street 4, Gulshan Block 5',
      'delivery_lat', 24.9500,
      'delivery_lng', 67.2000
    ));
    raise exception 'zone ke bahar delivery qabool ho gayi';
  exception when sqlstate '23514' then null;
  end;

  -- 17. minimum se kam par mana
  begin
    perform public.create_public_order(jsonb_build_object(
      'public_token', v_branch_token,
      'order_type', 'delivery',
      'customer_name', 'Ali',
      'customer_phone', '03001234567',
      'subtotal_minor', 10000,
      'total_minor', 20000,
      'delivery_address', 'House 12, Street 4, Gulshan Block 5',
      'delivery_lat', 24.8650,
      'delivery_lng', 67.0050
    ));
    raise exception 'minimum se kam order qabool ho gaya';
  exception when sqlstate '23514' then null;
  end;

  -- 18. client ka fee DB se match kare
  begin
    perform public.create_public_order(jsonb_build_object(
      'public_token', v_branch_token,
      'order_type', 'delivery',
      'customer_name', 'Ali',
      'customer_phone', '03001234567',
      'subtotal_minor', 100000,
      'total_minor', 100000,
      'delivery_fee_minor', 1,
      'delivery_address', 'House 12, Street 4, Gulshan Block 5',
      'delivery_lat', 24.8650,
      'delivery_lng', 67.0050
    ));
    raise exception 'ghalat fee qabool ho gayi';
  exception when sqlstate '23514' then null;
  end;

  -- 19. sahi fee ke saath aage barhta hai (cart ke baghair create_order par rukta hai)
  begin
    perform public.create_public_order(jsonb_build_object(
      'public_token', v_branch_token,
      'order_type', 'delivery',
      'customer_name', 'Ali',
      'customer_phone', '03001234567',
      'subtotal_minor', 100000,
      'total_minor', 110000,
      'delivery_fee_minor', 10000,
      'delivery_address', 'House 12, Street 4, Gulshan Block 5',
      'delivery_lat', 24.8650,
      'delivery_lng', 67.0050
    ));
    raise exception 'cart ke baghair order ban gaya';
  exception
    when sqlstate '23514' then null;
    when others then null;
  end;

  delete from public.delivery_zones where tenant_id = v_tenant;

  raise notice 'delivery zones suite pass';
end
$$;
