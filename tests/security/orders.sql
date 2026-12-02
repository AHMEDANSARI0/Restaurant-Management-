-- Order creation, numbering and tenant isolation invariants.
-- Run order: setup.sql -> 0001 .. 0005 -> rls.sql -> this file.

grant select, insert, update, delete on all tables in schema public to authenticated, anon;
grant execute on all functions in schema public to authenticated, anon;

create or replace function pg_temp.order_payload(
  p_key text,
  p_client uuid,
  p_device uuid default null,
  p_number_hint text default null
) returns jsonb
language sql
as $$
  select jsonb_build_object(
    'tenant_id', '11111111-1111-1111-1111-111111111111',
    'branch_id', 'a1111111-1111-1111-1111-111111111111',
    'business_date', current_date,
    'device_id', p_device,
    'client_order_id', p_client,
    'idempotency_key', p_key,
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
    'tax_breakdown', jsonb_build_array(
      jsonb_build_object('rateId', 'gst', 'name', 'GST 16%', 'rateBps', 1600, 'mode', 'inclusive', 'taxableBaseMinor', 38793, 'taxMinor', 6207)
    ),
    'lines', jsonb_build_array(
      jsonb_build_object(
        'menu_item_id', 'cc000000-0000-0000-0000-000000000001',
        'name', 'Chicken Biryani',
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
        'notes', p_number_hint,
        'modifiers', jsonb_build_array(
          jsonb_build_object(
            'modifier_option_id', 'cf000000-0000-0000-0000-000000000004',
            'name', 'Extra raita',
            'price_delta_minor', 5000,
            'quantity', 1
          )
        )
      )
    )
  );
$$;

-- 1. First order gets number 1 and freezes its lines
do $$
declare r record; v_count integer;
begin
  select * into r from public.create_order(pg_temp.order_payload('test-key-0001', gen_random_uuid()));

  if r.order_number <> 1 then
    raise exception 'first order should be number 1, got %', r.order_number;
  end if;
  if r.idempotent then
    raise exception 'first call must not be flagged idempotent';
  end if;

  select count(*) into v_count from public.order_items where order_id = r.order_id;
  if v_count <> 1 then raise exception 'expected 1 line, found %', v_count; end if;

  select count(*) into v_count from public.order_item_modifiers
  where order_item_id in (select id from public.order_items where order_id = r.order_id);
  if v_count <> 1 then raise exception 'expected 1 modifier, found %', v_count; end if;
end
$$;

-- 2. Idempotency: same key returns the same order, no second row
do $$
declare a record; b record; v_count integer;
begin
  select * into a from public.create_order(pg_temp.order_payload('test-key-idem', gen_random_uuid()));
  select * into b from public.create_order(pg_temp.order_payload('test-key-idem', gen_random_uuid()));

  if a.order_id <> b.order_id then
    raise exception 'idempotent replay produced a second order';
  end if;
  if not b.idempotent then
    raise exception 'replay must be flagged idempotent';
  end if;

  select count(*) into v_count from public.orders where idempotency_key = 'test-key-idem';
  if v_count <> 1 then raise exception 'idempotency key produced % rows', v_count; end if;
end
$$;

-- 3. Same client_order_id (offline replay) never duplicates
do $$
declare v_client uuid := gen_random_uuid(); a record; b record;
begin
  select * into a from public.create_order(pg_temp.order_payload('test-key-client-a', v_client));
  select * into b from public.create_order(pg_temp.order_payload('test-key-client-b', v_client));
  if a.order_id <> b.order_id then
    raise exception 'client_order_id replay produced a second order';
  end if;
end
$$;

-- 4. Gap-free numbering across the block boundary
do $$
declare
  i integer;
  r record;
  v_numbers integer[];
  v_expected integer;
  v_date date := current_date;
begin
  for i in 1..30 loop
    select * into r from public.create_order(
      pg_temp.order_payload('gap-key-' || i, gen_random_uuid())
    );
    v_numbers := array_append(v_numbers, r.order_number);
  end loop;

  if array_length(v_numbers, 1) <> 30 then
    raise exception 'expected 30 orders, got %', array_length(v_numbers, 1);
  end if;

  for i in 1..30 loop
    if v_numbers[i] <> v_numbers[1] + i - 1 then
      raise exception 'numbering has a gap at position %: % after %', i, v_numbers[i], v_numbers[i - 1];
    end if;
  end loop;

  if v_numbers[1] < 1 then raise exception 'numbering must start above zero'; end if;

  select count(distinct order_number) into v_expected
  from public.orders
  where tenant_id = '11111111-1111-1111-1111-111111111111'
    and branch_id = 'a1111111-1111-1111-1111-111111111111'
    and business_date = v_date;

  select count(*) into i from public.orders
  where tenant_id = '11111111-1111-1111-1111-111111111111'
    and branch_id = 'a1111111-1111-1111-1111-111111111111'
    and business_date = v_date;

  if v_expected <> i then
    raise exception 'duplicate order numbers exist (% distinct of %)', v_expected, i;
  end if;
end
$$;

-- 5. Releasing a tail and reserving again continues the series without gaps
insert into public.devices (id, tenant_id, branch_id, name, device_token_hash, is_registered)
values ('d1000000-0000-0000-0000-000000000001', '11111111-1111-1111-1111-111111111111',
        'a1111111-1111-1111-1111-111111111111', 'POS 1', 'hash-pos-1', true)
