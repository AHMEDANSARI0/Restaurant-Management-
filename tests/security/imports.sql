-- Phase 10: CSV import (preview -> commit -> rollback) aur tenant export.
-- Run order: setup.sql -> 0001 .. 0013 -> this file (fresh database).

grant select, insert, update, delete on all tables in schema public to authenticated, anon;
grant execute on all functions in schema public to authenticated, anon;

-- 1. Parsing helpers
do $$
begin
  if public.import_parse_money('Rs 450.50') <> 45050 then
    raise exception 'money parse failed';
  end if;
  if public.import_parse_money('1,200') <> 120000 then
    raise exception 'money with comma failed';
  end if;
  if public.import_parse_money('abc') is not null then
    raise exception 'junk money should be null';
  end if;
  if public.import_parse_number('2.5') <> 2.5 then
    raise exception 'number parse failed';
  end if;
  if public.import_parse_number('-2') is not null then
    raise exception 'negative number should be null';
  end if;
  if public.import_quantity_to_milli('2.5', 'g') <> 2500000 then
    raise exception '2.5 kg should be 2500000 milli, got %', public.import_quantity_to_milli('2.5', 'g');
  end if;
  if public.import_quantity_to_milli('3', 'piece') <> 3000 then
    raise exception '3 pcs should be 3000 milli';
  end if;
end
$$;

-- 2. Preview: valid + invalid rows, kuch bhi insert nahi hota
do $$
declare
  v_res record;
  v_before integer;
  v_after integer;
  v_msg text;
begin
  select count(*) into v_before from public.menu_categories
  where tenant_id = '11111111-1111-1111-1111-111111111111';

  select * into v_res from public.import_begin(jsonb_build_object(
    'tenant_id', '11111111-1111-1111-1111-111111111111',
    'entity', 'categories',
    'file_name', 'categories.csv',
    'rows', jsonb_build_array(
      jsonb_build_object('name', 'Fast Food'),
      jsonb_build_object('name', ''),
      jsonb_build_object('name', 'Drinks')
    )
  ));

  if v_res.out_rows <> 3 then raise exception 'expected 3 rows, got %', v_res.out_rows; end if;
  if v_res.out_ok <> 1 then raise exception 'expected 1 ok row, got %', v_res.out_ok; end if;
  if v_res.out_errors <> 2 then raise exception 'expected 2 error rows, got %', v_res.out_errors; end if;

  select count(*) into v_after from public.menu_categories
  where tenant_id = '11111111-1111-1111-1111-111111111111';
  if v_after <> v_before then
    raise exception 'preview must not insert anything';
  end if;

  select message into v_msg from public.import_rows
  where batch_id = v_res.out_batch and row_no = 2;
  if v_msg not like '%khali%' then
    raise exception 'empty name should be flagged, got %', v_msg;
  end if;

  -- "Drinks" already exists -> duplicate flag
  select message into v_msg from public.import_rows
  where batch_id = v_res.out_batch and row_no = 3;
  if v_msg not like '%pehle se%' then
    raise exception 'existing category should be flagged, got %', v_msg;
  end if;
end
$$;

-- 3. Commit sirf ok rows insert karta hai
do $$
declare
  v_batch uuid;
  v_commit record;
  v_id uuid;
begin
  select out_batch into v_batch from public.import_begin(jsonb_build_object(
    'tenant_id', '11111111-1111-1111-1111-111111111111',
    'entity', 'categories',
    'rows', jsonb_build_array(
      jsonb_build_object('name', 'Fast Food'),
      jsonb_build_object('name', 'Desserts')
    )
  ));

  select * into v_commit from public.import_commit(v_batch);
  if v_commit.out_inserted <> 2 then raise exception 'expected 2 inserts, got %', v_commit.out_inserted; end if;
  if v_commit.out_status <> 'committed' then raise exception 'batch should be committed'; end if;

  select id into v_id from public.menu_categories
  where tenant_id = '11111111-1111-1111-1111-111111111111' and name = 'Fast Food';
  if v_id is null then raise exception 'category not inserted'; end if;

  -- dobara commit nahi ho sakta
  begin
    perform public.import_commit(v_batch);
    raise exception 'second commit should fail';
  exception when others then
    if sqlerrm not like '%already committed%' then raise; end if;
  end;
end
$$;

