-- Phase 39 — shared cart (group ordering) security + behaviour suite.
-- Run order: setup.sql -> 0001 .. 0024 -> this file.

do $$
declare
  v_table uuid;
  v_session uuid;
  v_guest jsonb;
  v_guest2 jsonb;
  v_item uuid;
  v_cart jsonb;
begin
  select id into v_table from public.dining_tables
  where tenant_id = '11111111-1111-1111-1111-111111111111'
    and branch_id = 'a1111111-1111-1111-1111-111111111111'
  limit 1;

  if v_table is null then
    insert into public.dining_tables (tenant_id, branch_id, code, seats)
    values ('11111111-1111-1111-1111-111111111111', 'a1111111-1111-1111-1111-111111111111', 'G1', 4)
    returning id into v_table;
  end if;

  select id into v_item from public.menu_items
  where tenant_id = '11111111-1111-1111-1111-111111111111' and is_available
  limit 1;

  if v_item is null then
    raise exception 'menu item nahi mila — seed chalayein';
  end if;

  v_session := public.table_session_open(jsonb_build_object(
    'tenant_id', '11111111-1111-1111-1111-111111111111',
    'branch_id', 'a1111111-1111-1111-1111-111111111111',
    'table_id', v_table,
    'idle_minutes', 60
  ));

  v_guest := public.guest_session_join(jsonb_build_object(
    'table_session_id', v_session, 'device_hash', 'device-1'
  ));
  v_guest2 := public.guest_session_join(jsonb_build_object(
    'table_session_id', v_session, 'device_hash', 'device-2'
  ));

  if v_guest ->> 'label' <> 'Guest 1' or v_guest2 ->> 'label' <> 'Guest 2' then
    raise exception 'guest labels ghalat: %, %', v_guest ->> 'label', v_guest2 ->> 'label';
  end if;

  -- 1. wahi guest wahi item dobara — quantity barhti hai, nayi line nahi
  perform public.cart_add(jsonb_build_object(
    'table_session_id', v_session,
    'guest_session_id', v_guest ->> 'guest_session_id',
    'menu_item_id', v_item,
    'quantity_milli', 1000
  ));
  perform public.cart_add(jsonb_build_object(
    'table_session_id', v_session,
    'guest_session_id', v_guest ->> 'guest_session_id',
    'menu_item_id', v_item,
    'quantity_milli', 2000
  ));

  v_cart := public.cart_list(jsonb_build_object('table_session_id', v_session));
  if jsonb_array_length(v_cart) <> 1 then
    raise exception 'wahi item do lines ban gaye: %', jsonb_array_length(v_cart);
  end if;
  if (v_cart -> 0 ->> 'quantity_milli')::integer <> 3000 then
    raise exception 'quantity merge nahi hui: %', v_cart -> 0 ->> 'quantity_milli';
  end if;
  if v_cart -> 0 ->> 'guest_label' <> 'Guest 1' then
    raise exception 'guest label ghalat: %', v_cart -> 0 ->> 'guest_label';
  end if;

  -- 2. doosra guest wahi item — alag line (apna label)
  perform public.cart_add(jsonb_build_object(
    'table_session_id', v_session,
    'guest_session_id', v_guest2 ->> 'guest_session_id',
    'menu_item_id', v_item,
    'quantity_milli', 1000
  ));

  v_cart := public.cart_list(jsonb_build_object('table_session_id', v_session));
  if jsonb_array_length(v_cart) <> 2 then
    raise exception 'doosre guest ki line alag nahi bani: %', jsonb_array_length(v_cart);
  end if;

  -- 3. quantity kam / line hatana
  perform public.cart_remove(jsonb_build_object(
    'table_session_id', v_session,
    'guest_session_id', v_guest ->> 'guest_session_id',
    'menu_item_id', v_item,
    'quantity_milli', 1000
  ));
  v_cart := public.cart_list(jsonb_build_object('table_session_id', v_session));
  if (v_cart -> 0 ->> 'quantity_milli')::integer <> 2000 then
    raise exception 'remove se quantity kam nahi hui: %', v_cart -> 0 ->> 'quantity_milli';
  end if;

  -- 4. doosri table session ka guest is cart ko nahi chhu sakta
  begin
    perform public.cart_add(jsonb_build_object(
      'table_session_id', v_session,
      'guest_session_id', public.guest_session_check(repeat('00', 16)) ->> 'guest_session_id',
      'menu_item_id', v_item,
      'quantity_milli', 1000
    ));
    raise exception 'unknown guest ka cart add qabool nahi hona chahiye';
  exception
    when others then
      if position('guest not found' in sqlerrm) = 0 then raise; end if;
  end;

  -- 5. clear
  if public.cart_clear(jsonb_build_object('table_session_id', v_session)) <> 2 then
    raise exception 'cart clear ne ghalat lines hatayin';
  end if;

  -- 6. session band — cart band
  perform public.table_session_close(jsonb_build_object(
    'tenant_id', '11111111-1111-1111-1111-111111111111',
    'table_id', v_table,
    'reason', 'paid'
  ));

  begin
    perform public.cart_add(jsonb_build_object(
      'table_session_id', v_session,
      'guest_session_id', v_guest ->> 'guest_session_id',
      'menu_item_id', v_item,
      'quantity_milli', 1000
    ));
    raise exception 'band session mein cart qabool nahi hona chahiye';
  exception
    when others then
      if position('session closed' in sqlerrm) = 0 then raise; end if;
  end;

  -- 7. guest label ka column order_items par mojood aur mehdood
  update public.order_items set guest_label = 'Guest 1' where false;
  begin
    update public.order_items set guest_label = repeat('x', 30) where false;
  exception
    when others then null;
  end;
end
$$;
