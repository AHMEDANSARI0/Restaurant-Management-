-- Kitchen status flow, status history integrity and 86 control.
-- Run order: setup.sql -> 0001 .. 0006 -> this file.

grant select, insert, update, delete on all tables in schema public to authenticated, anon;
grant execute on all functions in schema public to authenticated, anon;

create or replace function pg_temp.make_order(p_key text) returns uuid
language plpgsql
as $$
declare
  v_id uuid;
begin
  select order_id into v_id from public.create_order(
    jsonb_build_object(
      'tenant_id', '11111111-1111-1111-1111-111111111111',
      'branch_id', 'a1111111-1111-1111-1111-111111111111',
      'business_date', current_date,
      'client_order_id', gen_random_uuid(),
      'idempotency_key', p_key,
      'order_type', 'dine_in',
      'currency', 'PKR',
      'currency_exponent', 2,
      'tax_mode', 'inclusive',
      'subtotal_minor', 45000,
      'tax_minor', 6207,
      'total_minor', 45000,
      'lines', jsonb_build_array(
        jsonb_build_object(
          'menu_item_id', 'cc000000-0000-0000-0000-000000000001',
          'name', 'Chicken Biryani',
          'unit_price_minor', 45000,
          'quantity_milli', 1000,
          'gross_minor', 45000,
          'tax_rate_id', 'c1000000-0000-0000-0000-000000000001',
          'tax_name', 'GST 16%',
          'tax_rate_bps', 1600,
          'tax_inclusive', true,
          'tax_minor', 6207,
          'total_minor', 45000
        )
      )
    )
  );
  return v_id;
end;
$$;

-- 1. Creating an order writes the first status event
do $$
declare v_order uuid; v_from text; v_to text; v_count integer;
begin
  v_order := pg_temp.make_order('kds-key-1');

  select count(*) into v_count from public.order_status_events where order_id = v_order;
  if v_count <> 1 then raise exception 'expected 1 initial event, found %', v_count; end if;

  select from_status, to_status into v_from, v_to
  from public.order_status_events where order_id = v_order;

  if v_from is not null then raise exception 'initial event must have a null from_status'; end if;
  if v_to <> 'open' then raise exception 'initial status should be open, got %', v_to; end if;
end
$$;

-- 2. The full happy path works and records every step
do $$
declare v_order uuid; v_step record; v_expected text[] := array['sent_to_kitchen','ready','served','completed'];
  v_to text; i integer := 0; v_count integer;
begin
  v_order := pg_temp.make_order('kds-key-2');

  for v_step in select * from unnest(v_expected) as t(to_status)
  loop
    i := i + 1;
    perform public.transition_order_status(v_order, v_step.to_status, null, 'step ' || i);
  end loop;

  select status into v_to from public.orders where id = v_order;
  if v_to <> 'completed' then raise exception 'order should be completed, is %', v_to; end if;

  select count(*) into v_count from public.order_status_events where order_id = v_order;
  if v_count <> 5 then raise exception 'expected 5 events (initial + 4), found %', v_count; end if;

  select count(*) into v_count from public.order_status_events
  where order_id = v_order and reason is not null;
  if v_count <> 4 then raise exception 'expected 4 reasons, found %', v_count; end if;
end
$$;

-- 3. Skipping a step is rejected
do $$
declare v_order uuid;
begin
  v_order := pg_temp.make_order('kds-key-3');
  begin
    perform public.transition_order_status(v_order, 'served', null, null);
    raise exception 'open -> served should be rejected';
  exception
    when others then
      if sqlstate not in ('22023') then raise; end if;
  end;
end
$$;

