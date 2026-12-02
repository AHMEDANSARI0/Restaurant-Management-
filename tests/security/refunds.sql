-- Refunds (partial returns), shift summary (Z-report) and sales report.
-- Run order: setup.sql -> 0001 .. 0008 -> this file.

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

create or replace function pg_temp.pay(p_order uuid, p_amount bigint, p_method text default 'cash') returns void
language sql
as $$
  select public.record_payment(jsonb_build_object(
    'tenant_id', '11111111-1111-1111-1111-111111111111',
    'order_id', p_order,
    'client_payment_id', gen_random_uuid(),
    'method_code', p_method,
    'amount_minor', p_amount
  ));
$$;

grant execute on function pg_temp.pay(uuid, bigint, text) to authenticated, anon;

-- 1. Full refund returns the whole amount
do $$
declare
  o uuid; r record;
begin
  o := pg_temp.new_order('ref-key-1', 30000, 4138);
  perform pg_temp.pay(o, 30000);

  if public.refundable_amount(o) <> 30000 then
    raise exception 'refundable should be 30000, got %', public.refundable_amount(o);
  end if;

  select * into r from public.record_refund(jsonb_build_object(
    'tenant_id', '11111111-1111-1111-1111-111111111111',
    'order_id', o,
    'client_refund_id', gen_random_uuid(),
    'amount_minor', 30000,
    'method_code', 'cash',
    'reason', 'Customer changed mind'
  ));

  if r.idempotent then raise exception 'first refund must not be idempotent'; end if;
  if r.refundable_minor <> 0 then raise exception 'refundable should be 0 after full refund, got %', r.refundable_minor; end if;
end $$;

-- 2. Partial refund keeps the rest refundable
do $$
declare
  o uuid; r record;
begin
  o := pg_temp.new_order('ref-key-2', 50000, 6897);
  perform pg_temp.pay(o, 50000);

  select * into r from public.record_refund(jsonb_build_object(
    'tenant_id', '11111111-1111-1111-1111-111111111111',
    'order_id', o,
    'client_refund_id', gen_random_uuid(),
    'amount_minor', 20000,
    'method_code', 'card',
    'reason', 'One item returned'
  ));

  if r.refunded_minor <> 20000 then raise exception 'refunded should be 20000, got %', r.refunded_minor; end if;
  if r.refundable_minor <> 30000 then raise exception 'refundable should be 30000, got %', r.refundable_minor; end if;
end $$;

-- 3. Refund above the paid amount is rejected
do $$
declare
  o uuid;
begin
  o := pg_temp.new_order('ref-key-3', 20000, 2759);
  perform pg_temp.pay(o, 20000);

  begin
    perform public.record_refund(jsonb_build_object(
      'tenant_id', '11111111-1111-1111-1111-111111111111',
      'order_id', o,
      'client_refund_id', gen_random_uuid(),
      'amount_minor', 20001,
      'method_code', 'cash',
      'reason', 'Too much'
    ));
    raise exception 'over-refund should have failed';
  exception when others then
    if sqlerrm not like '%exceeds refundable%' then raise; end if;
  end;
end $$;

-- 4. Zero amount and missing reason are rejected
do $$
declare
  o uuid;
begin
  o := pg_temp.new_order('ref-key-4', 10000, 1379);
  perform pg_temp.pay(o, 10000);

  begin
    perform public.record_refund(jsonb_build_object(
      'tenant_id', '11111111-1111-1111-1111-111111111111',
      'order_id', o,
      'client_refund_id', gen_random_uuid(),
      'amount_minor', 0,
      'method_code', 'cash',
      'reason', 'nothing'
    ));
    raise exception 'zero refund should have failed';
  exception when others then
    if sqlerrm not like '%greater than zero%' then raise; end if;
  end;

  begin
    perform public.record_refund(jsonb_build_object(
      'tenant_id', '11111111-1111-1111-1111-111111111111',
      'order_id', o,
      'client_refund_id', gen_random_uuid(),
      'amount_minor', 5000,
      'method_code', 'cash',
      'reason', ''
    ));
    raise exception 'missing reason should have failed';
  exception when others then
    if sqlerrm not like '%reason is required%' then raise; end if;
  end;
end $$;

-- 5. Same client_refund_id replays instead of double refunding
do $$
declare
  o uuid; key uuid := gen_random_uuid(); first_r record; second_r record;
begin
  o := pg_temp.new_order('ref-key-5', 40000, 5517);
  perform pg_temp.pay(o, 40000);

  select * into first_r from public.record_refund(jsonb_build_object(
    'tenant_id', '11111111-1111-1111-1111-111111111111',
    'order_id', o, 'client_refund_id', key,
    'amount_minor', 15000, 'method_code', 'cash', 'reason', 'Replay test'
  ));

  select * into second_r from public.record_refund(jsonb_build_object(
    'tenant_id', '11111111-1111-1111-1111-111111111111',
    'order_id', o, 'client_refund_id', key,
    'amount_minor', 15000, 'method_code', 'cash', 'reason', 'Replay test'
  ));

  if not second_r.idempotent then raise exception 'replay must be idempotent'; end if;
  if second_r.refund_id <> first_r.refund_id then raise exception 'replay must return the same refund'; end if;
  if public.order_refunded_minor(o) <> 15000 then
    raise exception 'refunded should stay 15000, got %', public.order_refunded_minor(o);
  end if;
