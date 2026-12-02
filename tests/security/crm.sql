-- Phase 9: customers, loyalty points, vouchers, segments aur owner daily summary.
-- Run order: setup.sql -> 0001 .. 0012 -> this file (fresh database).

grant select, insert, update, delete on all tables in schema public to authenticated, anon;
grant execute on all functions in schema public to authenticated, anon;

create or replace function pg_temp.order_payload(
  p_key text,
  p_phone text default null,
  p_name text default null,
  p_total bigint default 45000
) returns jsonb
language sql
as $$
  select jsonb_build_object(
    'tenant_id', '11111111-1111-1111-1111-111111111111',
    'branch_id', 'a1111111-1111-1111-1111-111111111111',
    'business_date', current_date,
    'client_order_id', gen_random_uuid(),
    'idempotency_key', p_key,
    'order_type', 'takeaway',
    'customer_phone', p_phone,
    'customer_name', p_name,
    'currency', 'PKR',
    'currency_exponent', 2,
    'tax_mode', 'inclusive',
    'subtotal_minor', p_total,
    'discount_minor', 0,
    'service_charge_minor', 0,
    'tax_minor', 0,
    'tip_minor', 0,
    'rounding_minor', 0,
    'total_minor', p_total,
    'tax_breakdown', '[]'::jsonb,
    'lines', jsonb_build_array(
      jsonb_build_object(
        'menu_item_id', 'cc000000-0000-0000-0000-000000000001',
        'name', 'Chicken Biryani',
        'unit_price_minor', p_total,
        'quantity_milli', 1000,
        'gross_minor', p_total,
        'discount_minor', 0,
        'tax_rate_id', 'c1000000-0000-0000-0000-000000000001',
        'tax_name', 'GST 16%',
        'tax_rate_bps', 1600,
        'tax_inclusive', true,
        'tax_minor', 0,
        'total_minor', p_total,
        'modifiers', '[]'::jsonb
      )
    )
  );
$$;

-- 1. Order ke phone se customer khud ban jata hai (aur doosri dafa duplicate nahi)
do $$
declare
  v_first record;
  v_second record;
  v_customer uuid;
  v_count integer;
  v_stats record;
begin
  select * into v_first from public.create_order(pg_temp.order_payload('crm-test-0001', '0300-9998887', 'Faisal'));
  select * into v_second from public.create_order(pg_temp.order_payload('crm-test-0002', '03009998887', 'Faisal'));

  select count(*) into v_count from public.customers
  where tenant_id = '11111111-1111-1111-1111-111111111111' and phone = '03009998887';
  if v_count <> 1 then raise exception 'phone should map to exactly 1 customer, got %', v_count; end if;

  select customer_id into v_customer from public.orders where id = v_first.order_id;
  if v_customer is null then raise exception 'order should be linked to a customer'; end if;

  if (select customer_id from public.orders where id = v_second.order_id) <> v_customer then
    raise exception 'both orders should share the same customer';
  end if;

  select orders_count, coalesce(name, '') as name into v_stats from public.customers where id = v_customer;
  if v_stats.orders_count <> 2 then raise exception 'orders_count should be 2, got %', v_stats.orders_count; end if;
  if v_stats.name <> 'Faisal' then raise exception 'customer name should be captured'; end if;
end
$$;

-- 2. Order complete hone par points milte hain (Rs 100 = 1 point)
do $$
declare
  v_order record;
  v_customer uuid;
  v_points integer;
  v_balance integer;
begin
  select * into v_order from public.create_order(
    pg_temp.order_payload('crm-test-0003', '03112223334', 'Hina', 250000)
  );  -- Rs 2,500 -> 25 points

  select customer_id into v_customer from public.orders where id = v_order.order_id;

  perform public.transition_order_status(v_order.order_id, 'sent_to_kitchen', null, null);
  perform public.transition_order_status(v_order.order_id, 'ready', null, null);
  perform public.transition_order_status(v_order.order_id, 'served', null, null);
  perform public.transition_order_status(v_order.order_id, 'completed', null, null);

  select points into v_points from public.loyalty_ledger
  where order_id = v_order.order_id and kind = 'earn';
  if v_points <> 25 then raise exception 'Rs 2500 should earn 25 points, got %', v_points; end if;

  select points into v_balance from public.customers where id = v_customer;
  if v_balance <> 25 then raise exception 'customer balance should be 25, got %', v_balance; end if;

  -- dobara completed par points double na hon
  update public.orders set status = 'completed' where id = v_order.order_id;
  if (select count(*) from public.loyalty_ledger where order_id = v_order.order_id and kind = 'earn') <> 1 then
    raise exception 'points must be earned once per order';
  end if;