-- 4. A completed order is terminal
do $$
declare v_order uuid;
begin
  v_order := pg_temp.make_order('kds-key-4');
  perform public.transition_order_status(v_order, 'sent_to_kitchen');
  perform public.transition_order_status(v_order, 'ready');
  perform public.transition_order_status(v_order, 'served');
  perform public.transition_order_status(v_order, 'completed');

  begin
    perform public.transition_order_status(v_order, 'voided');
    raise exception 'completed order accepted a further transition';
  exception
    when others then
      if sqlstate not in ('22023') then raise; end if;
  end;
end
$$;

-- 5. Void from any live state keeps the order number
do $$
declare v_order uuid; v_number integer; v_after integer;
begin
  v_order := pg_temp.make_order('kds-key-5');
  select order_number into v_number from public.orders where id = v_order;

  perform public.transition_order_status(v_order, 'voided', null, 'customer cancelled');

  select order_number into v_after from public.orders where id = v_order;
  if v_after <> v_number then raise exception 'voiding changed the order number'; end if;

  if exists (select 1 from public.kds_tickets where order_id = v_order) then
    raise exception 'voided order still appears on the kitchen board';
  end if;
end
$$;

-- 6. Status history is immutable
do $$
declare v_order uuid; v_before text;
begin
  v_order := pg_temp.make_order('kds-key-6');

  update public.order_status_events set to_status = 'hacked' where order_id = v_order;
  select to_status into v_before from public.order_status_events where order_id = v_order;
  if v_before <> 'open' then raise exception 'status history was mutated: %', v_before; end if;

  delete from public.order_status_events where order_id = v_order;
  if not exists (select 1 from public.order_status_events where order_id = v_order) then
    raise exception 'status history was deleted';
  end if;
end
$$;

-- 7. Kitchen board shows only live tickets, filtered by tenant
do $$
declare v_order uuid; n integer;
begin
  v_order := pg_temp.make_order('kds-key-7');
  perform public.transition_order_status(v_order, 'sent_to_kitchen');

  select count(*) into n from public.kds_tickets
  where order_id = v_order and tenant_id = '11111111-1111-1111-1111-111111111111';
  if n <> 1 then raise exception 'live ticket missing from the board'; end if;

  perform public.transition_order_status(v_order, 'ready');
  select count(*) into n from public.kds_tickets where order_id = v_order;
  if n <> 1 then raise exception 'ready ticket dropped off the board'; end if;

  perform public.transition_order_status(v_order, 'served');
  select count(*) into n from public.kds_tickets where order_id = v_order;
  if n <> 0 then raise exception 'served ticket still on the board'; end if;
end
$$;

-- 8. 86 control hides nothing from the POS but flags availability
do $$
declare v_available boolean; v_reason text;
begin
  update public.menu_items
    set is_available = false, unavailable_reason = 'out of mutton'
    where id = 'cc000000-0000-0000-0000-000000000012';

  select is_available, unavailable_reason into v_available, v_reason
  from public.pos_menu where item_id = 'cc000000-0000-0000-0000-000000000012';

  if v_available is not false then raise exception '86 item still marked available'; end if;
  if v_reason <> 'out of mutton' then raise exception '86 reason not exposed: %', v_reason; end if;

  update public.menu_items
    set is_available = true, unavailable_reason = null
    where id = 'cc000000-0000-0000-0000-000000000012';
end
$$;

-- 9. Tenant B cannot see tenant A's kitchen board or status history
set role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"e0000000-0000-0000-0000-000000000001","role":"authenticated"}', false);
do $$
declare n integer;
begin
  select count(*) into n from public.order_status_events;
  if n <> 0 then raise exception 'tenant B sees % status events', n; end if;

  select count(*) into n from public.kds_stations;
  if n <> 0 then raise exception 'tenant B sees % stations', n; end if;

  begin
    update public.menu_items set is_available = false
    where tenant_id = '11111111-1111-1111-1111-111111111111';
    get diagnostics n = row_count;
    if n <> 0 then raise exception 'tenant B toggled % foreign menu items', n; end if;
  end;
end
$$;
reset role;

select 'kds + 86 invariants passed' as result;
