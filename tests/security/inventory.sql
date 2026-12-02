-- Phase 8: inventory ledger, recipe consumption, reversal, auto-86 and reports.
-- Run order: setup.sql -> 0001 .. 0011 -> this file (fresh database).

grant select, insert, update, delete on all tables in schema public to authenticated, anon;
grant execute on all functions in schema public to authenticated, anon;

create or replace function pg_temp.stock_of(p_ingredient uuid, p_branch uuid default 'a1111111-1111-1111-1111-111111111111')
returns bigint
language sql
as $$
  select coalesce(
    (select stock_milli from public.ingredient_stock
     where tenant_id = '11111111-1111-1111-1111-111111111111'
       and branch_id = p_branch and ingredient_id = p_ingredient),
    0
  );
$$;

create or replace function pg_temp.order_payload(p_key text, p_items jsonb)
returns jsonb
language sql
as $$
  select jsonb_build_object(
    'tenant_id', '11111111-1111-1111-1111-111111111111',
    'branch_id', 'a1111111-1111-1111-1111-111111111111',
    'business_date', current_date,
    'client_order_id', gen_random_uuid(),
    'idempotency_key', p_key,
    'order_type', 'takeaway',
    'currency', 'PKR',
    'currency_exponent', 2,
    'tax_mode', 'inclusive',
    'subtotal_minor', 45000,
    'discount_minor', 0,
    'service_charge_minor', 0,
    'tax_minor', 0,
    'tip_minor', 0,
    'rounding_minor', 0,
    'total_minor', 45000,
    'tax_breakdown', '[]'::jsonb,
    'lines', p_items
  );
$$;

create or replace function pg_temp.biryani_lines(p_qty_milli integer)
returns jsonb
language sql
as $$
  select jsonb_build_array(
    jsonb_build_object(
      'menu_item_id', 'cc000000-0000-0000-0000-000000000001',
      'name', 'Chicken Biryani',
      'unit_price_minor', 45000,
      'quantity_milli', p_qty_milli,
      'gross_minor', 45000 * (p_qty_milli / 1000),
      'discount_minor', 0,
      'tax_rate_id', 'c1000000-0000-0000-0000-000000000001',
      'tax_name', 'GST 16%',
      'tax_rate_bps', 1600,
      'tax_inclusive', true,
      'tax_minor', 0,
      'total_minor', 45000 * (p_qty_milli / 1000),
      'modifiers', '[]'::jsonb
    )
  );
$$;

-- 1. Demo opening stock aur value ka hisaab
do $$
declare
  v_stock bigint;
  v_value bigint;
begin
  v_stock := pg_temp.stock_of('d1000000-0000-0000-0000-000000000001');
  if v_stock <> 30000000 then
    raise exception 'chicken opening stock should be 30 kg (30000000 milli), got %', v_stock;
  end if;

  -- 30 kg @ Rs 700/kg = Rs 21,000 = 2,100,000 paisa
  v_value := public.stock_value_minor(v_stock, 70000);
  if v_value <> 2100000 then
    raise exception 'stock value should be 2100000 paisa, got %', v_value;
  end if;

  if public.stock_value_minor(150000, 70000) <> 10500 then
    raise exception '150 g chicken should cost Rs 105 (10500 paisa)';
  end if;
end
$$;

-- 2. Food cost per item (recipe x cost)
do $$
declare r record;
begin
  select * into r from public.item_costing('11111111-1111-1111-1111-111111111111')
  where menu_item_id = 'cc000000-0000-0000-0000-000000000001';

  if not r.has_recipe then raise exception 'biryani should have a recipe'; end if;
  if r.cost_minor <> 20230 then raise exception 'biryani cost should be 20230 paisa, got %', r.cost_minor; end if;
  if r.margin_minor <> 24770 then raise exception 'margin should be 24770, got %', r.margin_minor; end if;
  if r.food_cost_bps <> 4496 then raise exception 'food cost bps should be 4496, got %', r.food_cost_bps; end if;

  -- recipe na hone par has_recipe false aur cost zero
  select * into r from public.item_costing('11111111-1111-1111-1111-111111111111')
  where menu_item_id = 'cc000000-0000-0000-0000-000000000010';
  if r.has_recipe then raise exception 'cola should not have a recipe'; end if;
  if r.cost_minor <> 0 then raise exception 'cola cost should be 0'; end if;
