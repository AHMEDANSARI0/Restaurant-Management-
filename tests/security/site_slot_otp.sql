-- Phase 48.6 — website order: time slot + risk-based OTP (DB gate).

do $$
declare
  v_tenant uuid := 'e0000000-0000-0000-0000-000000000001';
  v_branch uuid := 'e0000000-0000-0000-0000-000000000002';
  v_cat uuid := 'e0000000-0000-0000-0000-000000000003';
  v_item uuid := 'e0000000-0000-0000-0000-000000000004';
  v_out jsonb;
  v_token uuid;
  v_challenge uuid;
  v_status jsonb;
  v_slot timestamptz;
begin
  insert into public.tenants (id, slug, name, status)
  values (v_tenant, 'slot-suite', 'Slot Suite', 'active');

  insert into public.branches (id, tenant_id, name, public_token, online_ordering_enabled)
  values (v_branch, v_tenant, 'Main', 'e0000000-0000-0000-0000-0000000000aa', true);

  insert into public.menu_categories (id, tenant_id, name) values (v_cat, v_tenant, 'Karahi');
  insert into public.menu_items (id, tenant_id, category_id, name, base_price_minor)
  values (v_item, v_tenant, v_cat, 'Karahi', 100000);

  -- OTP threshold 3,000 (Rs 3,000) — us se ooper OTP lazmi
  insert into public.ordering_settings (tenant_id, otp_threshold_minor, lead_time_minutes, slot_interval_minutes)
  values (v_tenant, 300000, 20, 15)
  on conflict (tenant_id) do update set otp_threshold_minor = 300000;

  -- ---------- 1. slot: maazi ka waqt mana ----------
  begin
    perform public.site_place_order(jsonb_build_object(
      'slug', 'slot-suite', 'customer_name', 'Ali', 'customer_phone', '03001234567',
      'order_type', 'takeaway', 'requested_for', (now() - interval '30 minutes')::text,
      'items', jsonb_build_array(jsonb_build_object('itemId', v_item, 'quantity', 1))
    ));
    raise exception 'maazi ka slot qabool ho gaya';
  exception
    when sqlstate '22023' then null;
  end;

  -- 14 din se aage mana
  begin
    perform public.site_place_order(jsonb_build_object(
      'slug', 'slot-suite', 'customer_name', 'Ali', 'customer_phone', '03001234567',
      'order_type', 'takeaway', 'requested_for', (now() + interval '20 days')::text,
      'items', jsonb_build_array(jsonb_build_object('itemId', v_item, 'quantity', 1))
    ));
    raise exception '20 din baad ka slot qabool ho gaya';
  exception
    when sqlstate '22023' then null;
  end;

  -- ---------- 2. sahi slot order par likhta hai ----------
  v_slot := date_trunc('hour', now() + interval '3 hours') + interval '30 minutes';

  v_out := public.site_place_order(jsonb_build_object(
    'slug', 'slot-suite', 'customer_name', 'Ali', 'customer_phone', '03001234567',
    'order_type', 'takeaway', 'requested_for', v_slot::text,
    'items', jsonb_build_array(jsonb_build_object('itemId', v_item, 'quantity', 1))
  ));

  if (v_out ->> 'requested_for')::timestamptz <> v_slot then
    raise exception 'jawab mein slot ghalat: %', v_out ->> 'requested_for';
  end if;

  v_token := (v_out ->> 'public_token')::uuid;
  v_status := public.public_order_status(v_token);
  if (v_status ->> 'requested_for')::timestamptz <> v_slot then
    raise exception 'public status mein slot nahi: %', v_status -> 'requested_for';
  end if;

  -- slot ke baghair bhi order chalta hai (jaldi wala)
  v_out := public.site_place_order(jsonb_build_object(
    'slug', 'slot-suite', 'customer_name', 'Sara', 'customer_phone', '03211234567',
    'order_type', 'takeaway',
    'items', jsonb_build_array(jsonb_build_object('itemId', v_item, 'quantity', 1))
  ));
  if (v_out ->> 'requested_for') is not null then
    raise exception 'bina slot ke bhi slot likh diya';
  end if;

  -- ---------- 3. OTP: threshold se ooper bina code mana ----------
  begin
    perform public.site_place_order(jsonb_build_object(
      'slug', 'slot-suite', 'customer_name', 'Bilal', 'customer_phone', '03331234567',
      'order_type', 'takeaway',
      'items', jsonb_build_array(jsonb_build_object('itemId', v_item, 'quantity', 4))
    ));
    raise exception 'Rs 4,000 ka order bina OTP chala gaya';
  exception
    when others then
      if sqlerrm not like '%otp is required%' then
        raise exception 'galat wajah se ruka: %', sqlerrm;
      end if;
  end;

  -- challenge banao (phone hash app deta hai)
  v_challenge := ((public.site_otp_issue(jsonb_build_object(
    'tenant_slug', 'slot-suite', 'phone_hash', repeat('a', 64), 'code', '4321'
  )) ->> 'challenge_id'))::uuid;

  -- ghalat code
  begin
    perform public.site_place_order(jsonb_build_object(
      'slug', 'slot-suite', 'customer_name', 'Bilal', 'customer_phone', '03331234567',
      'order_type', 'takeaway',
      'otp_challenge_id', v_challenge, 'otp_code', '0000', 'phone_hash', repeat('a', 64),
      'items', jsonb_build_array(jsonb_build_object('itemId', v_item, 'quantity', 4))
    ));
    raise exception 'ghalat OTP code se order ban gaya';
  exception
    when others then
      if sqlerrm not like '%otp code is wrong%' then
        raise exception 'ghalat wajah: %', sqlerrm;
      end if;
  end;

  -- doosre number ka hash mana
  begin
    perform public.site_place_order(jsonb_build_object(
      'slug', 'slot-suite', 'customer_name', 'Bilal', 'customer_phone', '03331234567',
      'order_type', 'takeaway',
      'otp_challenge_id', v_challenge, 'otp_code', '4321', 'phone_hash', repeat('b', 64),
      'items', jsonb_build_array(jsonb_build_object('itemId', v_item, 'quantity', 4))
    ));
    raise exception 'doosre number ke hash par order ban gaya';
  exception
    when others then
      if sqlerrm not like '%issued for another number%' then
        raise exception 'ghalat wajah: %', sqlerrm;
      end if;
  end;

  -- sahi code — order ban jata hai
  v_out := public.site_place_order(jsonb_build_object(
    'slug', 'slot-suite', 'customer_name', 'Bilal', 'customer_phone', '03331234567',
    'order_type', 'takeaway',
    'otp_challenge_id', v_challenge, 'otp_code', '4321', 'phone_hash', repeat('a', 64),
    'items', jsonb_build_array(jsonb_build_object('itemId', v_item, 'quantity', 4))
  ));
  if (v_out ->> 'total_minor')::bigint <> 400000 then
    raise exception 'OTP ke baad total ghalat: %', v_out;
  end if;

  -- wohi code dobara nahi chalta
  begin
    perform public.site_place_order(jsonb_build_object(
      'slug', 'slot-suite', 'customer_name', 'Kamran', 'customer_phone', '03451234567',
      'order_type', 'takeaway',
      'otp_challenge_id', v_challenge, 'otp_code', '4321', 'phone_hash', repeat('a', 64),
      'items', jsonb_build_array(jsonb_build_object('itemId', v_item, 'quantity', 4))
    ));
    raise exception 'aik hi OTP code do dafa chala';
  exception
    when others then
      if sqlerrm not like '%already used%' then
        raise exception 'ghalat wajah: %', sqlerrm;
      end if;
  end;

  -- ---------- 4. threshold se neeche OTP nahi chahiye ----------
  v_out := public.site_place_order(jsonb_build_object(
    'slug', 'slot-suite', 'customer_name', 'Nadia', 'customer_phone', '03551234567',
    'order_type', 'takeaway',
    'items', jsonb_build_array(jsonb_build_object('itemId', v_item, 'quantity', 2))
  ));
  if (v_out ->> 'total_minor')::bigint <> 200000 then
    raise exception 'chhota order ghalat: %', v_out;
  end if;

  raise notice 'site_slot_otp: OK';
end
$$;