end $$;

-- 6. Voided orders cannot be refunded
do $$
declare
  o uuid;
begin
  o := pg_temp.new_order('ref-key-6', 25000, 3448);
  perform pg_temp.pay(o, 25000);
  update public.orders set status = 'voided' where id = o;

  begin
    perform public.record_refund(jsonb_build_object(
      'tenant_id', '11111111-1111-1111-1111-111111111111',
      'order_id', o,
      'client_refund_id', gen_random_uuid(),
      'amount_minor', 5000, 'method_code', 'cash', 'reason', 'Voided order'
    ));
    raise exception 'refund on voided order should have failed';
  exception when others then
    if sqlerrm not like '%voided order%' then raise; end if;
  end;
end $$;

-- 7. Voiding a refund gives the money back and cannot be voided twice
do $$
declare
  o uuid; r record; v record;
begin
  o := pg_temp.new_order('ref-key-7', 60000, 8276);
  perform pg_temp.pay(o, 60000);

  select * into r from public.record_refund(jsonb_build_object(
    'tenant_id', '11111111-1111-1111-1111-111111111111',
    'order_id', o, 'client_refund_id', gen_random_uuid(),
    'amount_minor', 60000, 'method_code', 'cash', 'reason', 'Full refund then undo'
  ));

  select * into v from public.void_refund(
    '11111111-1111-1111-1111-111111111111', r.refund_id, null, 'Wrong order');

  if v.refundable_minor <> 60000 then
    raise exception 'voiding must restore 60000, got %', v.refundable_minor;
  end if;

  begin
    perform public.void_refund('11111111-1111-1111-1111-111111111111', r.refund_id, null, 'again');
    raise exception 'double void should have failed';
  exception when others then
    if sqlerrm not like '%already voided%' then raise; end if;
  end;

  if exists (select 1 from public.refunds where id = r.refund_id and status = 'completed') then
    raise exception 'refund row must stay voided';
  end if;
end $$;

-- 8. Unknown payment method is rejected
do $$
declare
  o uuid;
begin
  o := pg_temp.new_order('ref-key-8', 15000, 2069);
  perform pg_temp.pay(o, 15000);

  begin
    perform public.record_refund(jsonb_build_object(
      'tenant_id', '11111111-1111-1111-1111-111111111111',
      'order_id', o, 'client_refund_id', gen_random_uuid(),
      'amount_minor', 5000, 'method_code', 'bitcoin', 'reason', 'Unknown method'
    ));
    raise exception 'unknown method should have failed';
  exception when others then
    if sqlerrm not like '%unknown payment method%' then raise; end if;
  end;
end $$;

-- 9. Shift summary (Z-report) reconciles the drawer
do $$
declare
  o uuid; s uuid; j jsonb;
  v_opened timestamptz;
  v_cash bigint;
  v_refund bigint;
  v_expected bigint;
  v_sum_payments bigint;
begin
  delete from public.cash_shifts where status = 'open';

  s := public.open_cash_shift(
    '11111111-1111-1111-1111-111111111111',
    'a1111111-1111-1111-1111-111111111111', null, 10000, null
  );

  select opened_at into v_opened from public.cash_shifts where id = s;

  o := pg_temp.new_order('ref-key-9', 20000, 2759);
  perform pg_temp.pay(o, 20000, 'cash');
  perform pg_temp.pay(pg_temp.new_order('ref-key-9b', 10000, 1379), 10000, 'card');

  perform public.record_refund(jsonb_build_object(
    'tenant_id', '11111111-1111-1111-1111-111111111111',
    'order_id', o, 'client_refund_id', gen_random_uuid(),
    'amount_minor', 5000, 'method_code', 'cash', 'reason', 'Partial return'
  ));

  select coalesce(sum(p.amount_minor), 0) into v_cash
  from public.order_payments p
  join public.orders ord on ord.id = p.order_id
  where p.tenant_id = '11111111-1111-1111-1111-111111111111'
    and ord.branch_id = 'a1111111-1111-1111-1111-111111111111'
    and p.status = 'captured' and p.method_code = 'cash'
    and p.created_at >= v_opened and p.created_at <= now();

  select coalesce(sum(r.amount_minor), 0) into v_refund
  from public.refunds r
  where r.tenant_id = '11111111-1111-1111-1111-111111111111'
    and r.branch_id = 'a1111111-1111-1111-1111-111111111111'
    and r.status = 'completed' and r.method_code = 'cash'
    and r.created_at >= v_opened and r.created_at <= now();

  j := public.shift_summary(s);

  if (j ->> 'refund_minor')::bigint < v_refund then
    raise exception 'shift refund % should cover cash refunds %', j ->> 'refund_minor', v_refund;
  end if;

  if (j ->> 'cash_collected_minor')::bigint <> v_cash then
    raise exception 'shift cash % should equal ledger %', j ->> 'cash_collected_minor', v_cash;
  end if;

  v_expected := (j ->> 'expected_minor')::bigint;
  if v_expected <> 10000 + v_cash - v_refund then
    raise exception 'expected drawer % should be float + cash - cash refunds (%)',
      v_expected, 10000 + v_cash - v_refund;
  end if;

  select coalesce(sum((row ->> 'amount_minor')::bigint), 0) into v_sum_payments
  from jsonb_array_elements(j -> 'payments') as row;

  if v_sum_payments <> (j ->> 'collected_minor')::bigint then
    raise exception 'payment breakdown must add up to collected';
  end if;

  if jsonb_array_length(j -> 'payments') < 2 then
    raise exception 'Z-report must show both cash and card';
  end if;
