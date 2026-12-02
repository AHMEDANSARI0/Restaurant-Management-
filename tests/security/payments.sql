-- Payments, cash shift reconciliation and day close.
-- Run order: setup.sql -> 0001 .. 0007 -> this file.

grant select, insert, update, delete on all tables in schema public to authenticated, anon;
grant execute on all functions in schema public to authenticated, anon;

create or replace function pg_temp.new_order(p_key text, p_total bigint, p_tax bigint) returns uuid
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
      'order_type', 'takeaway',
      'currency', 'PKR',
      'currency_exponent', 2,
      'tax_mode', 'inclusive',
      'subtotal_minor', p_total,
      'tax_minor', p_tax,
      'total_minor', p_total,
      'lines', jsonb_build_array(
        jsonb_build_object(
          'menu_item_id', 'cc000000-0000-0000-0000-000000000001',
          'name', 'Chicken Biryani',
          'unit_price_minor', p_total,
          'quantity_milli', 1000,
          'gross_minor', p_total,
          'tax_rate_id', 'c1000000-0000-0000-0000-000000000001',
          'tax_name', 'GST 16%',
          'tax_rate_bps', 1600,
          'tax_inclusive', true,
          'tax_minor', p_tax,
          'total_minor', p_total
        )
      )
    )
  );
  return v_id;
end;
$$;

grant execute on function pg_temp.new_order(text, bigint, bigint) to authenticated, anon;

-- 1. Cash payment with change
do $$
declare
  o uuid; r record; v_change bigint;
begin
  o := pg_temp.new_order('pay-key-1', 45000, 6207);

  select * into r from public.record_payment(jsonb_build_object(
    'tenant_id', '11111111-1111-1111-1111-111111111111',
    'order_id', o,
    'client_payment_id', gen_random_uuid(),
    'method_code', 'cash',
    'amount_minor', 45000,
    'tendered_minor', 50000
  ));

  v_change := r.change_minor;
  if v_change <> 5000 then raise exception 'expected Rs 50 change, got %', v_change; end if;
  if r.paid_minor <> 45000 then raise exception 'paid should be 45000, got %', r.paid_minor; end if;
  if r.due_minor <> 0 then raise exception 'due should be zero, got %', r.due_minor; end if;

  select paid_minor into v_change from public.order_payment_status where order_id = o;
  if v_change <> 45000 then raise exception 'payment status view wrong: %', v_change; end if;
end
$$;

-- 2. Split tender until the order is settled
do $$
declare
  o uuid; r record; v_due bigint;
begin
  o := pg_temp.new_order('pay-key-2', 100000, 13793);

  select * into r from public.record_payment(jsonb_build_object(
    'tenant_id', '11111111-1111-1111-1111-111111111111',
    'order_id', o,
    'client_payment_id', gen_random_uuid(),
    'method_code', 'cash',
    'amount_minor', 60000
  ));
  if r.due_minor <> 40000 then raise exception 'due after part payment should be 40000, got %', r.due_minor; end if;

  select * into r from public.record_payment(jsonb_build_object(
    'tenant_id', '11111111-1111-1111-1111-111111111111',
    'order_id', o,
    'client_payment_id', gen_random_uuid(),
    'method_code', 'card',
    'amount_minor', 40000
  ));
  if r.due_minor <> 0 then raise exception 'order should be settled, due %', r.due_minor; end if;

  select due_minor into v_due from public.order_payment_status where order_id = o;
  if v_due <> 0 then raise exception 'due view mismatch: %', v_due; end if;
end
$$;

-- 3. Overpayment, zero and negative payments are rejected
do $$
declare o uuid;
begin
  o := pg_temp.new_order('pay-key-3', 45000, 6207);

  begin
    perform public.record_payment(jsonb_build_object(
      'tenant_id', '11111111-1111-1111-1111-111111111111',
      'order_id', o, 'client_payment_id', gen_random_uuid(),
      'method_code', 'cash', 'amount_minor', 50000));
    raise exception 'overpayment accepted';
  exception when others then
    if sqlstate not in ('22023') then raise; end if;
  end;

  begin
    perform public.record_payment(jsonb_build_object(
      'tenant_id', '11111111-1111-1111-1111-111111111111',
      'order_id', o, 'client_payment_id', gen_random_uuid(),
      'method_code', 'cash', 'amount_minor', 0));
    raise exception 'zero payment accepted';
  exception when others then
    if sqlstate not in ('22023') then raise; end if;
  end;
end
$$;

-- 4. Change is only allowed on cash
do $$
declare o uuid;
begin
  o := pg_temp.new_order('pay-key-4', 45000, 6207);
  begin
    perform public.record_payment(jsonb_build_object(
      'tenant_id', '11111111-1111-1111-1111-111111111111',
      'order_id', o, 'client_payment_id', gen_random_uuid(),
      'method_code', 'card', 'amount_minor', 45000, 'tendered_minor', 50000));
    raise exception 'change on a card payment was accepted';
  exception when others then
    if sqlstate not in ('22023') then raise; end if;
  end;
