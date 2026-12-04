-- Phase 30 — course timing (fire_course).
-- Run order: setup.sql -> 0001 .. 0021 -> this file.

grant execute on function public.fire_course(jsonb) to authenticated, anon;
grant select on public.order_course_status to authenticated, anon;

do $$
declare
  v_order uuid; v_line uuid; v_fired integer;
begin
  select order_id into v_order from public.create_order(
    jsonb_build_object(
      'tenant_id', '11111111-1111-1111-1111-111111111111',
      'branch_id', 'a1111111-1111-1111-1111-111111111111',
      'business_date', current_date,
      'client_order_id', gen_random_uuid(),
      'idempotency_key', 'courses-key-1',
      'order_type', 'dine_in',
      'currency', 'PKR',
      'currency_exponent', 2,
      'tax_mode', 'inclusive',
      'subtotal_minor', 10000,
      'tax_minor', 0,
      'total_minor', 10000,
      'lines', jsonb_build_array(
        jsonb_build_object(
          'menu_item_id', 'cc000000-0000-0000-0000-000000000001',
          'name', 'Chicken Biryani',
          'unit_price_minor', 5000,
          'quantity_milli', 1000,
          'gross_minor', 5000,
          'tax_inclusive', true,
          'tax_minor', 0,
          'total_minor', 5000
        ),
        jsonb_build_object(
          'menu_item_id', 'cc000000-0000-0000-0000-000000000002',
          'name', 'Kheer',
          'unit_price_minor', 5000,
          'quantity_milli', 1000,
          'gross_minor', 5000,
          'tax_inclusive', true,
          'tax_minor', 0,
          'total_minor', 5000
        )
      )
    )
  );

  -- dessert (line 2) course 2
  update public.order_items set course_no = 2
  where order_id = v_order and line_no = 2;

  select id into v_line from public.order_items where order_id = v_order and line_no = 2;

  -- fire se pehle hold
  if not exists (
    select 1 from public.order_items where id = v_line and fired_at is null
  ) then
    raise exception 'course 2 fire se pehle hold hona chahiye';
  end if;

  v_fired := public.fire_course(jsonb_build_object(
    'tenant_id', '11111111-1111-1111-1111-111111111111',
    'order_id', v_order,
    'course_no', 2
  ));
  if v_fired <> 1 then raise exception 'ek line fire honi chahiye, hui %', v_fired; end if;

  if not exists (select 1 from public.order_items where id = v_line and fired_at is not null) then
    raise exception 'fire ke baad fired_at set hona chahiye';
  end if;

  -- dobara fire karne par kuch nahi
  v_fired := public.fire_course(jsonb_build_object(
    'tenant_id', '11111111-1111-1111-1111-111111111111',
    'order_id', v_order,
    'course_no', 2
  ));
  if v_fired <> 0 then raise exception 'dobara fire par 0 hona chahiye, mila %', v_fired; end if;

  -- course status view
  if not exists (
    select 1 from public.order_course_status
    where order_id = v_order and course_no = 2 and fired_lines = 1
  ) then
    raise exception 'order_course_status theek nahi';
  end if;
end
$$;
