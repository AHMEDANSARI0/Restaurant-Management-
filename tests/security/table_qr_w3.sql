-- Phase 46.5 — QR table: signed token context, rounds, order-again, abuse log.

do $$
declare
  v_tenant uuid := '11111111-1111-1111-1111-111111111111';
  v_branch uuid := 'a1111111-1111-1111-1111-111111111111';
  v_table uuid;
  v_json jsonb;
  v_int integer;
  v_rec record;
begin
  select id into v_table from public.dining_tables
  where tenant_id = v_tenant and branch_id = v_branch and is_active limit 1;
  if v_table is null then
    raise exception 'seed table mojood nahi';
  end if;

  delete from public.ordering_settings where tenant_id = v_tenant;

  -- 1. context: token ke teen ids sahi hon to data milta hai
  v_json := public.table_qr_context(jsonb_build_object(
    'tenant_id', v_tenant, 'branch_id', v_branch, 'table_id', v_table
  ));
  if (v_json ->> 'table_id')::uuid <> v_table then
    raise exception 'context mein table ghalat';
  end if;
  if (v_json ->> 'tenant_ slug') is not null then
    raise exception 'typo guard';
  end if;
  if (v_json ->> 'staff_approval')::boolean then
    raise exception 'default staff approval off hona chahiye';
  end if;

  -- 2. adhoora token mana
  begin
    perform public.table_qr_context(jsonb_build_object('tenant_id', v_tenant));
    raise exception 'adhoora token qabool ho gaya';
  exception
    when sqlstate '22023' then null;
  end;

  -- 3. doosre branch ki table -> context nahi
  begin
    perform public.table_qr_context(jsonb_build_object(
      'tenant_id', v_tenant,
      'branch_id', 'a2222222-2222-2222-2222-222222222222',
      'table_id', v_table
    ));
    raise exception 'doosre branch ke saath table mil gayi';
  exception
    when sqlstate 'P0002' then null;
  end;

  -- 4. staff approval setting turn on
  v_json := public.ordering_settings_save(jsonb_build_object(
    'tenant_id', v_tenant, 'qr_staff_approval', true, 'qr_max_rounds_per_hour', 2
  ));
  v_json := public.table_qr_context(jsonb_build_object(
    'tenant_id', v_tenant, 'branch_id', v_branch, 'table_id', v_table
  ));
  if not (v_json ->> 'staff_approval')::boolean then
    raise exception 'staff approval setting nahi aayi';
  end if;
  if (v_json ->> 'max_rounds_per_hour')::int <> 2 then
    raise exception 'rounds limit ghalat: %', v_json ->> 'max_rounds_per_hour';
  end if;

  -- 5. rounds: table par order banate hain
  for v_int in 1..2 loop
    select * into v_rec from public.create_order(jsonb_build_object(
      'tenant_id', v_tenant,
      'branch_id', v_branch,
      'business_date', current_date,
      'client_order_id', gen_random_uuid(),
      'idempotency_key', 'qr-round-' || v_int || '-' || gen_random_uuid()::text,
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
      'table_id', v_table,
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
    update public.orders set table_id = v_table, public_token = gen_random_uuid() where id = v_rec.order_id;
  end loop;

  v_json := public.table_qr_rounds(jsonb_build_object('tenant_id', v_tenant, 'table_id', v_table));
  if jsonb_array_length(v_json -> 'rounds') < 2 then
    raise exception 'rounds list khaali: %', v_json;
  end if;
  if (v_json ->> 'rounds_last_hour')::int < 2 then
    raise exception 'rounds count ghalat';
  end if;
  -- limit 2 -> is waqt naya order nahi
  if (v_json ->> 'can_order')::boolean then
    raise exception 'abuse limit kaam nahi ki';
  end if;

  -- 6. order again: pichle order ki lines + refill policy
  update public.menu_items set refill_policy = 'free_limited', refill_limit = 1
  where id = 'cc000000-0000-0000-0000-000000000001';

  v_json := public.table_last_order(jsonb_build_object('tenant_id', v_tenant, 'table_id', v_table));
  if jsonb_array_length(v_json -> 'items') < 1 then
    raise exception 'order again items khaali';
  end if;
  if ((v_json -> 'items' -> 0) ->> 'refill_policy') <> 'free_limited' then
    raise exception 'refill policy nahi aayi';
  end if;
  -- 1 unit order hui thi -> poora refill free (limit 1 tak)
  if ((v_json -> 'items' -> 0) ->> 'refill_allowed_qty_milli')::int <> 1000 then
    raise exception 'refill limit ghalat: %', (v_json -> 'items' -> 0) ->> 'refill_allowed_qty_milli';
  end if;

  -- 7. abuse log + no delete
  perform public.qr_log_attempt(jsonb_build_object(
    'tenant_id', v_tenant, 'branch_id', v_branch, 'table_id', v_table,
    'outcome', 'rate_limited', 'reason', 'rounds', 'ip_hash', 'abcd'
  ));
  select count(*) into v_int from public.qr_attempts where tenant_id = v_tenant;
  if v_int < 1 then
    raise exception 'attempt log nahi hua';
  end if;

  delete from public.qr_attempts where tenant_id = v_tenant;
  select count(*) into v_int from public.qr_attempts where tenant_id = v_tenant;
  if v_int < 1 then
    raise exception 'attempt log delete ho gaya — history nahi mitni chahiye';
  end if;

  -- 8. ghair-mojood tenant par context nahi
  begin
    perform public.table_qr_context(jsonb_build_object(
      'tenant_id', '99999999-9999-9999-9999-999999999999',
      'branch_id', v_branch, 'table_id', v_table
    ));
    raise exception 'ghair-mojood tenant par context mil gaya';
  exception
    when sqlstate 'P0002' then null;
  end;
end
$$;
