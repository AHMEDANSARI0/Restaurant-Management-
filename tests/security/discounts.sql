-- Discount codes (coupons) and manual discounts.
-- Run order: setup.sql -> 0001 .. 0009 -> this file.

grant select, insert, update, delete on all tables in schema public to authenticated, anon;
grant execute on all functions in schema public to authenticated, anon;

create or replace function pg_temp.order_payload(
  p_key text,
  p_subtotal bigint,
  p_discount bigint,
  p_code text default null,
  p_kind text default null,
  p_reason text default null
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
    'currency', 'PKR',
    'currency_exponent', 2,
    'tax_mode', 'inclusive',
    'subtotal_minor', p_subtotal,
    'discount_minor', p_discount,
    'tax_minor', 0,
    'total_minor', p_subtotal - p_discount,
    'discount_code', p_code,
    'discount_kind', p_kind,
    'discount_reason', p_reason,
    'lines', jsonb_build_array(
      jsonb_build_object(
        'menu_item_id', 'cc000000-0000-0000-0000-000000000001',
        'name', 'Chicken Biryani',
        'unit_price_minor', p_subtotal,
        'quantity_milli', 1000,
        'gross_minor', p_subtotal,
        'discount_minor', p_discount,
        'tax_rate_id', 'c1000000-0000-0000-0000-000000000001',
        'tax_name', 'GST 16%',
        'tax_rate_bps', 1600,
        'tax_inclusive', true,
        'tax_minor', 0,
        'total_minor', p_subtotal - p_discount
      )
    )
  );
$$;

grant execute on function pg_temp.order_payload(text, bigint, bigint, text, text, text) to authenticated, anon;

-- 1. Percent coupon previews the right amount
do $$
declare
  j jsonb;
begin
  j := public.preview_discount('11111111-1111-1111-1111-111111111111', 'eid10', 100000);

  if not (j ->> 'ok')::boolean then raise exception 'EID10 should be valid, got %', j; end if;
  if (j ->> 'discount_minor')::bigint <> 10000 then
    raise exception 'EID10 on Rs 1000 should give Rs 100, got %', j ->> 'discount_minor';
  end if;
  if j ->> 'code' <> 'EID10' then raise exception 'code should be normalised to upper'; end if;
end $$;

-- 2. Amount coupon respects the minimum order
do $$
declare
  j jsonb;
begin
  j := public.preview_discount('11111111-1111-1111-1111-111111111111', 'FLAT100', 40000);
  if (j ->> 'ok')::boolean then raise exception 'FLAT100 should reject below minimum'; end if;
  if j ->> 'error' <> 'minimum_order' then raise exception 'expected minimum_order, got %', j ->> 'error'; end if;

  j := public.preview_discount('11111111-1111-1111-1111-111111111111', 'FLAT100', 50000);
  if not (j ->> 'ok')::boolean then raise exception 'FLAT100 should work at Rs 500'; end if;
  if (j ->> 'discount_minor')::bigint <> 10000 then
    raise exception 'FLAT100 should give Rs 100, got %', j ->> 'discount_minor';
  end if;
end $$;

-- 3. Unknown, inactive and expired codes are rejected
do $$
declare
  j jsonb;
begin
  j := public.preview_discount('11111111-1111-1111-1111-111111111111', 'NOPE', 10000);
  if j ->> 'error' <> 'unknown_code' then raise exception 'expected unknown_code'; end if;

  update public.discounts set is_active = false where code = 'EID10';
  j := public.preview_discount('11111111-1111-1111-1111-111111111111', 'EID10', 10000);
  if j ->> 'error' <> 'inactive' then raise exception 'expected inactive, got %', j ->> 'error'; end if;
  update public.discounts set is_active = true where code = 'EID10';

  update public.discounts set ends_at = now() - interval '1 hour' where code = 'EID10';
  j := public.preview_discount('11111111-1111-1111-1111-111111111111', 'EID10', 10000);
  if j ->> 'error' <> 'expired' then raise exception 'expected expired, got %', j ->> 'error'; end if;
  update public.discounts set ends_at = null where code = 'EID10';
end $$;

-- 4. Percent discount is capped by max_discount_minor
do $$
declare
  j jsonb;