end
$$;

-- 3. Order dene par recipe ke mutabiq stock kam hota hai
do $$
declare
  v_chicken_before bigint := pg_temp.stock_of('d1000000-0000-0000-0000-000000000001');
  v_rice_before bigint := pg_temp.stock_of('d1000000-0000-0000-0000-000000000003');
  v_order record;
  v_chicken_after bigint;
  v_rice_after bigint;
  v_moves integer;
begin
  select * into v_order from public.create_order(pg_temp.order_payload('inv-order-1', pg_temp.biryani_lines(2000)));

  v_chicken_after := pg_temp.stock_of('d1000000-0000-0000-0000-000000000001');
  v_rice_after := pg_temp.stock_of('d1000000-0000-0000-0000-000000000003');

  -- 2 x 150 g chicken = 300 g = 300000 milli
  if v_chicken_before - v_chicken_after <> 300000 then
    raise exception 'chicken should drop by 300000 milli, dropped %', v_chicken_before - v_chicken_after;
  end if;

  -- 2 x 200 g rice = 400 g
  if v_rice_before - v_rice_after <> 400000 then
    raise exception 'rice should drop by 400000 milli, dropped %', v_rice_before - v_rice_after;
  end if;

  select count(*) into v_moves from public.stock_movements
  where reference_type = 'order_item' and kind = 'consumption'
    and reference_id in (select id from public.order_items where order_id = v_order.order_id);
  if v_moves <> 5 then
    raise exception 'biryani recipe has 5 ingredients, got % consumption rows', v_moves;
  end if;
end
$$;

-- 4. Void karne par stock wapas (reversal), dobara void se double na ho
do $$
declare
  v_order record;
  v_before record;
  v_after record;
  v_consume_id uuid;
  v_item_ref uuid;
  v_ing uuid;
begin
  select * into v_order from public.create_order(pg_temp.order_payload('inv-order-2', pg_temp.biryani_lines(1000)));

  select pg_temp.stock_of('d1000000-0000-0000-0000-000000000001') as chicken,
         pg_temp.stock_of('d1000000-0000-0000-0000-000000000006') as masala into v_before;

  if v_before.chicken >= 30000000 then
    raise exception 'order should have reduced stock before void';
  end if;

  perform public.transition_order_status(v_order.order_id, 'voided', null, 'test void');

  select pg_temp.stock_of('d1000000-0000-0000-0000-000000000001') as chicken,
         pg_temp.stock_of('d1000000-0000-0000-0000-000000000006') as masala into v_after;

  if v_after.chicken <> v_before.chicken + 150000 then
    raise exception 'void should return 150 g chicken, before % after %', v_before.chicken, v_after.chicken;
  end if;
  if v_after.masala <> v_before.masala + 8000 then
    raise exception 'void should return 8 g masala, before % after %', v_before.masala, v_after.masala;
  end if;

  select id, reference_id, ingredient_id into v_consume_id, v_item_ref, v_ing from public.stock_movements
  where kind = 'consumption' and reference_type = 'order_item'
    and reference_id in (select id from public.order_items where order_id = v_order.order_id)
  limit 1;

  if not exists (
    select 1 from public.stock_movements
    where kind = 'reversal' and reference_type = 'order_item'
      and reference_id = v_item_ref and ingredient_id = v_ing
  ) then
    raise exception 'void should write a reversal row for each consumption';
  end if;

  -- Dobara void ka koi rasta nahi, lekin status update dobara chale to bhi reversal duplicate na ho.
  update public.orders set status = 'voided' where id = v_order.order_id;

  if (select count(*) from public.stock_movements where kind = 'reversal' and reference_id = v_item_ref)
     <> (select count(distinct ingredient_id) from public.stock_movements
         where kind = 'reversal' and reference_id = v_item_ref) then
    raise exception 'reversal must never be written twice for the same ingredient';
  end if;
end
$$;