on conflict do nothing;

do $$
declare
  r record;
  v_device uuid := 'd1000000-0000-0000-0000-000000000001';
  v_block uuid;
  v_end integer;
  v_next record;
begin
  select * into r from public.reserve_order_number_block(
    '11111111-1111-1111-1111-111111111111',
    'a1111111-1111-1111-1111-111111111111',
    current_date,
    v_device,
    10
  );

  v_block := r.block_id;
  v_end := r.end_number;

  perform public.create_order(
    jsonb_set(
      pg_temp.order_payload('tail-key-1', gen_random_uuid(), v_device),
      '{number_block_id}',
      to_jsonb(v_block)
    )
  );

  perform public.release_order_number_block(v_block, r.start_number);

  select * into v_next from public.reserve_order_number_block(
    '11111111-1111-1111-1111-111111111111',
    'a1111111-1111-1111-1111-111111111111',
    current_date,
    v_device,
    10
  );

  if v_next.start_number <> r.start_number + 1 then
    raise exception 'released tail not reused: next start %, expected %',
      v_next.start_number, r.start_number + 1;
  end if;
  if v_next.end_number > v_end then
    raise exception 'reused block overran the original tail (% > %)', v_next.end_number, v_end;
  end if;
end
$$;

-- 6. An order number outside its block is rejected
do $$
declare
  r record;
begin
  select * into r from public.reserve_order_number_block(
    '11111111-1111-1111-1111-111111111111',
    'a1111111-1111-1111-1111-111111111111',
    current_date + 5,
    null,
    5
  );

  begin
    insert into public.orders (
      tenant_id, branch_id, business_date, order_number, number_block_id,
      client_order_id, idempotency_key, order_type, currency, currency_exponent,
      tax_mode, subtotal_minor, total_minor
    ) values (
      '11111111-1111-1111-1111-111111111111', 'a1111111-1111-1111-1111-111111111111',
      current_date + 5, r.end_number + 100, r.block_id,
      gen_random_uuid(), 'outside-block-key', 'takeaway', 'PKR', 2,
      'inclusive', 1000, 1000
    );
    raise exception 'order number outside the block was accepted';
  exception
    when check_violation then null;
    when others then
      if sqlstate not in ('22023', '23514') then raise; end if;
  end;
end
$$;

-- 7. A discount above the subtotal is rejected
do $$
begin
  begin
    insert into public.orders (
      tenant_id, branch_id, business_date, order_number, number_block_id,
      client_order_id, idempotency_key, order_type, currency, currency_exponent,
      tax_mode, subtotal_minor, discount_minor, total_minor
    ) values (
      '11111111-1111-1111-1111-111111111111', 'a1111111-1111-1111-1111-111111111111',
      current_date + 6, 1, null,
      gen_random_uuid(), 'over-discount-key', 'takeaway', 'PKR', 2,
      'inclusive', 1000, 5000, 1000
    );
    raise exception 'over-discount was accepted';
  exception
    when check_violation then null;
    when others then
      if sqlstate not in ('22023', '23514') then raise; end if;
  end;
end
$$;

-- 8. Orders can never be hard-deleted
do $$
declare v_before integer; v_after integer;
begin
  select count(*) into v_before from public.orders;
  delete from public.orders where tenant_id = '11111111-1111-1111-1111-111111111111';
  select count(*) into v_after from public.orders;
  if v_after <> v_before then
    raise exception 'orders were deleted (% -> %)', v_before, v_after;
  end if;
end
$$;

-- 9. Tenant isolation on orders and lines
insert into public.profiles (auth_user_id, tenant_id, role, full_name)
values ('e0000000-0000-0000-0000-000000000001', '22222222-2222-2222-2222-222222222222', 'owner', 'B Owner 2')
on conflict do nothing;

set role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"e0000000-0000-0000-0000-000000000001","role":"authenticated"}', false);
do $$
declare n integer;
begin
  select count(*) into n from public.orders;
  if n <> 0 then raise exception 'tenant B sees % orders from tenant A', n; end if;

  select count(*) into n from public.order_items;
  if n <> 0 then raise exception 'tenant B sees % order lines from tenant A', n; end if;

  select count(*) into n from public.menu_items where tenant_id = '11111111-1111-1111-1111-111111111111';
  if n <> 0 then raise exception 'tenant B sees tenant A menu items'; end if;

  select count(*) into n from public.menu_items;
  if n <> 1 then raise exception 'tenant B should see exactly its own 1 item, saw %', n; end if;
end
$$;
reset role;

-- 10. A cross-tenant order insert is blocked
set role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"e0000000-0000-0000-0000-000000000001","role":"authenticated"}', false);
do $$
begin
  begin
    insert into public.orders (
      tenant_id, branch_id, business_date, order_number,
      client_order_id, idempotency_key, order_type, currency, currency_exponent,
      tax_mode, subtotal_minor, total_minor
    ) values (
      '11111111-1111-1111-1111-111111111111', 'a1111111-1111-1111-1111-111111111111',
      current_date, 9001, gen_random_uuid(), 'cross-tenant-key', 'takeaway', 'PKR', 2,
      'inclusive', 1000, 1000
    );
    raise exception 'cross-tenant order insert was allowed';
  exception
    when insufficient_privilege then null;
    when others then
      if sqlstate not in ('42501', '23514', '23503') then raise; end if;
  end;
end
$$;
reset role;

select 'order + numbering invariants passed' as result;
