-- offline_rounds.sql
-- Phase 56 — rounds order par: stamp karna + grouping.
--
-- Sabit karta hai:
--   1. Naya order line ka round default 1 hota hai (purana data waisa hi).
--   2. order_set_line_round lines ka round badalta hai.
--   3. Doosre tenant/order ki line par round nahi lagta (P0002 / 23514).
--   4. round 0 ya 100 reject (22023).
--   5. order_rounds round wise lines/qty/net deta hai.

grant select, insert, update, delete on all tables in schema public to authenticated, anon;
grant execute on all functions in schema public to authenticated, anon;

create or replace function pg_temp.mk_order(p_key text) returns uuid
language plpgsql
as $$
declare
  v_id uuid;
begin
  select order_id into v_id from public.create_order(jsonb_build_object(
    'tenant_id', '11111111-1111-1111-1111-111111111111',
    'branch_id', 'a1111111-1111-1111-1111-111111111111',
    'business_date', current_date,
    'client_order_id', gen_random_uuid(),
    'idempotency_key', p_key,
    'order_type', 'dine_in',
    'currency', 'PKR',
    'currency_exponent', 2,
    'tax_mode', 'exclusive',
    'subtotal_minor', 60000,
    'tax_minor', 0,
    'total_minor', 60000,
    'lines', jsonb_build_array(
      jsonb_build_object(
        'name', 'Chicken Karahi', 'unit_price_minor', 40000, 'quantity_milli', 1000,
        'gross_minor', 40000, 'total_minor', 40000, 'tax_inclusive', false
      ),
      jsonb_build_object(
        'name', 'Naan', 'unit_price_minor', 20000, 'quantity_milli', 1000,
        'gross_minor', 20000, 'total_minor', 20000, 'tax_inclusive', false
      )
    )
  ));
  return v_id;
end;
$$;

do $$
declare
  v_order uuid := pg_temp.mk_order('rounds-0001');
  v_lines uuid[];
  v_round integer;
  v_count integer;
begin
  select array_agg(id order by line_no) into v_lines
  from public.order_items
  where tenant_id = '11111111-1111-1111-1111-111111111111' and order_id = v_order;

  if array_length(v_lines, 1) <> 2 then
    raise exception 'do lines chahiye thin, mili %', array_length(v_lines, 1);
  end if;

  -- 1. default round 1
  select count(*) into v_count
  from public.order_items
  where tenant_id = '11111111-1111-1111-1111-111111111111'
    and order_id = v_order
    and sent_round = 1;
  if v_count <> 2 then
    raise exception 'default round 1 nahi (milay %)', v_count;
  end if;

  -- 2. stamp
  v_round := public.order_set_line_round(
    '11111111-1111-1111-1111-111111111111', v_order, array[v_lines[2]], 2
  );
  if v_round <> 2 then
    raise exception 'stamp ne % diya, 2 chahiye', v_round;
  end if;

  select count(*) into v_count
  from public.order_items
  where tenant_id = '11111111-1111-1111-1111-111111111111'
    and order_id = v_order
    and sent_round = 2;
  if v_count <> 1 then
    raise exception 'round 2 mein % lines hain, 1 chahiye', v_count;
  end if;

  -- 3. grouping
  if (select count(*) from public.order_rounds('11111111-1111-1111-1111-111111111111', v_order)) <> 2 then
    raise exception 'order_rounds ne 2 rounds nahi diye';
  end if;

  if (select quantity_milli from public.order_rounds('11111111-1111-1111-1111-111111111111', v_order) where round_no = 2) <> 1000 then
    raise exception 'round 2 ki qty ghalat';
  end if;

  if (select net_minor from public.order_rounds('11111111-1111-1111-1111-111111111111', v_order) where round_no = 2) <> 20000 then
    raise exception 'round 2 ka net ghalat';
  end if;

  -- 4. ghalat round
  begin
    perform public.order_set_line_round(
      '11111111-1111-1111-1111-111111111111', v_order, array[v_lines[1]], 0
    );
    raise exception 'round 0 guzar gaya';
  exception when sqlstate '22023' then null;
  end;

  begin
    perform public.order_set_line_round(
      '11111111-1111-1111-1111-111111111111', v_order, array[v_lines[1]], 100
    );
    raise exception 'round 100 guzar gaya';
  exception when sqlstate '22023' then null;
  end;

  -- 5. doosre tenant ka order
  begin
    perform public.order_set_line_round(
      '22222222-2222-2222-2222-222222222222', v_order, array[v_lines[1]], 3
    );
    raise exception 'doosre tenant ne round laga diya';
  exception when sqlstate 'P0002' then null;
  end;

  -- 6. order ki line nahi hai
  begin
    perform public.order_set_line_round(
      '11111111-1111-1111-1111-111111111111', v_order, array[gen_random_uuid()], 3
    );
    raise exception 'anjaan line par round lag gaya';
  exception when sqlstate '23514' then null;
  end;
end $$;