end
$$;

-- 3. Void hone par points wapas
do $$
declare
  v_order record;
  v_customer uuid;
  v_before integer;
  v_after integer;
begin
  select * into v_order from public.create_order(pg_temp.order_payload('crm-test-0004', '03117778889', 'Usman', 100000));
  select customer_id into v_customer from public.orders where id = v_order.order_id;

  perform public.transition_order_status(v_order.order_id, 'voided', null, 'test void');

  -- void order par points nahi milte
  if exists (select 1 from public.loyalty_ledger where order_id = v_order.order_id and kind = 'earn') then
    raise exception 'voided order should not earn points';
  end if;

  -- ab ek complete order banate hain aur phir void karke dekhte hain
  select * into v_order from public.create_order(pg_temp.order_payload('crm-test-0005', '03117778889', 'Usman', 200000));
  perform public.transition_order_status(v_order.order_id, 'sent_to_kitchen', null, null);
  perform public.transition_order_status(v_order.order_id, 'ready', null, null);
  perform public.transition_order_status(v_order.order_id, 'served', null, null);
  perform public.transition_order_status(v_order.order_id, 'completed', null, null);

  select points into v_before from public.customers where id = v_customer;
  if v_before <> 20 then raise exception 'expected 20 points after Rs 2000 order, got %', v_before; end if;

  -- completed order ko refund flow void karta hai (status update + refund row)
  update public.orders set status = 'voided' where id = v_order.order_id;

  select points into v_after from public.customers where id = v_customer;
  if v_after <> 0 then raise exception 'void should take the 20 points back, got %', v_after; end if;

  if not exists (
    select 1 from public.loyalty_ledger
    where order_id = v_order.order_id and kind = 'adjust' and points = -20
  ) then
    raise exception 'void should write a negative adjustment row';
  end if;
end
$$;

-- 4. Redeem: points se voucher code banta hai (discount engine par)
do $$
declare
  v_customer uuid := 'e1000000-0000-0000-0000-000000000001';
  v_res record;
  v_discount record;
begin
  perform public.loyalty_adjust_points(jsonb_build_object(
    'customer_id', v_customer, 'points', 250, 'note', 'test top-up'
  ));

  select * into v_res from public.loyalty_redeem_points(jsonb_build_object(
    'customer_id', v_customer, 'points', 100
  ));

  if v_res.voucher_code not like 'LP%' then
    raise exception 'voucher code should start with LP, got %', v_res.voucher_code;
  end if;

  if v_res.amount_minor <> 10000 then
    raise exception '100 points x Rs 1 should be Rs 100 (10000 paisa), got %', v_res.amount_minor;
  end if;

  if v_res.points_left <> 150 then
    raise exception 'points left should be 150, got %', v_res.points_left;
  end if;

  select * into v_discount from public.discounts where code = v_res.voucher_code;
  if v_discount.kind <> 'amount' or v_discount.value_minor <> 10000 or v_discount.max_uses <> 1 then
    raise exception 'voucher discount row is wrong';
  end if;

  if (select count(*) from public.customer_vouchers where code = v_res.voucher_code) <> 1 then
    raise exception 'voucher should be recorded for the customer';
  end if;

  if not exists (
    select 1 from public.loyalty_ledger
    where customer_id = v_customer and kind = 'redeem' and points = -100
  ) then
    raise exception 'redeem should write a negative ledger row';
  end if;
end
$$;

-- 5. Redeem ki limits
do $$
declare
  v_customer uuid := 'e1000000-0000-0000-0000-000000000002';