-- 4. Items import: category mapping + price parse
do $$
declare
  v_batch uuid;
  v_commit record;
  v_item record;
begin
  select out_batch into v_batch from public.import_begin(jsonb_build_object(
    'tenant_id', '11111111-1111-1111-1111-111111111111',
    'entity', 'items',
    'rows', jsonb_build_array(
      jsonb_build_object('name', 'Zinger Burger', 'category', 'Fast Food', 'price', 'Rs 650', 'sku', 'FF-001'),
      jsonb_build_object('name', 'Bad Price', 'category', 'Fast Food', 'price', 'n/a'),
      jsonb_build_object('name', 'No Category', 'category', 'Nope', 'price', '100')
    )
  ));

  if (select error_count from public.import_batches where id = v_batch) <> 2 then
    raise exception 'two rows should fail validation';
  end if;

  select * into v_commit from public.import_commit(v_batch);
  if v_commit.out_inserted <> 1 then raise exception 'expected 1 insert, got %', v_commit.out_inserted; end if;

  select * into v_item from public.menu_items
  where tenant_id = '11111111-1111-1111-1111-111111111111' and name = 'Zinger Burger';
  if v_item.base_price_minor <> 65000 then
    raise exception 'price should be 65000 paisa, got %', v_item.base_price_minor;
  end if;
  if v_item.sku <> 'FF-001' then raise exception 'sku not stored'; end if;
  if v_item.tax_rate_id is null then raise exception 'item should get a default tax rate'; end if;
end
$$;

-- 5. Rollback: imported rows wapas hat jate hain
do $$
declare
  v_batch uuid;
  v_roll record;
  v_count integer;
begin
  select count(*) into v_count from public.menu_items
  where tenant_id = '11111111-1111-1111-1111-111111111111' and name = 'Zinger Burger';

  select out_batch into v_batch from public.import_begin(jsonb_build_object(
    'tenant_id', '11111111-1111-1111-1111-111111111111',
    'entity', 'items',
    'rows', jsonb_build_array(
      jsonb_build_object('name', 'Rollback Burger', 'category', 'Fast Food', 'price', '500')
    )
  ));
  perform public.import_commit(v_batch);

  if (select count(*) from public.menu_items
      where tenant_id = '11111111-1111-1111-1111-111111111111' and name = 'Rollback Burger') <> 1 then
    raise exception 'item should be inserted before rollback';
  end if;

  select * into v_roll from public.import_rollback(v_batch);
  if v_roll.out_removed <> 1 then raise exception 'rollback should remove 1 row, got %', v_roll.out_removed; end if;

  if exists (select 1 from public.menu_items
             where tenant_id = '11111111-1111-1111-1111-111111111111' and name = 'Rollback Burger') then
    raise exception 'rollback should delete the imported item';
  end if;

  if (select status from public.import_batches where id = v_batch) <> 'rolled_back' then
    raise exception 'batch should be marked rolled_back';
  end if;

  -- rollback dobara nahi
  begin
    perform public.import_rollback(v_batch);
    raise exception 'second rollback should fail';
  exception when others then
    if sqlerrm not like '%committed%' then raise; end if;
  end;
end
$$;

-- 6. Customers import: phone normalize + duplicate flag
do $$
declare
  v_batch uuid;
  v_commit record;
begin
  select out_batch into v_batch from public.import_begin(jsonb_build_object(
    'tenant_id', '11111111-1111-1111-1111-111111111111',
    'entity', 'customers',
    'rows', jsonb_build_array(
      jsonb_build_object('phone', '0345-1112233', 'name', 'Imported Guy', 'opted_in', 'yes'),
      jsonb_build_object('phone', '03001234567', 'name', 'Duplicate Ali'),
      jsonb_build_object('phone', '12', 'name', 'Bad Phone')
    )
  ));

  if (select error_count from public.import_batches where id = v_batch) <> 2 then
    raise exception 'duplicate phone + bad phone should fail';
  end if;

  select * into v_commit from public.import_commit(v_batch);
  if v_commit.out_inserted <> 1 then raise exception 'expected 1 customer insert'; end if;

  if not exists (
    select 1 from public.customers
    where tenant_id = '11111111-1111-1111-1111-111111111111'
      and phone = '03451112233' and is_opted_in and consent_source = 'import'
  ) then
    raise exception 'phone should be normalized and consent recorded';
  end if;
end
$$;

