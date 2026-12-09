-- tests/security/stock60.sql
-- Phase 60 — stock v1 ka DB-side proof (PGlite par chalta hai).
--
--   1. Urdu naam snapshot: order par us waqt ka naam bandh jata hai; menu baad mein
--      badle to purana bill nahi badalta.
--   2. Sale par stock khata hai (consumption), recipe ke hisaab se, dobara nahi.
--   3. Void par reversal; dobara void karne par do dafa reverse nahi hota.
--   4. **Training order stock nahi khata** (Phase 60 ka bug fix).
--   5. Auto 86: stock 0 → item khud 86 + `auto_86_at`; stock wapas → available.
--   6. Wastage: wajah (reason_code) ka check; wastage view din/ingredient wise jama karta hai.
--   7. Low-stock view severity (out / critical / low).

create or replace function pg_temp.expect_error(p_sql text, p_code text, p_label text)
returns void language plpgsql as $$
begin
  begin
    execute p_sql;
  exception when others then
    if sqlstate = p_code then
      return;
    end if;
    raise exception '% — expected % magar % aaya (%)', p_label, p_code, sqlstate, sqlerrm;
  end;
  raise exception '% — expected % magar koi error nahi aaya', p_label, p_code;
end $$;

-- ---------- fixtures ----------
-- Ek ingredient (chicken), stock 5 kg, aur pehle menu item (Chicken Biryani) ki recipe
-- 250 g per plate. Sab temp ids tests ke andar hi rehte hain.
-- Sirf apna test ingredient (seed ke ingredients ko haath na lagayen).
delete from public.stock_movements
 where tenant_id = '11111111-1111-1111-1111-111111111111'
   and ingredient_id = 'dd000000-0000-0000-0000-000000000060';
delete from public.recipe_lines
 where tenant_id = '11111111-1111-1111-1111-111111111111'
   and ingredient_id = 'dd000000-0000-0000-0000-000000000060';
delete from public.ingredient_stock
 where tenant_id = '11111111-1111-1111-1111-111111111111'
   and ingredient_id = 'dd000000-0000-0000-0000-000000000060';
delete from public.ingredients where id = 'dd000000-0000-0000-0000-000000000060';

insert into public.ingredients (id, tenant_id, name, name_ur, unit, cost_per_1000_minor, reorder_level_milli)
values ('dd000000-0000-0000-0000-000000000060', '11111111-1111-1111-1111-111111111111',
        'Chicken (test)', 'چکن', 'g', 70000, 2000000);

insert into public.ingredient_stock (tenant_id, branch_id, ingredient_id, stock_milli)
values ('11111111-1111-1111-1111-111111111111', 'a1111111-1111-1111-1111-111111111111',
        'dd000000-0000-0000-0000-000000000060', 5000000);

insert into public.recipe_lines (tenant_id, menu_item_id, ingredient_id, quantity_milli)
values ('11111111-1111-1111-1111-111111111111', 'cc000000-0000-0000-0000-000000000001',
        'dd000000-0000-0000-0000-000000000060', 250000);

-- ---------- 1. Urdu naam snapshot ----------
do $$
declare
  v_order uuid := gen_random_uuid();
  v_name_ur text;