-- 5. Purchase / wastage / adjustment ledger
do $$
declare
  v_before bigint;
  v_mid bigint;
  v_after bigint;
  v_res record;
begin
  v_before := pg_temp.stock_of('d1000000-0000-0000-0000-000000000007');

  select * into v_res from public.inventory_record_movement(jsonb_build_object(
    'ingredient_id', 'd1000000-0000-0000-0000-000000000007',
    'branch_id', 'a1111111-1111-1111-1111-111111111111',
    'kind', 'purchase',
    'quantity_milli', 10000000,
    'unit_cost_minor', 12000,
    'supplier_id', 'd2000000-0000-0000-0000-000000000003',
    'note', 'atta 10 kg'
  ));
  v_mid := pg_temp.stock_of('d1000000-0000-0000-0000-000000000007');
  if v_mid <> v_before + 10000000 then raise exception 'purchase should add 10 kg'; end if;

  if (select cost_per_1000_minor from public.ingredients where id = 'd1000000-0000-0000-0000-000000000007') <> 12000 then
    raise exception 'purchase should refresh ingredient cost';
  end if;

  if v_res.value_minor <> 120000 then
    raise exception 'purchase value should be 120000 paisa (Rs 1200), got %', v_res.value_minor;
  end if;

  perform public.inventory_record_movement(jsonb_build_object(
    'ingredient_id', 'd1000000-0000-0000-0000-000000000007',
    'branch_id', 'a1111111-1111-1111-1111-111111111111',
    'kind', 'wastage',
    'quantity_milli', 2000000,
    'note', 'geela atta'
  ));
  v_after := pg_temp.stock_of('d1000000-0000-0000-0000-000000000007');
  if v_after <> v_mid - 2000000 then raise exception 'wastage should subtract 2 kg'; end if;

  -- adjustment negative bhi ho sakta hai
  perform public.inventory_record_movement(jsonb_build_object(
    'ingredient_id', 'd1000000-0000-0000-0000-000000000007',
    'branch_id', 'a1111111-1111-1111-1111-111111111111',
    'kind', 'adjustment',
    'quantity_milli', -500000,
    'note', 'galti theek'
  ));
  if pg_temp.stock_of('d1000000-0000-0000-0000-000000000007') <> v_after - 500000 then
    raise exception 'negative adjustment should reduce stock';
  end if;

  -- zero quantity / ghalat kind reject
  begin
    perform public.inventory_record_movement(jsonb_build_object(
      'ingredient_id', 'd1000000-0000-0000-0000-000000000007',
      'branch_id', 'a1111111-1111-1111-1111-111111111111',
      'kind', 'purchase', 'quantity_milli', 0));
    raise exception 'zero quantity should be rejected';
  exception when others then
    if sqlerrm not like '%positive%' then raise; end if;
  end;

  begin
    perform public.inventory_record_movement(jsonb_build_object(
      'ingredient_id', 'd1000000-0000-0000-0000-000000000007',
      'branch_id', 'a1111111-1111-1111-1111-111111111111',
      'kind', 'consumption', 'quantity_milli', 1000));
    raise exception 'manual consumption should not be allowed';
  exception when others then
    if sqlerrm not like '%unsupported%' then raise; end if;
  end;

  -- doosre tenant ki branch par movement reject
  begin
    perform public.inventory_record_movement(jsonb_build_object(
      'ingredient_id', 'd1000000-0000-0000-0000-000000000007',
      'branch_id', 'a2222222-2222-2222-2222-222222222222',
      'kind', 'purchase', 'quantity_milli', 1000));
    raise exception 'cross-tenant branch should be rejected';
  exception when others then
    if sqlerrm not like '%does not belong%' then raise; end if;
  end;
end
$$;

-- 6. Low stock suggestions
do $$
declare r record;
begin
  select * into r from public.inventory_suggestions('a1111111-1111-1111-1111-111111111111')
  where ingredient_id = 'd1000000-0000-0000-0000-000000000008';

  if r.ingredient_id is null then
    raise exception 'yogurt (1.5 kg < 2 kg reorder) should be suggested for purchase';
  end if;
  if r.suggested_qty_milli <= 0 then raise exception 'suggested qty should be positive'; end if;
  if r.stock_milli <> 1500000 then raise exception 'yogurt stock should be 1.5 kg, got %', r.stock_milli; end if;

  if exists (
    select 1 from public.inventory_suggestions('a1111111-1111-1111-1111-111111111111')
    where ingredient_id = 'd1000000-0000-0000-0000-000000000001'
  ) then
    raise exception 'chicken has plenty of stock, should not be suggested';
  end if;
