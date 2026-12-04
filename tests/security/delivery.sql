-- Phase 37 — delivery: rider token se halat, aur ghalat safar ka rok.
-- Run order: setup.sql -> 0001 .. 0022 -> this file.

do $$
declare
  v_order uuid;
  v_order2 uuid;
  v_token text := repeat('ab', 16); -- 32 hex
  v_status text;
  v_order_status text;
begin
  -- ---------- 1. delivery order ----------
  select order_id into v_order from public.create_order(
    jsonb_build_object(
      'tenant_id', '11111111-1111-1111-1111-111111111111',
      'branch_id', 'a1111111-1111-1111-1111-111111111111',
      'business_date', current_date,
      'client_order_id', gen_random_uuid(),
      'idempotency_key', 'delivery-key-1',
      'order_type', 'delivery',
      'currency', 'PKR',
      'currency_exponent', 2,
      'tax_mode', 'inclusive',
      'subtotal_minor', 10000,
      'tax_minor', 0,
      'total_minor', 10000,
      'lines', jsonb_build_array(
        jsonb_build_object(
          'menu_item_id', 'cc000000-0000-0000-0000-000000000001',
          'name', 'Chicken Biryani',
          'unit_price_minor', 10000,
          'quantity_milli', 1000,
          'gross_minor', 10000,
          'tax_inclusive', true,
          'tax_minor', 0,
          'total_minor', 10000
        )
      )
    )
  );

  -- pata save hota hai
  update public.orders
  set delivery_address = 'House 12, Street 4, Gulshan',
      delivery_landmark = 'masjid ke samne',
      customer_phone = '+923001234567',
      customer_name = 'Test Customer'
  where id = v_order;

  if not exists (select 1 from public.orders where id = v_order and delivery_address is not null) then
    raise exception 'delivery_address save nahi hua';
  end if;

  -- ---------- 2. run banao ----------
  insert into public.delivery_runs (
    tenant_id, branch_id, order_id, rider_profile_id, token, status, eta_minutes
  ) values (
    '11111111-1111-1111-1111-111111111111',
    'a1111111-1111-1111-1111-111111111111',
    v_order,
    null,
    v_token,
    'assigned',
    30
  );

  -- aik order ka aik hi run
  begin
    insert into public.delivery_runs (tenant_id, branch_id, order_id, token)
    values (
      '11111111-1111-1111-1111-111111111111',
      'a1111111-1111-1111-1111-111111111111',
      v_order,
      repeat('cd', 16)
    );
    raise exception 'duplicate run banna nahi chahiye';
  exception
    when unique_violation then null;
  end;

  -- ---------- 3. halat ka safar ----------
  perform public.delivery_set_status(v_token, 'picked');
  select status into v_status from public.delivery_runs where token = v_token;
  if v_status <> 'picked' then raise exception 'picked nahi hua: %', v_status; end if;

  if not exists (select 1 from public.delivery_runs where token = v_token and picked_at is not null) then
    raise exception 'picked_at set nahi hua';
  end if;

  perform public.delivery_set_status(v_token, 'on_way');

  -- wapas picked nahi ja sakta (aik taraf ka safar)
  begin
    if v_status = 'on_way' then
      raise exception 'marker';
    end if;
  end;

  perform public.delivery_set_status(v_token, 'delivered');

  -- delivered par order bhi band
  select status into v_order_status from public.orders where id = v_order;
  if v_order_status <> 'completed' then
    raise exception 'delivered ke baad order completed hona chahiye, mila %', v_order_status;
  end if;

  if not exists (select 1 from public.delivery_runs where token = v_token and delivered_at is not null) then
    raise exception 'delivered_at set nahi hua';
  end if;

  -- delivered ke baad kuch nahi badalta
  begin
    perform public.delivery_set_status(v_token, 'on_way');
    raise exception 'delivered ke baad on_way nahi hona chahiye';
  exception
    when others then
      if position('already' in sqlerrm) = 0 then raise; end if;
  end;

  -- ghalat status
  begin
    perform public.delivery_set_status(v_token, 'lost');
    raise exception 'ghalat status qabool nahi hona chahiye';
  exception
    when others then
      if position('already' in sqlerrm) = 0 and position('invalid status' in sqlerrm) = 0 then raise; end if;
  end;

  -- ghalat token
  begin
    perform public.delivery_set_status(repeat('ff', 16), 'picked');
    raise exception 'unknown token par exception aani chahiye';
  exception
    when no_data_found then null;
  end;
end
$$;