begin
  insert into public.orders (
    tenant_id, branch_id, business_date, order_number,
    client_order_id, idempotency_key, order_type, currency, currency_exponent,
    tax_mode, subtotal_minor, total_minor
  ) values (
    '11111111-1111-1111-1111-111111111111', 'a1111111-1111-1111-1111-111111111111',
    current_date, 9001, gen_random_uuid(), 'stock60-name-ur', 'takeaway', 'PKR', 2,
    'inclusive', 45000, 45000
  ) returning id into v_order;

  insert into public.order_items (
    tenant_id, order_id, menu_item_id, line_no, name, unit_price_minor,
    quantity_milli, gross_minor, total_minor
  ) values (
    '11111111-1111-1111-1111-111111111111', v_order, 'cc000000-0000-0000-0000-000000000001',
    1, 'Chicken Biryani', 45000, 1000, 45000, 45000
  );

  select name_ur into v_name_ur from public.order_items where order_id = v_order;
  if v_name_ur is distinct from 'چکن بریانی' then
    raise exception 'order_items.name_ur snapshot nahi hua: %', coalesce(v_name_ur, '(null)');
  end if;

  -- Menu baad mein badalta hai — purana bill waisa hi rehna chahiye.
  update public.menu_items set name_ur = 'نیا نام'
   where tenant_id = '11111111-1111-1111-1111-111111111111'
     and id = 'cc000000-0000-0000-0000-000000000001';

  select name_ur into v_name_ur from public.order_items where order_id = v_order;
  if v_name_ur <> 'چکن بریانی' then
    raise exception 'menu badalne se purana order badal gaya: %', v_name_ur;
  end if;

  -- wapas theek
  update public.menu_items set name_ur = 'چکن بریانی'
   where tenant_id = '11111111-1111-1111-1111-111111111111'
     and id = 'cc000000-0000-0000-0000-000000000001';
end $$;

-- ---------- 2 + 3. sale par consumption, void par reversal ----------
do $$
declare
  v_order uuid := gen_random_uuid();
  v_item uuid := gen_random_uuid();
  v_stock bigint;
  v_consumed bigint;
  v_expected bigint;
  v_baseline bigint;
begin
    -- Baseline: pichle test ne bhi is item ka order banaya tha (1 plate), is liye
  -- stock ka starting point yaad rakhte hain aur sirf farq check karte hain.
  select stock_milli into v_baseline from public.ingredient_stock
  where tenant_id = '11111111-1111-1111-1111-111111111111'
    and branch_id = 'a1111111-1111-1111-1111-111111111111'
    and ingredient_id = 'dd000000-0000-0000-0000-000000000060';

  insert into public.orders (
    tenant_id, branch_id, business_date, order_number,
    client_order_id, idempotency_key, order_type, currency, currency_exponent,
    tax_mode, subtotal_minor, total_minor
  ) values (
    '11111111-1111-1111-1111-111111111111', 'a1111111-1111-1111-1111-111111111111',
    current_date, 9002, gen_random_uuid(), 'stock60-consume', 'takeaway', 'PKR', 2,
    'inclusive', 90000, 90000
  ) returning id into v_order;

  -- 2 plates = 500 g chicken
  insert into public.order_items (
    tenant_id, id, order_id, menu_item_id, line_no, name, unit_price_minor,
    quantity_milli, gross_minor, total_minor
  ) values (
    '11111111-1111-1111-1111-111111111111', v_item, v_order,
    'cc000000-0000-0000-0000-000000000001', 1, 'Chicken Biryani', 45000, 2000, 90000, 90000
  );

  -- Kitna khatam hona chahiye: recipe ke har line ka (qty x 2 plates) / 1000.
  -- (Seed menu ki apni recipe bhi ho sakti hai, is liye hisaab DB se lete hain.)
  select coalesce(sum((rl.quantity_milli::bigint * 2000) / 1000), 0) into v_expected
  from public.recipe_lines rl
  where rl.tenant_id = '11111111-1111-1111-1111-111111111111'
    and rl.menu_item_id = 'cc000000-0000-0000-0000-000000000001';

  select coalesce(sum(quantity_delta_milli), 0) into v_consumed
  from public.stock_movements
  where tenant_id = '11111111-1111-1111-1111-111111111111'
    and reference_type = 'order_item' and reference_id = v_item and kind = 'consumption';

  if v_expected = 0 then
    raise exception 'recipe lines nahi milin — test ka fixture theek nahi';
  end if;
  if v_consumed <> -v_expected then
    raise exception 'consumption ghalat: % (expected %)', v_consumed, -v_expected;
  end if;

  select stock_milli into v_stock from public.ingredient_stock
  where tenant_id = '11111111-1111-1111-1111-111111111111'
    and branch_id = 'a1111111-1111-1111-1111-111111111111'
    and ingredient_id = 'dd000000-0000-0000-0000-000000000060';
  if v_stock <> v_baseline - ((250000::bigint * 2000) / 1000) then
    raise exception 'stock ghalat: % (expected %)', v_stock, v_baseline - ((250000::bigint * 2000) / 1000);
  end if;

  -- void → reversal (net zero)
  update public.orders set status = 'voided' where id = v_order;

  select stock_milli into v_stock from public.ingredient_stock
  where tenant_id = '11111111-1111-1111-1111-111111111111'
    and branch_id = 'a1111111-1111-1111-1111-111111111111'
    and ingredient_id = 'dd000000-0000-0000-0000-000000000060';
  if v_stock <> v_baseline then
    raise exception 'void ke baad stock baseline (%) par wapas nahi aaya, hai %', v_baseline, v_stock;
  end if;

  -- dobara void (status change) — do dafa reverse nahi
  update public.orders set status = 'voided' where id = v_order;
  select stock_milli into v_stock from public.ingredient_stock
  where tenant_id = '11111111-1111-1111-1111-111111111111'
    and branch_id = 'a1111111-1111-1111-1111-111111111111'
    and ingredient_id = 'dd000000-0000-0000-0000-000000000060';
  if v_stock <> v_baseline then
    raise exception 'dobara void par double reversal ho gaya: %', v_stock;
  end if;
