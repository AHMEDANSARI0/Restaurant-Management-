-- Phase 43 — bill ke baad add-on order (dusra round).
-- Run order: setup.sql -> 0001 .. 0028 -> this file.

create or replace function pg_temp.new_round_order(p_key text, p_total bigint, p_table uuid, p_session uuid)
returns uuid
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
      'subtotal_minor', p_total,
      'tax_minor', 0,
      'total_minor', p_total,
      'lines', jsonb_build_array(
        jsonb_build_object(
          'menu_item_id', 'cc000000-0000-0000-0000-000000000001',
          'name', 'Chai',
          'unit_price_minor', p_total,
          'quantity_milli', 1000,
          'gross_minor', p_total,
          'tax_inclusive', true,
          'tax_minor', 0,
          'total_minor', p_total
        )
      )
    )
  );

  update public.orders
  set table_id = p_table, table_session_id = p_session
  where id = v_id;

  return v_id;
end;
$$;

create or replace function pg_temp.pay_order(p_order uuid, p_amount bigint)
returns uuid
language plpgsql
as $$
declare
  v_payment uuid;
begin
  select payment_id into v_payment from public.record_payment(
    jsonb_build_object(
      'tenant_id', '11111111-1111-1111-1111-111111111111',
      'order_id', p_order,
      'client_payment_id', gen_random_uuid(),
      'method_code', 'cash',
      'amount_minor', p_amount
    )
  );
  return v_payment;
end;
$$;

create or replace function pg_temp.clean_table(p_tenant uuid, p_branch uuid, p_code text)
returns uuid
language plpgsql
as $$
declare
  v_table uuid;
begin
  select id into v_table from public.dining_tables
  where tenant_id = p_tenant and branch_id = p_branch and code = p_code;

  if v_table is null then
    insert into public.dining_tables (tenant_id, branch_id, code, seats)
    values (p_tenant, p_branch, p_code, 4)
    returning id into v_table;
  end if;

  delete from public.order_payments where tenant_id = p_tenant
    and order_id in (select id from public.orders where tenant_id = p_tenant and table_id = v_table);
  delete from public.orders where tenant_id = p_tenant and table_id = v_table;
  delete from public.table_sessions where tenant_id = p_tenant and table_id = v_table;

  return v_table;
end;
$$;

do $$
declare
  v_tenant uuid := '11111111-1111-1111-1111-111111111111';
  v_branch uuid := 'a1111111-1111-1111-1111-111111111111';
  v_table uuid;
  v_other_table uuid;
  v_empty_table uuid;
  v_session uuid;
  v_round jsonb;
  v_parent uuid;
  v_child uuid;
  v_child2 uuid;
  v_child3 uuid;
  v_payment uuid;
  v_linked_parent uuid;
  v_linked_round smallint;