begin
  insert into public.discounts (tenant_id, code, name, kind, value_bps, max_discount_minor)
  values ('11111111-1111-1111-1111-111111111111', 'HALF', '50% capped', 'percent', 5000, 20000)
  on conflict (tenant_id, code) do nothing;

  j := public.preview_discount('11111111-1111-1111-1111-111111111111', 'HALF', 100000);
  if (j ->> 'discount_minor')::bigint <> 20000 then
    raise exception 'cap should limit to Rs 200, got %', j ->> 'discount_minor';
  end if;
end $$;

-- 5. Order with a coupon stores the code and redeems once
do $$
declare
  r record;
  v_uses int;
  v_amount bigint;
begin
  select * into r from public.create_order_with_discount(
    pg_temp.order_payload('disc-key-5', 100000, 10000, 'EID10')
  );

  if r.discount_minor <> 10000 then raise exception 'order discount should be 10000'; end if;
  if r.discount_kind <> 'coupon' then raise exception 'kind should be coupon'; end if;

  select uses_count into v_uses from public.discounts where code = 'EID10';
  if v_uses < 1 then raise exception 'uses_count should increment, got %', v_uses; end if;

  select cr.amount_minor into v_amount from public.coupon_redemptions cr where cr.order_id = r.created_order_id;
  if v_amount <> 10000 then raise exception 'redemption amount should be 10000, got %', v_amount; end if;

  if (select o.discount_code from public.orders o where o.id = r.created_order_id) <> 'EID10' then
    raise exception 'order row must keep the coupon code';
  end if;
  if (select o.discount_kind from public.orders o where o.id = r.created_order_id) <> 'coupon' then
    raise exception 'order row must keep the discount kind';
  end if;
end $$;

-- 6. Client cannot lie about the discount amount
do $$
begin
  begin
    perform public.create_order_with_discount(
      pg_temp.order_payload('disc-key-6', 100000, 50000, 'EID10')
    );
    raise exception 'tampered discount should have failed';
  exception when others then
    if sqlerrm not like '%discount amount mismatch%' then raise; end if;
  end;
end $$;

-- 7. Rejected coupon cannot create an order
do $$
declare
  v_before int;
begin
  select count(*) into v_before from public.orders;

  begin
    perform public.create_order_with_discount(
      pg_temp.order_payload('disc-key-7', 100000, 10000, 'GHOST')
    );
    raise exception 'unknown coupon should have failed';
  exception when others then
    if sqlerrm not like '%discount rejected%' then raise; end if;
  end;

  if (select count(*) from public.orders) <> v_before then
    raise exception 'no order should be created when the coupon fails';
  end if;
end $$;

-- 8. Manual discount needs a reason and stays inside the subtotal
do $$
declare
  r record;
begin
  select * into r from public.create_order_with_discount(
    pg_temp.order_payload('disc-key-8', 60000, 5000, null, 'manual', 'Regular customer')
  );
  if r.discount_kind <> 'manual' then raise exception 'kind should be manual'; end if;
  if (select o.discount_reason from public.orders o where o.id = r.created_order_id) <> 'Regular customer' then
    raise exception 'manual discount reason must be stored';
  end if;

  begin
    perform public.create_order_with_discount(
      pg_temp.order_payload('disc-key-8b', 60000, 5000, null, 'manual', '')
    );
    raise exception 'manual discount without reason should fail';
  exception when others then
    if sqlerrm not like '%needs a reason%' then raise; end if;
  end;

  begin
    perform public.create_order_with_discount(
      pg_temp.order_payload('disc-key-8c', 60000, 60001, null, 'manual', 'too much')
    );
    raise exception 'discount above subtotal should fail';
  exception when others then
    if sqlerrm not like '%exceeds the order subtotal%' then raise; end if;
  end;
end $$;

-- 9. A discount without code and without reason is rejected
do $$
begin
  begin
    perform public.create_order_with_discount(
      pg_temp.order_payload('disc-key-9', 40000, 4000)
    );
    raise exception 'silent discount should have failed';
  exception when others then
    if sqlerrm not like '%needs a coupon code or a reason%' then raise; end if;
  end;
end $$;