end $$;

-- ---------- 4. training order stock nahi khata ----------
do $$
declare
  v_order uuid := gen_random_uuid();
  v_rows integer;
begin
  insert into public.orders (
    tenant_id, branch_id, business_date, order_number,
    client_order_id, idempotency_key, order_type, currency, currency_exponent,
    tax_mode, subtotal_minor, total_minor, is_training
  ) values (
    '11111111-1111-1111-1111-111111111111', 'a1111111-1111-1111-1111-111111111111',
    current_date, 9003, gen_random_uuid(), 'stock60-training', 'takeaway', 'PKR', 2,
    'inclusive', 45000, 45000, true
  ) returning id into v_order;

  insert into public.order_items (
    tenant_id, order_id, menu_item_id, line_no, name, unit_price_minor,
    quantity_milli, gross_minor, total_minor
  ) values (
    '11111111-1111-1111-1111-111111111111', v_order, 'cc000000-0000-0000-0000-000000000001',
    1, 'Chicken Biryani', 45000, 1000, 45000, 45000
  );

  select count(*) into v_rows from public.stock_movements
  where tenant_id = '11111111-1111-1111-1111-111111111111'
    and reference_type = 'order_item'
    and reference_id in (select id from public.order_items where order_id = v_order);

  if v_rows <> 0 then
    raise exception 'training order ne stock khaya (% movement rows)', v_rows;
  end if;
end $$;

-- ---------- 5. auto 86 ----------
do $$
declare
  v_available boolean;
  v_reason text;
  v_auto timestamptz;
  v_changed integer;