-- 7. Opening stock import ledger mein jata hai, rollback ulti entry karta hai
do $$
declare
  v_batch uuid;
  v_commit record;
  v_before bigint;
  v_after bigint;
  v_final bigint;
  v_branch uuid := 'a1111111-1111-1111-1111-111111111111';
begin
  select coalesce(stock_milli, 0) into v_before from public.ingredient_stock
  where tenant_id = '11111111-1111-1111-1111-111111111111'
    and branch_id = v_branch and ingredient_id = 'd1000000-0000-0000-0000-000000000003';

  select out_batch into v_batch from public.import_begin(jsonb_build_object(
    'tenant_id', '11111111-1111-1111-1111-111111111111',
    'entity', 'opening_stock',
    'rows', jsonb_build_array(
      jsonb_build_object('ingredient', 'Basmati Rice', 'quantity', '10', 'branch_id', v_branch),
      jsonb_build_object('ingredient', 'No Such Ingredient', 'quantity', '5')
    )
  ));

  select * into v_commit from public.import_commit(v_batch);
  if v_commit.out_inserted <> 1 then raise exception 'expected 1 stock insert'; end if;

  select coalesce(stock_milli, 0) into v_after from public.ingredient_stock
  where tenant_id = '11111111-1111-1111-1111-111111111111'
    and branch_id = v_branch and ingredient_id = 'd1000000-0000-0000-0000-000000000003';

  if v_after <> v_before + 10000000 then
    raise exception '10 kg should add 10000000 milli, added %', v_after - v_before;
  end if;

  perform public.import_rollback(v_batch);

  select coalesce(stock_milli, 0) into v_final from public.ingredient_stock
  where tenant_id = '11111111-1111-1111-1111-111111111111'
    and branch_id = v_branch and ingredient_id = 'd1000000-0000-0000-0000-000000000003';

  if v_final <> v_before then
    raise exception 'rollback should restore stock, % vs %', v_final, v_before;
  end if;

  if not exists (
    select 1 from public.stock_movements
    where tenant_id = '11111111-1111-1111-1111-111111111111'
      and note = 'import rollback'
  ) then
    raise exception 'rollback should write a compensating movement';
  end if;
end
$$;

-- 8. Validation guardrails
do $$
begin
  begin
    perform public.import_begin(jsonb_build_object(
      'tenant_id', '11111111-1111-1111-1111-111111111111',
      'entity', 'orders', 'rows', jsonb_build_array(jsonb_build_object('x', 1))
    ));
    raise exception 'unsupported entity should be rejected';
  exception when others then
    if sqlerrm not like '%unsupported%' then raise; end if;
  end;

  begin
    perform public.import_begin(jsonb_build_object(
      'tenant_id', '11111111-1111-1111-1111-111111111111',
      'entity', 'categories', 'rows', '[]'::jsonb
    ));
    raise exception 'empty rows should be rejected';
  exception when others then
    if sqlerrm not like '%at least one row%' then raise; end if;
  end;
end
$$;

-- 9. Export: tenant ka poora data, doosre tenant ka kuch nahi
do $$
declare v jsonb;
begin
  v := public.export_tenant_data('11111111-1111-1111-1111-111111111111');

  if v -> 'tenant' ->> 'name' is null then
    raise exception 'export should include the tenant';
  end if;
  if jsonb_array_length(v -> 'items') < 10 then
    raise exception 'export should include menu items';
  end if;
  if jsonb_array_length(v -> 'ingredients') <> 8 then
    raise exception 'export should include the 8 demo ingredients';
  end if;

  -- andar tenant_id nahi hona chahiye (redundant)
  if (v -> 'items' -> 0) ? 'tenant_id' then
    raise exception 'export rows should not repeat tenant_id';
  end if;

  -- doosre tenant ke items mix na hon
  if exists (
    select 1 from jsonb_array_elements(v -> 'items') item
    where item ->> 'name' = 'Test Item B'
  ) then
    raise exception 'export must not leak another tenant''s data';
  end if;
end
$$;

-- 10. Import log immutable
do $$
declare v_before integer;
begin
  select count(*) into v_before from public.import_rows;

  delete from public.import_rows;
  delete from public.import_batches where status = 'rolled_back';

  if (select count(*) from public.import_rows) <> v_before then
    raise exception 'import row log must never lose rows';
  end if;
end
$$;