begin
  begin
    perform public.loyalty_redeem_points(jsonb_build_object('customer_id', v_customer, 'points', 10));
    raise exception 'below minimum redeem should fail';
  exception when others then
    if sqlerrm not like '%minimum%' then raise; end if;
  end;

  begin
    perform public.loyalty_redeem_points(jsonb_build_object('customer_id', v_customer, 'points', 5000));
    raise exception 'redeem above balance should fail';
  exception when others then
    if sqlerrm not like '%only%' then raise; end if;
  end;

  begin
    perform public.loyalty_adjust_points(jsonb_build_object('customer_id', v_customer, 'points', -50));
    raise exception 'negative balance should fail';
  exception when others then
    if sqlerrm not like '%below zero%' then raise; end if;
  end;

  -- program band ho to redeem nahi
  update public.loyalty_configs set is_enabled = false
  where tenant_id = '11111111-1111-1111-1111-111111111111';

  begin
    perform public.loyalty_redeem_points(jsonb_build_object(
      'customer_id', 'e1000000-0000-0000-0000-000000000001', 'points', 100
    ));
    raise exception 'disabled program should reject redeem';
  exception when others then
    if sqlerrm not like '%off%' then raise; end if;
  end;

  update public.loyalty_configs set is_enabled = true
  where tenant_id = '11111111-1111-1111-1111-111111111111';
end
$$;

-- 6. Segments aur tier
do $$
declare r record;
begin
  update public.customers
  set lifetime_spend_minor = 2500000, last_order_at = now() - interval '45 days'
  where id = 'e1000000-0000-0000-0000-000000000003';

  select * into r from public.crm_customers('11111111-1111-1111-1111-111111111111')
  where customer_id = 'e1000000-0000-0000-0000-000000000003';

  if r.segment <> 'lapsed' then raise exception 'old customer should be lapsed, got %', r.segment; end if;
  if r.tier <> 'gold' then raise exception 'Rs 25,000 spend should be gold, got %', r.tier; end if;

  select * into r from public.crm_customers('11111111-1111-1111-1111-111111111111', 'Ali');
  if r.customer_id is null then raise exception 'search by name should find Ali'; end if;

  select * into r from public.crm_customers('11111111-1111-1111-1111-111111111111', '0321');
  if r.phone not like '%0321%' then raise exception 'search by phone digits should work'; end if;
end
$$;

-- 7. Customer profile JSON
do $$
declare v jsonb;
begin
  v := public.crm_customer_profile('e1000000-0000-0000-0000-000000000001');

  if v -> 'customer' ->> 'phone' <> '03001234567' then
    raise exception 'profile should include the customer record';
  end if;
  if jsonb_array_length(v -> 'points_ledger') < 2 then
    raise exception 'profile should list ledger rows (bonus + redeem)';
  end if;
  if jsonb_array_length(v -> 'vouchers') < 1 then
    raise exception 'profile should list the redeemed voucher';
  end if;
end
$$;

-- 8. Owner daily summary
do $$
declare
  v_order record;
  v_summary jsonb;
begin
  select * into v_order from public.create_order(pg_temp.order_payload('crm-test-0008', '03005556666', 'Ayesha', 300000));

  perform public.record_payment(jsonb_build_object(
    'tenant_id', '11111111-1111-1111-1111-111111111111',
    'order_id', v_order.order_id,
    'client_payment_id', gen_random_uuid(),
    'method_code', 'cash',
    'amount_minor', 300000,
    'tendered_minor', 500000
  ));

  v_summary := public.owner_daily_summary(
    'a1111111-1111-1111-1111-111111111111', current_date
  );

  if (v_summary ->> 'orders')::integer < 1 then
    raise exception 'summary should count today''s orders';
  end if;
  if (v_summary ->> 'sales_minor')::bigint < 300000 then
    raise exception 'summary sales should include the paid order';
  end if;
  if (v_summary -> 'by_method' ->> 'cash')::bigint < 300000 then
    raise exception 'summary should split cash payments';
  end if;
  if jsonb_array_length(v_summary -> 'top_items') < 1 then
    raise exception 'summary should list top items';
  end if;
  if (v_summary ->> 'new_customers')::integer < 1 then
    raise exception 'summary should count new customers';
  end if;
  if v_summary -> 'date' is null then
    raise exception 'summary should carry the date';
  end if;
end
$$;

-- 9. Points ledger immutable
do $$
declare v_before integer;
begin
  select count(*) into v_before from public.loyalty_ledger;

  update public.loyalty_ledger set points = 999999;
  delete from public.loyalty_ledger;

  if (select count(*) from public.loyalty_ledger) <> v_before then
    raise exception 'points ledger must never lose rows';
  end if;
  if exists (select 1 from public.loyalty_ledger where points = 999999) then
    raise exception 'points ledger must never be edited';
  end if;
end
$$;