begin
  -- stock 0 karein (adjustment movement)
  insert into public.stock_movements (
    tenant_id, branch_id, ingredient_id, kind, quantity_delta_milli, unit_cost_minor, value_minor
  ) values (
    '11111111-1111-1111-1111-111111111111', 'a1111111-1111-1111-1111-111111111111',
    'dd000000-0000-0000-0000-000000000060', 'adjustment', -5000000, 70000, -350000
  );

  v_changed := public.inventory_refresh_86(
    '11111111-1111-1111-1111-111111111111', 'a1111111-1111-1111-1111-111111111111');
  if v_changed < 1 then
    raise exception 'auto 86 ne koi item nahi badla (stock 0 hone par bhi)';
  end if;

  select is_available, unavailable_reason, auto_86_at into v_available, v_reason, v_auto
  from public.menu_items
  where tenant_id = '11111111-1111-1111-1111-111111111111'
    and id = 'cc000000-0000-0000-0000-000000000001';

  if v_available then
    raise exception 'stock khatam hone par item available hi hai';
  end if;
  if v_reason <> 'Auto 86 — stock khatam' then
    raise exception '86 ki wajah ghalat: %', coalesce(v_reason, '(null)');
  end if;
  if v_auto is null then
    raise exception 'auto_86_at set nahi hua (audit nahi milega)';
  end if;

  -- auto86 view mein aata hai
  if not exists (
    select 1 from public.inventory_auto86_view
    where tenant_id = '11111111-1111-1111-1111-111111111111'
      and menu_item_id = 'cc000000-0000-0000-0000-000000000001'
  ) then
    raise exception 'inventory_auto86_view mein item nahi mila';
  end if;

  -- stock wapas (purchase)
  insert into public.stock_movements (
    tenant_id, branch_id, ingredient_id, kind, quantity_delta_milli, unit_cost_minor, value_minor
  ) values (
    '11111111-1111-1111-1111-111111111111', 'a1111111-1111-1111-1111-111111111111',
    'dd000000-0000-0000-0000-000000000060', 'purchase', 8000000, 70000, 560000
  );

  v_changed := public.inventory_refresh_86(
    '11111111-1111-1111-1111-111111111111', 'a1111111-1111-1111-1111-111111111111');

  select is_available, auto_86_at into v_available, v_auto
  from public.menu_items
  where tenant_id = '11111111-1111-1111-1111-111111111111'
    and id = 'cc000000-0000-0000-0000-000000000001';

  if not v_available then
    raise exception 'stock wapas aane par item available nahi hua';
  end if;
  if v_auto is not null then
    raise exception 'stock wapas aane par auto_86_at clear nahi hua';
  end if;
end $$;

-- ---------- 6. wastage wajah + view ----------
do $$
declare
  v_total bigint;
  v_entries integer;
begin
  perform pg_temp.expect_error(
    $sql$insert into public.stock_movements (
           tenant_id, branch_id, ingredient_id, kind, quantity_delta_milli, reason_code
         ) values (
           '11111111-1111-1111-1111-111111111111', 'a1111111-1111-1111-1111-111111111111',
           'dd000000-0000-0000-0000-000000000060', 'wastage', -100000, 'spam'
         )$sql$,
    '23514',
    'wastage ki ghalat wajah'
  );

  insert into public.stock_movements (
    tenant_id, branch_id, ingredient_id, kind, quantity_delta_milli, unit_cost_minor, value_minor,
    reason_code, note
  ) values (
    '11111111-1111-1111-1111-111111111111', 'a1111111-1111-1111-1111-111111111111',
    'dd000000-0000-0000-0000-000000000060', 'wastage', -300000, 70000, -21000, 'spoiled', 'fridge band tha'
  ), (
    '11111111-1111-1111-1111-111111111111', 'a1111111-1111-1111-1111-111111111111',
    'dd000000-0000-0000-0000-000000000060', 'wastage', -100000, 70000, -7000, 'spoiled', 'gir gaya'
  );

  select sum(wastage_milli), sum(entries) into v_total, v_entries
  from public.inventory_wastage_view
  where tenant_id = '11111111-1111-1111-1111-111111111111'
    and branch_id = 'a1111111-1111-1111-1111-111111111111'
    and ingredient_id = 'dd000000-0000-0000-0000-000000000060'
    and reason_code = 'spoiled';

  if v_total <> 400000 then
    raise exception 'wastage view ka total ghalat: % (expected 400000 = 400 g)', v_total;
  end if;
  if v_entries <> 2 then
    raise exception 'wastage view ne % entries gin lin (2 chahiye)', v_entries;
  end if;
end $$;

-- ---------- 6b. RPC wastage ki wajah save karta hai ----------
do $$
declare
  v_reason text;
  v_delta bigint;