-- 10. No discount still works and leaves the columns empty
do $$
declare
  r record;
begin
  select * into r from public.create_order_with_discount(
    pg_temp.order_payload('disc-key-10', 30000, 0)
  );

  if r.discount_minor <> 0 then raise exception 'discount should be zero'; end if;
  if r.discount_kind is not null then raise exception 'kind should be null, got %', r.discount_kind; end if;
  if (select o.discount_code from public.orders o where o.id = r.created_order_id) is not null then
    raise exception 'code should be null';
  end if;
end $$;

-- 11. Max uses is enforced
do $$
declare
  j jsonb;
begin
  insert into public.discounts (tenant_id, code, name, kind, value_minor, max_uses, uses_count)
  values ('11111111-1111-1111-1111-111111111111', 'ONCE', 'Single use', 'amount', 500, 1, 1)
  on conflict (tenant_id, code) do update set uses_count = 1, max_uses = 1;

  j := public.preview_discount('11111111-1111-1111-1111-111111111111', 'ONCE', 10000);
  if j ->> 'error' <> 'used_up' then raise exception 'expected used_up, got %', j ->> 'error'; end if;

  begin
    perform public.create_order_with_discount(
      pg_temp.order_payload('disc-key-11', 10000, 500, 'ONCE')
    );
    raise exception 'used up coupon should never create an order';
  exception when others then
    if sqlerrm not like '%discount rejected%' then raise; end if;
  end;
end $$;

-- 12. Idempotent replay does not double count usage
do $$
declare
  key text := 'disc-key-12';
  payload jsonb := pg_temp.order_payload(key, 100000, 10000, 'EID10');
  first_r record;
  second_r record;
  v_uses int;
begin
  select * into first_r from public.create_order_with_discount(payload);
  select uses_count into v_uses from public.discounts where code = 'EID10';

  select * into second_r from public.create_order_with_discount(payload);

  if not second_r.idempotent then raise exception 'replay must be idempotent'; end if;
  if second_r.created_order_id <> first_r.created_order_id then raise exception 'replay must return same order'; end if;

  if (select uses_count from public.discounts where code = 'EID10') <> v_uses then
    raise exception 'usage must not increase on replay';
  end if;

  if (select count(*) from public.coupon_redemptions cr where cr.order_id = first_r.created_order_id) <> 1 then
    raise exception 'exactly one redemption per order';
  end if;
end $$;

-- 13. Usage report aggregates redemptions
do $$
declare
  j jsonb;
  row jsonb;
begin
  j := public.discount_usage('11111111-1111-1111-1111-111111111111', 20);

  select value into row from jsonb_array_elements(j) value
  where value ->> 'code' = 'EID10';

  if row is null then raise exception 'EID10 must appear in the usage report'; end if;
  if (row ->> 'redemptions')::int < 1 then raise exception 'redemptions should be counted'; end if;
  if (row ->> 'amount_minor')::bigint < 10000 then raise exception 'discount amount should be reported'; end if;
end $$;

-- 14. Tenant isolation for coupons
do $$
declare
  j jsonb;
begin
  insert into public.discounts (tenant_id, code, name, kind, value_bps)
  values ('22222222-2222-2222-2222-222222222222', 'BONLY', 'Tenant B only', 'percent', 500)
  on conflict (tenant_id, code) do nothing;

  j := public.preview_discount('11111111-1111-1111-1111-111111111111', 'BONLY', 10000);
  if j ->> 'error' <> 'unknown_code' then
    raise exception 'tenant A must not see tenant B coupons';
  end if;

  j := public.preview_discount('22222222-2222-2222-2222-222222222222', 'BONLY', 10000);
  if not (j ->> 'ok')::boolean then raise exception 'tenant B should see its own coupon'; end if;
end $$;

-- 15. Redemptions cannot be deleted
do $$
declare
  v_id uuid;
begin
  select id into v_id from public.coupon_redemptions limit 1;
  if v_id is null then raise exception 'expected at least one redemption'; end if;

  delete from public.coupon_redemptions where id = v_id;

  if not exists (select 1 from public.coupon_redemptions where id = v_id) then
    raise exception 'redemptions must not be deletable';
  end if;
end $$;