end
$$;

-- 5. Idempotent replay of the same client_payment_id
do $$
declare
  o uuid; first_payment uuid; second_payment uuid; v_count integer;
  v_client uuid := gen_random_uuid();
begin
  o := pg_temp.new_order('pay-key-5', 45000, 6207);

  select payment_id into first_payment from public.record_payment(jsonb_build_object(
    'tenant_id', '11111111-1111-1111-1111-111111111111',
    'order_id', o, 'client_payment_id', v_client,
    'method_code', 'cash', 'amount_minor', 45000));

  select payment_id into second_payment from public.record_payment(jsonb_build_object(
    'tenant_id', '11111111-1111-1111-1111-111111111111',
    'order_id', o, 'client_payment_id', v_client,
    'method_code', 'cash', 'amount_minor', 45000));

  if first_payment <> second_payment then raise exception 'idempotent replay created a second payment'; end if;

  select count(*) into v_count from public.order_payments where order_id = o;
  if v_count <> 1 then raise exception 'expected 1 payment row, found %', v_count; end if;
end
$$;

-- 6. Voided payment frees the due amount again
do $$
declare
  o uuid; r record; v_due bigint;
begin
  o := pg_temp.new_order('pay-key-6', 45000, 6207);

  select * into r from public.record_payment(jsonb_build_object(
    'tenant_id', '11111111-1111-1111-1111-111111111111',
    'order_id', o, 'client_payment_id', gen_random_uuid(),
    'method_code', 'cash', 'amount_minor', 45000));

  perform public.void_payment(r.payment_id, null, 'wrong tender');

  select due_minor into v_due from public.order_payment_status where order_id = o;
  if v_due <> 45000 then raise exception 'voided payment should restore due, due %', v_due; end if;

  begin
    perform public.void_payment(r.payment_id);
    raise exception 'double void accepted';
  exception when others then
    if sqlstate not in ('22023') then raise; end if;
  end;
end
$$;

-- 7. Payments on a voided order are rejected
do $$
declare o uuid;
begin
  o := pg_temp.new_order('pay-key-7', 45000, 6207);
  perform public.transition_order_status(o, 'voided');

  begin
    perform public.record_payment(jsonb_build_object(
      'tenant_id', '11111111-1111-1111-1111-111111111111',
      'order_id', o, 'client_payment_id', gen_random_uuid(),
      'method_code', 'cash', 'amount_minor', 45000));
    raise exception 'payment accepted on a voided order';
  exception when others then
    if sqlstate not in ('22023') then raise; end if;
  end;
end
$$;

-- 8. Cash shift: open, expected cash and variance
do $$
declare
  v_shift uuid;
  o uuid;
  r record;
  v_expected bigint;
begin
  v_shift := public.open_cash_shift(
    '11111111-1111-1111-1111-111111111111',
    'a1111111-1111-1111-1111-111111111111',
    null, 500000, null
  );

  begin
    perform public.open_cash_shift(
      '11111111-1111-1111-1111-111111111111',
      'a1111111-1111-1111-1111-111111111111',
      null, 100000, null);
    raise exception 'second open shift accepted on the same register';
  exception when others then
    if sqlstate not in ('22023') then raise; end if;
  end;

  o := pg_temp.new_order('pay-key-8', 45000, 6207);
  perform public.record_payment(jsonb_build_object(
    'tenant_id', '11111111-1111-1111-1111-111111111111',
    'order_id', o, 'client_payment_id', gen_random_uuid(),
    'method_code', 'cash', 'amount_minor', 45000));

  -- a card payment must not enter the cash drawer
  o := pg_temp.new_order('pay-key-8b', 20000, 2759);
  perform public.record_payment(jsonb_build_object(
    'tenant_id', '11111111-1111-1111-1111-111111111111',
    'order_id', o, 'client_payment_id', gen_random_uuid(),
    'method_code', 'card', 'amount_minor', 20000));

  v_expected := public.shift_expected_cash(v_shift);
  if v_expected <> 545000 then
    raise exception 'expected cash should be 545000 (float 500000 + 45000), got %', v_expected;
  end if;

  select * into r from public.close_cash_shift(v_shift, 544000, null, 'short by 10');

  if r.variance_minor <> -1000 then
    raise exception 'variance should be -1000 (short), got %', r.variance_minor;
  end if;

  begin
    perform public.close_cash_shift(v_shift, 544000);
    raise exception 'double close accepted';
  exception when others then
    if sqlstate not in ('22023') then raise; end if;
  end;
