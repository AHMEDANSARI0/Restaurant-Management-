-- Phase 46.4 — online ordering: settings, slots, risk-based OTP, guest data export/anonymize.

do $$
declare
  v_tenant uuid := '11111111-1111-1111-1111-111111111111';
  v_slug text;
  v_json jsonb;
  v_slots integer;
  v_challenge uuid;
  v_order uuid;
  v_token uuid;
  v_int integer;
  v_a text;
  v_b text;
  v_c text;
  v_money bigint;
  v_note text;
  v_rec record;
  v_slot timestamptz;
begin
  select slug into v_slug from public.tenants where id = v_tenant;
  if v_slug is null then
    raise exception 'seed tenant mojood nahi';
  end if;

  delete from public.ordering_settings where tenant_id = v_tenant;

  -- 1. defaults jab tak koi setting save na ho
  v_json := public.ordering_settings_get(jsonb_build_object('tenant_id', v_tenant));
  if (v_json ->> 'slot_interval_minutes')::int <> 15 then
    raise exception 'default slot interval ghalat: %', v_json;
  end if;
  if (v_json ->> 'busy_paused')::boolean then
    raise exception 'default busy nahi hona chahiye';
  end if;

  -- 2. save + read back
  v_json := public.ordering_settings_save(jsonb_build_object(
    'tenant_id', v_tenant,
    'busy_paused', false,
    'slot_interval_minutes', 30,
    'lead_time_minutes', 45,
    'slot_horizon_days', 1,
    'otp_threshold_minor', 300000,
    'otp_attempts_limit', 2,
    'tracking_whatsapp', false
  ));
  if (v_json ->> 'slot_interval_minutes')::int <> 30 then
    raise exception 'save ke baad interval ghalat';
  end if;
  if (v_json ->> 'tracking_whatsapp')::boolean then
    raise exception 'tracking_whatsapp save nahi hua';
  end if;

  -- 3. ghalat interval mana
  begin
    perform public.ordering_settings_save(jsonb_build_object('tenant_id', v_tenant, 'slot_interval_minutes', 1));
    raise exception 'ghalat interval qabool ho gaya';
  exception
    when sqlstate '22023' then null;
  end;

  -- 4. slots: lead time ke baad, interval par
  v_json := public.site_order_slots(jsonb_build_object('tenant_slug', v_slug, 'days', 1));
  v_slots := jsonb_array_length(v_json -> 'slots');
  if v_slots < 1 then
    raise exception 'slots nahi bane: %', v_json;
  end if;
  if (v_json ->> 'busy')::boolean then
    raise exception 'slots ke waqt busy nahi tha';
  end if;

  -- pehla slot 45 minute se kam nahi ho sakta
  if ((v_json -> 'slots' -> 0 ->> 'at')::timestamptz) < now() + interval '44 minutes' then
    raise exception 'pehla slot lead time se pehle ka hai: %', v_json -> 'slots' -> 0;
  end if;

  -- 5. busy pause -> slots khaali + note
  perform public.ordering_settings_save(jsonb_build_object(
    'tenant_id', v_tenant, 'busy_paused', true, 'busy_note', 'Kitchen bhar gaya hai — 30 minute',
    'slot_interval_minutes', 30, 'lead_time_minutes', 45
  ));

  v_json := public.site_order_slots(jsonb_build_object('tenant_slug', v_slug));
  if not (v_json ->> 'busy')::boolean then
    raise exception 'busy state nahi aya';
  end if;
  if jsonb_array_length(v_json -> 'slots') <> 0 then
    raise exception 'busy hone par slots nahi dikhne chahiye';
  end if;
  if (v_json ->> 'note') not like 'Kitchen%' then
    raise exception 'busy note ghalat: %', v_json ->> 'note';
  end if;

  select public.site_ordering_status(v_slug) into v_json;
  if not (v_json ->> 'busy')::boolean then
    raise exception 'status par busy nahi aya';
  end if;

  -- busy hata dein
  perform public.ordering_settings_save(jsonb_build_object(
    'tenant_id', v_tenant, 'otp_threshold_minor', 300000, 'otp_attempts_limit', 2,
    'slot_interval_minutes', 30, 'lead_time_minutes', 45
  ));

  -- 6. OTP decision: chhoti order par nahi
  v_json := public.site_otp_need(jsonb_build_object('tenant_slug', v_slug, 'total_minor', 100000));
  if (v_json ->> 'otp_required')::boolean then
    raise exception 'chhoti order par OTP maangi gayi';
  end if;

  -- bari order par haan
  v_json := public.site_otp_need(jsonb_build_object('tenant_slug', v_slug, 'total_minor', 300000));
  if not (v_json ->> 'otp_required')::boolean then
    raise exception 'bari order par OTP nahi maangi';
  end if;
  if (v_json ->> 'reason') <> 'amount' then
    raise exception 'reason amount nahi: %', v_json ->> 'reason';
  end if;

  -- bohat attempts par bhi
  v_json := public.site_otp_need(jsonb_build_object(
    'tenant_slug', v_slug, 'total_minor', 5000, 'recent_attempts', 2
  ));
  if not (v_json ->> 'otp_required')::boolean or (v_json ->> 'reason') <> 'attempts' then
    raise exception 'attempts par OTP nahi maangi: %', v_json;
  end if;

  -- 7. OTP issue / verify
  v_json := public.site_otp_issue(jsonb_build_object(
    'tenant_slug', v_slug, 'phone_hash', 'hash-03001234567', 'code', '4321'
  ));
  v_challenge := (v_json ->> 'challenge_id')::uuid;
  if v_challenge is null then
    raise exception 'challenge nahi bani';
  end if;

  -- code table mein plain nahi
  select code_hash into v_note from public.order_otp where id = v_challenge;
  if v_note = '4321' then
    raise exception 'code plain save ho gaya';
  end if;

  -- ghalat code -> ok=false + attempt count barhta hai (persist hota hai)
  v_json := public.site_otp_verify(jsonb_build_object(
    'tenant_id', v_tenant, 'challenge_id', v_challenge, 'code', '0000'
  ));
  if (v_json ->> 'ok')::boolean then
    raise exception 'ghalat code qabool ho gaya';
  end if;
  if (v_json ->> 'reason') <> 'wrong_code' then
    raise exception 'ghalat code ka reason nahi aya: %', v_json;
  end if;
  select attempts into v_int from public.order_otp where id = v_challenge;
  if v_int < 1 then
    raise exception 'attempt count nahi barha';
  end if;

  -- sahi code
  v_json := public.site_otp_verify(jsonb_build_object(
    'tenant_id', v_tenant, 'challenge_id', v_challenge, 'code', '4321'
  ));
  if not (v_json ->> 'ok')::boolean then
    raise exception 'sahi code fail ho gaya';
  end if;

  -- dobara use nahi hota
  begin
    perform public.site_otp_verify(jsonb_build_object(
      'tenant_id', v_tenant, 'challenge_id', v_challenge, 'code', '4321'
    ));
    raise exception 'ek hi code dobara chal gaya';
  exception
    when sqlstate '22023' then null;
  end;

  -- 8. guest data: export + anonymize
  -- band order seed mein nahi — khud banate hain (website_marketing.sql jaisa payload)
  select * into v_rec from public.create_order(jsonb_build_object(
    'tenant_id', v_tenant,
    'branch_id', 'a1111111-1111-1111-1111-111111111111',
    'business_date', current_date,
    'client_order_id', gen_random_uuid(),
    'idempotency_key', 'w2-export-' || gen_random_uuid()::text,
    'order_type', 'takeaway',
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
      'menu_item_id', 'cc000000-0000-0000-0000-000000000001',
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

  v_order := v_rec.order_id;
  update public.orders set status = 'served' where id = v_order;

  update public.orders
  set customer_name = 'Sara', customer_phone = '03001234567', notes = 'Ghar par call karein',
      public_token = coalesce(public_token, gen_random_uuid())
  where id = v_order;

  select public_token into v_token from public.orders where id = v_order;

  v_json := public.site_data_export(jsonb_build_object('order_token', v_token));
  if (v_json ->> 'customer_name') <> 'Sara' then
    raise exception 'export mein naam nahi aya: %', v_json;
  end if;
  if jsonb_array_length(v_json -> 'items') < 1 then
    raise exception 'export mein items nahi aye';
  end if;
  if (v_json ->> 'total_minor') is null then
    raise exception 'export mein total nahi aya';
  end if;

  v_json := public.site_data_anonymize(jsonb_build_object('order_token', v_token));
  if not (v_json ->> 'ok')::boolean then
    raise exception 'anonymize fail';
  end if;

  select customer_name, customer_phone, notes, total_minor into v_a, v_b, v_c, v_money
  from public.orders where id = v_order;
  if v_a is not null or v_b is not null then
    raise exception 'anonymize ke baad naam/phone reh gaya';
  end if;
  if v_c is not null then
    raise exception 'anonymize ke baad notes reh gaye';
  end if;
  if v_money is null then
    raise exception 'anonymize ne hisaab bigad diya';
  end if;

  -- 8b. slot: maazi ka waqt mana, aage ka qabool
  begin
    perform public.public_order_slot_check(now() - interval '1 hour');
    raise exception 'maazi ka slot qabool ho gaya';
  exception
    when sqlstate '22023' then null;
  end;

  begin
    perform public.public_order_slot_check(now() + interval '30 days');
    raise exception 'bohat door ka slot qabool ho gaya';
  exception
    when sqlstate '22023' then null;
  end;

  perform public.public_order_set_slot(v_order, now() + interval '2 hours');
  select requested_for into v_slot from public.orders where id = v_order;
  if v_slot is null then
    raise exception 'slot order par save nahi hua';
  end if;

  -- 9. ghair-mojood tenant
  begin
    perform public.site_order_slots(jsonb_build_object('tenant_slug', 'koi-nahi'));
    raise exception 'ghair-mojood tenant par slots mile';
  exception
    when sqlstate 'P0002' then null;
  end;
end
$$;