end
$$;

-- 7. Recipe save: replace, and cross-tenant ingredient reject
do $$
declare v_lines integer;
begin
  v_lines := public.inventory_save_recipe(jsonb_build_object(
    'menu_item_id', 'cc000000-0000-0000-0000-000000000005',
    'lines', jsonb_build_array(
      jsonb_build_object('ingredient_id', 'd1000000-0000-0000-0000-000000000002', 'quantity_milli', 180000),
      jsonb_build_object('ingredient_id', 'd1000000-0000-0000-0000-000000000005', 'quantity_milli', 50000)
    )
  ));
  if v_lines <> 2 then raise exception 'expected 2 saved lines, got %', v_lines; end if;
  if (select count(*) from public.recipe_lines
      where menu_item_id = 'cc000000-0000-0000-0000-000000000005') <> 2 then
    raise exception 'recipe lines not stored';
  end if;

  -- dobara save par purani lines replace hoti hain
  v_lines := public.inventory_save_recipe(jsonb_build_object(
    'menu_item_id', 'cc000000-0000-0000-0000-000000000005',
    'lines', jsonb_build_array(
      jsonb_build_object('ingredient_id', 'd1000000-0000-0000-0000-000000000002', 'quantity_milli', 200000)
    )
  ));
  if v_lines <> 1 then raise exception 'replace should leave 1 line, got %', v_lines; end if;

  begin
    perform public.inventory_save_recipe(jsonb_build_object(
      'menu_item_id', 'cc000000-0000-0000-0000-000000000005',
      'lines', jsonb_build_array(jsonb_build_object('ingredient_id', gen_random_uuid(), 'quantity_milli', 1000))
    ));
    raise exception 'unknown ingredient should be rejected';
  exception when others then
    if sqlerrm not like '%does not belong%' then raise; end if;
  end;

  begin
    perform public.inventory_save_recipe(jsonb_build_object(
      'menu_item_id', 'cc000000-0000-0000-0000-000000000005',
      'lines', jsonb_build_array(jsonb_build_object('ingredient_id', 'd1000000-0000-0000-0000-000000000002', 'quantity_milli', 0))
    ));
    raise exception 'zero quantity line should be rejected';
  exception when others then
    if sqlerrm not like '%positive%' then raise; end if;
  end;
end
$$;

-- 8. Stock count: variance + adjustment movement
do $$
declare
  v_theo bigint;
  v_res record;
begin
  v_theo := pg_temp.stock_of('d1000000-0000-0000-0000-000000000005'); -- onion

  select * into v_res from public.inventory_finalize_count(jsonb_build_object(
    'tenant_id', '11111111-1111-1111-1111-111111111111',
    'branch_id', 'a1111111-1111-1111-1111-111111111111',
    'note', 'month end count',
    'lines', jsonb_build_array(
      jsonb_build_object('ingredient_id', 'd1000000-0000-0000-0000-000000000005', 'counted_milli', v_theo - 1000000),
      jsonb_build_object('ingredient_id', 'd1000000-0000-0000-0000-000000000004', 'counted_milli', 20000000)
    )
  ));

  if v_res.line_count <> 2 then raise exception 'count should have 2 lines'; end if;

  if pg_temp.stock_of('d1000000-0000-0000-0000-000000000005') <> v_theo - 1000000 then
    raise exception 'count shortfall should reduce onion stock by 1 kg';
  end if;

  if not exists (
    select 1 from public.stock_count_lines
    where stock_count_id = v_res.count_id
      and ingredient_id = 'd1000000-0000-0000-0000-000000000005'
      and variance_milli = -1000000
  ) then
    raise exception 'count line should record -1 kg variance';
  end if;

  -- total variance value har line ke variance x cost ka sum hona chahiye
  if v_res.variance_value_minor <> (
    select coalesce(sum(public.stock_value_minor(l.variance_milli, i.cost_per_1000_minor)), 0)
    from public.stock_count_lines l
    join public.ingredients i on i.id = l.ingredient_id and i.tenant_id = l.tenant_id
    where l.stock_count_id = v_res.count_id
  ) then
    raise exception 'variance value does not match line variances: %', v_res.variance_value_minor;
  end if;

  -- onion line alone 1 kg short tha: -12000 paisa
  if (select public.stock_value_minor(l.variance_milli, i.cost_per_1000_minor)
      from public.stock_count_lines l
      join public.ingredients i on i.id = l.ingredient_id and i.tenant_id = l.tenant_id
      where l.stock_count_id = v_res.count_id
        and l.ingredient_id = 'd1000000-0000-0000-0000-000000000005') <> -12000 then
    raise exception 'onion 1 kg shortfall should be worth -12000 paisa';
  end if;