end $$;

-- 10. Day report includes refunds and net collected
do $$
declare
  j jsonb;
begin
  j := public.day_close_report(
    '11111111-1111-1111-1111-111111111111',
    'a1111111-1111-1111-1111-111111111111',
    current_date
  );

  if (j ->> 'refund_minor')::bigint < 5000 then
    raise exception 'day report refund should include today refunds, got %', j ->> 'refund_minor';
  end if;

  if (j ->> 'net_collected_minor')::bigint <> (j ->> 'collected_minor')::bigint - (j ->> 'refund_minor')::bigint then
    raise exception 'net collected must equal collected - refunds';
  end if;

  if not (j -> 'payments') @> '[{"method_code":"cash"}]'::jsonb then
    raise exception 'payments breakdown must name the method code';
  end if;

  if (j -> 'payments' -> 0 ->> 'method_name') is null then
    raise exception 'payments breakdown must include method_name';
  end if;
end $$;

-- 11. Sales report rolls up days, methods and top items
do $$
declare
  j jsonb;
begin
  j := public.sales_report(
    '11111111-1111-1111-1111-111111111111',
    'a1111111-1111-1111-1111-111111111111',
    current_date - 7,
    current_date
  );

  if (j ->> 'order_count')::int < 1 then raise exception 'sales report should count orders'; end if;
  if jsonb_array_length(j -> 'daily') < 1 then raise exception 'daily series missing'; end if;
  if jsonb_array_length(j -> 'payment_mix') < 2 then raise exception 'payment mix should have cash and card'; end if;
  if jsonb_array_length(j -> 'top_items') < 1 then raise exception 'top items missing'; end if;
  if (j -> 'top_items' -> 0 ->> 'name') is null then raise exception 'top item needs a name'; end if;

  if (j ->> 'net_collected_minor')::bigint <> (j ->> 'collected_minor')::bigint - (j ->> 'refund_minor')::bigint then
    raise exception 'sales report net collected mismatch';
  end if;
end $$;

-- 12. Tenant isolation: tenant B sees no refunds and cannot refund tenant A orders
do $$
declare
  o uuid; blocked boolean := false; cnt int;
begin
  o := pg_temp.new_order('ref-key-12', 8000, 1103);
  perform pg_temp.pay(o, 8000);

  insert into public.profiles (auth_user_id, tenant_id, role, full_name)
  values ('e0000000-0000-0000-0000-000000000002', '22222222-2222-2222-2222-222222222222', 'owner', 'B Owner')
  on conflict do nothing;

  begin
    perform public.record_refund(jsonb_build_object(
      'tenant_id', '22222222-2222-2222-2222-222222222222',
      'order_id', o, 'client_refund_id', gen_random_uuid(),
      'amount_minor', 1000, 'method_code', 'cash', 'reason', 'Cross tenant'
    ));
  exception when others then
    blocked := true;
    if sqlerrm not like '%order not found%' then raise; end if;
  end;

  if not blocked then raise exception 'tenant B should not refund tenant A orders'; end if;

  set local role authenticated;
  set local "request.jwt.claims" = '{"sub":"e0000000-0000-0000-0000-000000000002","role":"authenticated"}';
  set local role postgres;

  select count(*) into cnt from public.refunds where tenant_id = '22222222-2222-2222-2222-222222222222';
  if cnt <> 0 then raise exception 'tenant B should have no refunds, saw %', cnt; end if;
end $$;

-- 13. Refund rows cannot be deleted
do $$
declare
  o uuid; r record;
begin
  o := pg_temp.new_order('ref-key-13', 12000, 1655);
  perform pg_temp.pay(o, 12000);

  select * into r from public.record_refund(jsonb_build_object(
    'tenant_id', '11111111-1111-1111-1111-111111111111',
    'order_id', o, 'client_refund_id', gen_random_uuid(),
    'amount_minor', 2000, 'method_code', 'cash', 'reason', 'Delete test'
  ));

  delete from public.refunds where id = r.refund_id;

  if not exists (select 1 from public.refunds where id = r.refund_id) then
    raise exception 'refunds must not be deletable';
  end if;
end $$;