begin
  perform public.inventory_record_movement(jsonb_build_object(
    'ingredient_id', 'dd000000-0000-0000-0000-000000000060',
    'branch_id', 'a1111111-1111-1111-1111-111111111111',
    'kind', 'wastage',
    'quantity_milli', 50000,
    'reason_code', 'expired',
    'note', 'date guzar gayi'
  ));

  select reason_code, quantity_delta_milli into v_reason, v_delta
  from public.stock_movements
  where tenant_id = '11111111-1111-1111-1111-111111111111'
    and ingredient_id = 'dd000000-0000-0000-0000-000000000060'
    and kind = 'wastage' and note = 'date guzar gayi';

  if v_reason is distinct from 'expired' then
    raise exception 'RPC ne wajah save nahi ki: %', coalesce(v_reason, '(null)');
  end if;
  if v_delta <> -50000 then
    raise exception 'RPC ne wastage minus nahi kiya: %', v_delta;
  end if;

  -- purchase par wajah bhejna ghalat hai — RPC use hata deta hai
  perform public.inventory_record_movement(jsonb_build_object(
    'ingredient_id', 'dd000000-0000-0000-0000-000000000060',
    'branch_id', 'a1111111-1111-1111-1111-111111111111',
    'kind', 'purchase',
    'quantity_milli', 100000,
    'reason_code', 'spoiled'
  ));

  if exists (
    select 1 from public.stock_movements
    where tenant_id = '11111111-1111-1111-1111-111111111111'
      and ingredient_id = 'dd000000-0000-0000-0000-000000000060'
      and kind = 'purchase' and reason_code is not null
  ) then
    raise exception 'purchase par reason_code reh gaya (hona nahi chahiye)';
  end if;
end $$;

-- ---------- 7. low stock severity ----------
do $$
declare
  v_severity text;
begin
  -- stock 7.5 kg (8000 purchase ke baad) — reorder 2 kg se zyada, is liye low nahi.
  if exists (
    select 1 from public.inventory_low_stock_view
    where tenant_id = '11111111-1111-1111-1111-111111111111'
      and branch_id = 'a1111111-1111-1111-1111-111111111111'
      and ingredient_id = 'dd000000-0000-0000-0000-000000000060'
  ) then
    raise exception 'stock reorder se zyada hai magar low list mein aa gaya';
  end if;

  -- ab 1 kg tak le aayein (reorder 2 kg) → 'critical' (aadhe se kam)
  insert into public.stock_movements (
    tenant_id, branch_id, ingredient_id, kind, quantity_delta_milli, unit_cost_minor, value_minor
  ) values (
    '11111111-1111-1111-1111-111111111111', 'a1111111-1111-1111-1111-111111111111',
    'dd000000-0000-0000-0000-000000000060', 'adjustment', -6500000, 70000, -455000
  );

  select severity into v_severity from public.inventory_low_stock_view
  where tenant_id = '11111111-1111-1111-1111-111111111111'
    and branch_id = 'a1111111-1111-1111-1111-111111111111'
    and ingredient_id = 'dd000000-0000-0000-0000-000000000060';

  if v_severity is distinct from 'critical' then
    raise exception 'low stock severity ghalat: %', coalesce(v_severity, '(kuch nahi mila)');
  end if;
end $$;


-- ---------- cleanup ----------
-- Ingredient row ko delete nahi karte (stock_movements par RESTRICT FK hai aur ledger
-- append-only hai) — usay inactive kar dete hain, views isay chhaan dete hain.
delete from public.stock_movements where ingredient_id = 'dd000000-0000-0000-0000-000000000060';
delete from public.recipe_lines where ingredient_id = 'dd000000-0000-0000-0000-000000000060';
delete from public.ingredient_stock where ingredient_id = 'dd000000-0000-0000-0000-000000000060';
update public.ingredients
   set is_active = false
 where id = 'dd000000-0000-0000-0000-000000000060';