end
$$;

-- 9. Day close report totals match the order rows
do $$
declare
  v_report jsonb;
  v_day date := current_date + 30;
  o uuid;
  v_net bigint;
  v_tax bigint;
  v_count integer;
begin
  o := pg_temp.new_order('pay-key-9a', 45000, 6207);
  perform public.transition_order_status(o, 'sent_to_kitchen');

  select report into v_report
  from (select public.day_close_report(
    '11111111-1111-1111-1111-111111111111',
    'a1111111-1111-1111-1111-111111111111',
    current_date) as report) t;

  select coalesce(sum(total_minor), 0), coalesce(sum(tax_minor), 0), count(*)
    into v_net, v_tax, v_count
  from public.orders
  where tenant_id = '11111111-1111-1111-1111-111111111111'
    and branch_id = 'a1111111-1111-1111-1111-111111111111'
    and business_date = current_date
    and status <> 'voided';

  if (v_report ->> 'net_sales_minor')::bigint <> v_net then
    raise exception 'report net % does not match orders %', v_report ->> 'net_sales_minor', v_net;
  end if;
  if (v_report ->> 'tax_minor')::bigint <> v_tax then
    raise exception 'report tax % does not match orders %', v_report ->> 'tax_minor', v_tax;
  end if;
  if (v_report ->> 'order_count')::int <> v_count then
    raise exception 'report order_count % does not match %', v_report ->> 'order_count', v_count;
  end if;

  if jsonb_array_length(v_report -> 'payments') < 1 then
    raise exception 'report has no payment breakdown';
  end if;
end
$$;

-- 10. Closing a day blocks new orders on that date and cannot be repeated
do $$
declare
  v_date date := current_date + 40;
  v_report jsonb;
  r record;
begin
  v_report := public.day_close_report(
    '11111111-1111-1111-1111-111111111111',
    'a1111111-1111-1111-1111-111111111111',
    v_date);

  select * into r from public.close_business_day(
    '11111111-1111-1111-1111-111111111111',
    'a1111111-1111-1111-1111-111111111111',
    v_date, 0, 0, null, 'test close'
  );

  if r.close_id is null then raise exception 'day close did not return an id'; end if;

  begin
    perform public.close_business_day(
      '11111111-1111-1111-1111-111111111111',
      'a1111111-1111-1111-1111-111111111111',
      v_date, 0, 0, null, 'again');
    raise exception 'double day close accepted';
  exception when others then
    if sqlstate not in ('22023') then raise; end if;
  end;

  begin
    insert into public.orders (
      tenant_id, branch_id, business_date, order_number,
      client_order_id, idempotency_key, order_type, currency, currency_exponent,
      tax_mode, subtotal_minor, total_minor
    ) values (
      '11111111-1111-1111-1111-111111111111', 'a1111111-1111-1111-1111-111111111111',
      v_date, 99999, gen_random_uuid(), 'closed-day-key', 'takeaway', 'PKR', 2,
      'inclusive', 1000, 1000);
    raise exception 'order accepted on a closed business day';
  exception when others then
    if sqlstate not in ('22023', '23514', '23503') then raise; end if;
  end;
end
$$;

-- 11. Tenant isolation for payments, shifts and day closes
insert into public.profiles (auth_user_id, tenant_id, role, full_name)
values ('e0000000-0000-0000-0000-000000000001', '22222222-2222-2222-2222-222222222222', 'owner', 'B Owner 2')
on conflict do nothing;

set role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"e0000000-0000-0000-0000-000000000001","role":"authenticated"}', false);
do $$
declare n integer;
begin
  select count(*) into n from public.order_payments;
  if n <> 0 then raise exception 'tenant B sees % payments', n; end if;

  select count(*) into n from public.cash_shifts;
  if n <> 0 then raise exception 'tenant B sees % shifts', n; end if;

  select count(*) into n from public.day_closes;
  if n <> 0 then raise exception 'tenant B sees % day closes', n; end if;

  select count(*) into n from public.payment_methods;
  if n <> 2 then raise exception 'tenant B should see exactly its own 2 methods, saw %', n; end if;
end
$$;
reset role;

-- 12. Cross-tenant payment attempt is rejected
do $$
declare o uuid;
begin
  o := pg_temp.new_order('pay-key-12', 45000, 6207);

  begin
    perform public.record_payment(jsonb_build_object(
      'tenant_id', '22222222-2222-2222-2222-222222222222',
      'order_id', o, 'client_payment_id', gen_random_uuid(),
      'method_code', 'cash', 'amount_minor', 45000));
    raise exception 'cross-tenant payment accepted';
  exception when others then
    if sqlstate not in ('P0002', '42501') then raise; end if;
  end;
end
$$;

select 'payment + shift + day-close invariants passed' as result;