begin
  v_table := pg_temp.clean_table(v_tenant, v_branch, 'AD1');
  v_other_table := pg_temp.clean_table(v_tenant, v_branch, 'AD2');
  v_empty_table := pg_temp.clean_table(v_tenant, v_branch, 'AD9');

  -- 1. pehla round: order banta hai, session khulti hai
  v_session := public.table_session_open(jsonb_build_object(
    'tenant_id', v_tenant,
    'branch_id', v_branch,
    'table_id', v_table,
    'guest_count', 2
  ));

  v_parent := pg_temp.new_round_order('addon-parent-1', 50000, v_table, v_session);

  -- 2. bill abhi paid nahi — add-on band
  begin
    perform public.order_addon_open(jsonb_build_object(
      'tenant_id', v_tenant, 'branch_id', v_branch, 'table_id', v_table
    ));
    raise exception 'unpaid bill par add-on khul gaya';
  exception
    when sqlstate '23514' then null;
  end;

  -- 3. poora payment — ab add-on khulta hai
  v_payment := pg_temp.pay_order(v_parent, 50000);

  if not public.order_is_settled(v_tenant, v_parent) then
    raise exception 'poora paid hone ke baad bhi settled false';
  end if;

  v_round := public.order_addon_open(jsonb_build_object(
    'tenant_id', v_tenant, 'branch_id', v_branch, 'table_id', v_table
  ));

  if (v_round ->> 'parent_order_id')::uuid <> v_parent then
    raise exception 'parent order ghalat aaya: %', v_round ->> 'parent_order_id';
  end if;

  if (v_round ->> 'round')::integer <> 2 then
    raise exception 'round 2 hona chahiye, mila %', v_round ->> 'round';
  end if;

  if (v_round ->> 'table_session_id')::uuid <> v_session then
    raise exception 'khuli session dobara istemal nahi hui';
  end if;

  if (v_round ->> 'opened_session')::boolean then
    raise exception 'session khuli thi magar naya khola gaya';
  end if;

  -- 4. naya order usi session mein banta hai aur purane se jurta hai
  v_child := pg_temp.new_round_order('addon-child-1', 8000, v_table, v_session);

  v_round := public.order_addon_link(jsonb_build_object(
    'tenant_id', v_tenant,
    'order_id', v_child,
    'parent_order_id', v_parent
  ));

  if (v_round ->> 'addon_round')::integer <> 2 then
    raise exception 'linked round 2 nahi hua: %', v_round ->> 'addon_round';
  end if;

  select addon_of, addon_round into v_linked_parent, v_linked_round
  from public.orders where id = v_child;

  if v_linked_parent is distinct from v_parent then
    raise exception 'addon_of likha nahi gaya';
  end if;

  if v_linked_round <> 2 then
    raise exception 'orders.addon_round 2 nahi hua';
  end if;

  -- 5. purana bill chhua nahi gaya
  if (select total_minor from public.orders where id = v_parent) <> 50000 then
    raise exception 'purane bill ka total badal gaya';
  end if;

  if (select coalesce(sum(amount_minor), 0) from public.order_payments where order_id = v_child) <> 0 then
    raise exception 'naye order par payment khud se nahi honi chahiye';
  end if;

  -- 6. dobara link mana
  begin
    perform public.order_addon_link(jsonb_build_object(
      'tenant_id', v_tenant,
      'order_id', v_child,
      'parent_order_id', v_parent
    ));
    raise exception 'aik order do dafa add-on ban gaya';
  exception
    when sqlstate '22023' then null;
  end;

  -- 7. khud ka parent mana
  v_child2 := pg_temp.new_round_order('addon-child-2', 3000, v_table, v_session);

  begin
    perform public.order_addon_link(jsonb_build_object(
      'tenant_id', v_tenant,
      'order_id', v_child2,
      'parent_order_id', v_child2
    ));
    raise exception 'order khud ka add-on ban gaya';
  exception
    when sqlstate '22023' then null;
  end;

  -- 8. dusri table ka parent qabool nahi
  declare
    v_other_parent uuid;
    v_other_session uuid;
  begin
    v_other_session := public.table_session_open(jsonb_build_object(
      'tenant_id', v_tenant, 'branch_id', v_branch, 'table_id', v_other_table
    ));
    v_other_parent := pg_temp.new_round_order('addon-other-parent', 2000, v_other_table, v_other_session);
    perform pg_temp.pay_order(v_other_parent, 2000);

    begin
      perform public.order_addon_link(jsonb_build_object(
        'tenant_id', v_tenant,
        'order_id', v_child2,
        'parent_order_id', v_other_parent
      ));
      raise exception 'dusri table ka parent qabool ho gaya';
    exception
      when sqlstate '23514' then null;
    end;

    if not public.order_is_settled(v_tenant, v_other_parent) then
      raise exception 'doosri table ka parent settled nahi hua';
    end if;
  end;

  -- 9. rounds ki list
  v_round := public.table_rounds(v_tenant, v_table, 20);

  if jsonb_array_length(v_round) < 2 then
    raise exception 'table_rounds ne rounds nahi diye';
  end if;

  if not (v_round -> 0 ->> 'settled')::boolean then
    raise exception 'pehla round settled nahi dikha';
  end if;

  -- 10. payment void — bill phir se unsettled, add-on band
  perform public.void_payment(v_payment, null);

  if public.order_is_settled(v_tenant, v_parent) then
    raise exception 'payment void hone ke baad bhi settled true';
  end if;

  begin
    perform public.order_addon_open(jsonb_build_object(
      'tenant_id', v_tenant, 'branch_id', v_branch, 'table_id', v_table
    ));
    raise exception 'refund/void ke baad bhi add-on khul gaya';
  exception
    when sqlstate '23514' then null;
  end;

  -- dobara payment — settled
  v_payment := pg_temp.pay_order(v_parent, 50000);

  if not public.order_is_settled(v_tenant, v_parent) then
    raise exception 'dobara payment ke baad settled false';
  end if;

  -- 11. session band — add-on naya session kholta hai
  perform public.table_session_close(jsonb_build_object(
    'tenant_id', v_tenant,
    'table_id', v_table,
    'reason', 'staff'
  ));

  v_round := public.order_addon_open(jsonb_build_object(
    'tenant_id', v_tenant, 'branch_id', v_branch, 'table_id', v_table
  ));

  if not (v_round ->> 'opened_session')::boolean then
    raise exception 'band session ke baad naya session nahi khula';
  end if;

  if (v_round ->> 'table_session_id')::uuid = v_session then
    raise exception 'band session dobara istemal hui';
  end if;

  -- 12. koi pichla order nahi — add-on mana
  begin
    perform public.order_addon_open(jsonb_build_object(
      'tenant_id', v_tenant, 'branch_id', v_branch, 'table_id', v_empty_table
    ));
    raise exception 'khali table par add-on khul gaya';
  exception
    when sqlstate '23514' then null;
  end;

  -- 13. anjaan parent addon_of mein nahi ja sakta (FK)
  v_child3 := pg_temp.new_round_order('addon-child-3', 1000, v_table, null);

  begin
    update public.orders set addon_of = gen_random_uuid() where id = v_child3;
    raise exception 'anjaan parent addon_of mein likh diya gaya';
  exception
    when foreign_key_violation then null;
  end;

  -- 14. round ki hadd
  begin
    update public.orders set addon_round = 0 where id = v_child3;
    raise exception 'addon_round 0 qabool ho gaya';
  exception
    when check_violation then null;
  end;
end
$$;
