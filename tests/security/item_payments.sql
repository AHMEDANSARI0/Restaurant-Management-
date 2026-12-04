-- Phase 29 — item-wise split (order_payment_items + record_payment_items).
-- Run order: setup.sql -> 0001 .. 0020 -> this file.

grant select, insert on public.order_payment_items to authenticated, anon;
grant select on public.order_item_paid to authenticated, anon;
grant execute on function public.record_payment_items(jsonb) to authenticated, anon;

create or replace function pg_temp.new_order_items(p_key text, p_total bigint, p_qty_1 integer, p_qty_2 integer)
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
          'name', 'Chicken Biryani',
          'unit_price_minor', p_total / 2,
          'quantity_milli', p_qty_1,
          'gross_minor', p_total / 2,
          'tax_inclusive', true,
          'tax_minor', 0,
          'total_minor', p_total / 2
        ),
        jsonb_build_object(
          'menu_item_id', 'cc000000-0000-0000-0000-000000000002',
          'name', 'Chai',
          'unit_price_minor', p_total / 2,
          'quantity_milli', p_qty_2,
          'gross_minor', p_total / 2,
          'tax_inclusive', true,
          'tax_minor', 0,
          'total_minor', p_total / 2
        )
      )
    )
  );
  return v_id;
end;
$$;

-- 1. Ek guest sirf apni line ka paisa deta hai
do $$
declare
  o uuid; p record; r record; v_line uuid; v_paid bigint;
begin
  o := pg_temp.new_order_items('items-key-1', 10000, 1000, 2000);

  select id into v_line from public.order_items
  where order_id = o order by line_no limit 1;

  select * into p from public.record_payment(jsonb_build_object(
    'tenant_id', '11111111-1111-1111-1111-111111111111',
    'order_id', o,
    'client_payment_id', gen_random_uuid(),
    'method_code', 'cash',
    'amount_minor', 5000
  ));

  select * into r from public.record_payment_items(jsonb_build_object(
    'tenant_id', '11111111-1111-1111-1111-111111111111',
    'payment_id', p.payment_id,
    'items', jsonb_build_array(jsonb_build_object(
      'order_item_id', v_line,
      'quantity_milli', 1000,
      'amount_minor', 5000
    ))
  ));

  select paid_minor into v_paid from public.order_item_paid where order_item_id = v_line;
  if v_paid <> 5000 then raise exception 'line paid should be 5000, got %', v_paid; end if;
end
$$;

-- 2. Jorh payment ke barabar na ho to mana
do $$
declare
  o uuid; p record; v_line uuid;
begin
  o := pg_temp.new_order_items('items-key-2', 10000, 1000, 2000);
  select id into v_line from public.order_items where order_id = o order by line_no limit 1;

  select * into p from public.record_payment(jsonb_build_object(
    'tenant_id', '11111111-1111-1111-1111-111111111111',
    'order_id', o,
    'client_payment_id', gen_random_uuid(),
    'method_code', 'cash',
    'amount_minor', 3000
  ));

  begin
    perform public.record_payment_items(jsonb_build_object(
      'tenant_id', '11111111-1111-1111-1111-111111111111',
      'payment_id', p.payment_id,
      'items', jsonb_build_array(jsonb_build_object(
        'order_item_id', v_line,
        'quantity_milli', 1000,
        'amount_minor', 1000
      ))
    ));
    raise exception 'items ka jorh kam hone par bhi payment likh li';
  exception
    when others then
      if position('ke barabar nahi' in sqlerrm) = 0 then raise; end if;
  end;
end
$$;

-- 3. Baqi se zyada quantity mana
do $$
declare
  o uuid; p record; v_line uuid;
begin
  o := pg_temp.new_order_items('items-key-3', 10000, 1000, 2000);
  select id into v_line from public.order_items where order_id = o order by line_no limit 1;

  select * into p from public.record_payment(jsonb_build_object(
    'tenant_id', '11111111-1111-1111-1111-111111111111',
    'order_id', o,
    'client_payment_id', gen_random_uuid(),
    'method_code', 'cash',
    'amount_minor', 2000
  ));

  begin
    perform public.record_payment_items(jsonb_build_object(
      'tenant_id', '11111111-1111-1111-1111-111111111111',
      'payment_id', p.payment_id,
      'items', jsonb_build_array(jsonb_build_object(
        'order_item_id', v_line,
        'quantity_milli', 5000,
        'amount_minor', 2000
      ))
    ));
    raise exception 'quantity baqi se zyada hone par bhi likh li';
  exception
    when others then
      if position('quantity baqi nahi' in sqlerrm) = 0 then raise; end if;
  end;
end
$$;