end
$$;

-- 9. Auto 86: ingredient khatam -> item band, stock wapas -> item on
do $$
declare v_reason text; v_avail boolean;
begin
  perform public.inventory_record_movement(jsonb_build_object(
    'ingredient_id', 'd1000000-0000-0000-0000-000000000006',
    'branch_id', 'a1111111-1111-1111-1111-111111111111',
    'kind', 'adjustment',
    'quantity_milli', -pg_temp.stock_of('d1000000-0000-0000-0000-000000000006'),
    'note', 'masala khatam'
  ));

  select is_available, unavailable_reason into v_avail, v_reason
  from public.menu_items where id = 'cc000000-0000-0000-0000-000000000001';

  if v_avail then raise exception 'biryani should be auto-86 when masala hits zero'; end if;
  if v_reason <> 'Auto 86 — stock khatam' then raise exception 'unexpected 86 reason: %', v_reason; end if;

  perform public.inventory_record_movement(jsonb_build_object(
    'ingredient_id', 'd1000000-0000-0000-0000-000000000006',
    'branch_id', 'a1111111-1111-1111-1111-111111111111',
    'kind', 'purchase',
    'quantity_milli', 2000000,
    'note', 'masala aa gaya'
  ));

  select is_available, unavailable_reason into v_avail, v_reason
  from public.menu_items where id = 'cc000000-0000-0000-0000-000000000001';

  if not v_avail then raise exception 'biryani should come back after restock'; end if;
  if v_reason is not null then raise exception '86 reason should clear, got %', v_reason; end if;
end
$$;

-- 10. Reports: variance aur suspicious activity
do $$
declare r record;
begin
  select * into r from public.stock_variance_report(
    'a1111111-1111-1111-1111-111111111111', current_date, current_date
  ) where ingredient_id = 'd1000000-0000-0000-0000-000000000005';

  if r.ingredient_id is null then raise exception 'onion should appear in variance report'; end if;
  if r.count_adjustment_milli <> -1000000 then
    raise exception 'variance report should show -1 kg count adjustment, got %', r.count_adjustment_milli;
  end if;
  if r.consumed_milli < 0 then raise exception 'consumed quantity should not be negative'; end if;

  select * into r from public.suspicious_activity_report(
    '11111111-1111-1111-1111-111111111111', current_date, current_date
  ) limit 1;

  if r.stock_adjustments is null or r.stock_adjustments < 1 then
    raise exception 'suspicious report should count stock adjustments';
  end if;
end
$$;

-- 11. Ledger immutable hai (update/delete rules)
do $$
declare v_before integer; v_after integer;
begin
  select count(*) into v_before from public.stock_movements;

  update public.stock_movements set quantity_delta_milli = 999999 where kind = 'opening';
  delete from public.stock_movements where kind = 'opening';

  select count(*) into v_after from public.stock_movements;
  if v_after <> v_before then raise exception 'stock ledger rows must never disappear'; end if;

  if exists (select 1 from public.stock_movements where kind = 'opening' and quantity_delta_milli = 999999) then
    raise exception 'stock ledger rows must never be edited';
  end if;
end
$$;
