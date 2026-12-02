-- Phase 11: expenses (kharcha) + profit & loss + tax summary.
-- Run order: setup.sql -> 0001 .. 0014 -> this file (fresh database).
-- Har block fail hui to exception raise karta hai (CI isi par fail hota hai).

grant select, insert, update, delete on all tables in schema public to authenticated, anon;
grant execute on all functions in schema public to authenticated, anon;

-- 1. Expense create — happy path
do $$
declare
  r record;
  v_id uuid;
begin
  select * into r from public.expense_create(jsonb_build_object(
    'branch_id', 'a1111111-1111-1111-1111-111111111111',
    'category', 'utilities',
    'amount_minor', 125000,
    'spent_on', current_date,
    'paid_via', 'bank',
    'vendor', 'K-Electric',
    'note', 'bijli ka bill'
  ));

  v_id := r.out_expense_id;
  if v_id is null then raise exception 'expense_create id wapas nahi ki'; end if;
  if r.out_amount_minor <> 125000 then raise exception 'amount mismatch: %', r.out_amount_minor; end if;
  if r.out_status <> 'posted' then raise exception 'status posted hona chahiye'; end if;

  if not exists (
    select 1 from public.expenses
    where id = v_id
      and tenant_id = '11111111-1111-1111-1111-111111111111'
      and branch_id = 'a1111111-1111-1111-1111-111111111111'
      and category = 'utilities'
      and paid_via = 'bank'
      and spent_on = current_date
  ) then
    raise exception 'expense row theek save nahi hui';
  end if;
end
$$;

-- 2. Validation: har ghalat input reject hona chahiye
do $$
declare
  v_ok boolean;
begin
  -- zero / negative amount
  begin
    perform public.expense_create(jsonb_build_object(
      'branch_id', 'a1111111-1111-1111-1111-111111111111', 'category', 'gas', 'amount_minor', 0));
    raise exception 'zero amount accept ho gaya';
  exception when sqlstate '22023' then null;
  end;

  -- unknown category
  begin
    perform public.expense_create(jsonb_build_object(
      'branch_id', 'a1111111-1111-1111-1111-111111111111', 'category', 'bribery', 'amount_minor', 100));
    raise exception 'unknown category accept ho gayi';
  exception when sqlstate '22023' then null;
  end;

  -- future date
  begin
    perform public.expense_create(jsonb_build_object(
      'branch_id', 'a1111111-1111-1111-1111-111111111111', 'category', 'gas',
      'amount_minor', 100, 'spent_on', current_date + 5));
    raise exception 'future date accept ho gayi';
  exception when sqlstate '22023' then null;
  end;

  -- unknown branch
  begin
    perform public.expense_create(jsonb_build_object(
      'branch_id', 'a9999999-9999-9999-9999-999999999999', 'category', 'gas', 'amount_minor', 100));
    raise exception 'unknown branch accept ho gaya';
  exception when sqlstate 'P0002' then null;
  end;

  -- missing branch
  begin
    perform public.expense_create(jsonb_build_object('category', 'gas', 'amount_minor', 100));
    raise exception 'branch ke baghair expense ban gaya';
  exception when sqlstate '22023' then null;
  end;
end
$$;

-- 3. Void: delete nahi, wajah ke saath undo
do $$
declare
  v_id uuid;
  v_status text;
begin
  select out_expense_id into v_id from public.expense_create(jsonb_build_object(
    'branch_id', 'a1111111-1111-1111-1111-111111111111',
    'category', 'other',
    'amount_minor', 5000,
    'note', 'galat entry test'
  ));

  -- wajah ke baghair void reject
  begin
    perform public.expense_void(v_id, '');
    raise exception 'wajah ke baghair void ho gaya';
  exception when sqlstate '22023' then null;
  end;

  v_status := public.expense_void(v_id, 'ghalat amount likh diya tha');
  if v_status <> 'voided' then raise exception 'void status galat: %', v_status; end if;

  if not exists (
    select 1 from public.expenses
    where id = v_id and status = 'voided' and voided_at is not null and void_reason is not null
  ) then
    raise exception 'void fields set nahi huin';
  end if;

  -- dobara void: idempotent
  v_status := public.expense_void(v_id, 'dobara');
  if v_status <> 'already_voided' then raise exception 'dobara void par already_voided chahiye, mila %', v_status; end if;
end
$$;

-- 4. Summary: sirf posted, category-wise, voided shamil nahi
do $$
declare
  v_posted_utilities bigint;
  v_sum_utilities bigint;
  v_count integer;
begin
  select coalesce(sum(amount_minor), 0) into v_posted_utilities
  from public.expenses
  where branch_id = 'a1111111-1111-1111-1111-111111111111'
    and status = 'posted' and category = 'utilities'
    and spent_on between current_date and current_date;

  select out_amount_minor, out_count into v_sum_utilities, v_count
  from public.expense_summary('a1111111-1111-1111-1111-111111111111', current_date, current_date)
  where out_category = 'utilities';

  if v_sum_utilities is null then raise exception 'summary mein utilities nahi mili'; end if;
  if v_sum_utilities <> v_posted_utilities then
    raise exception 'summary total galat: % vs %', v_sum_utilities, v_posted_utilities;
  end if;
  if v_count < 1 then raise exception 'summary count galat'; end if;

  -- voided entry summary mein nahi aani chahiye
  if exists (
    select 1 from public.expense_summary('a1111111-1111-1111-1111-111111111111', current_date, current_date)
    where out_category = 'other' and out_amount_minor >= 5000
      and not exists (
        select 1 from public.expenses e
        where e.branch_id = 'a1111111-1111-1111-1111-111111111111'
          and e.category = 'other' and e.status = 'posted' and e.spent_on >= current_date
      )
  ) then
    raise exception 'voided entry summary mein ghus gayi';
  end if;
end
$$;

-- 5. P&L: sales - refunds - tax = revenue, food cost + expenses minus
do $$
declare
  v_report jsonb;
  v_sales bigint;
  v_refunds bigint;
  v_tax bigint;
  v_food bigint;
  v_expenses bigint;
  v_revenue bigint;
  v_net bigint;
begin
  -- ek order (Rs 1000 subtotal, Rs 100 discount, Rs 90 tax, total Rs 990)
  insert into public.orders (
    tenant_id, branch_id, business_date, order_number, client_order_id, idempotency_key,
    order_type, status, currency, currency_exponent, tax_mode,
    subtotal_minor, discount_minor, tax_minor, total_minor
  ) values (
    '11111111-1111-1111-1111-111111111111', 'a1111111-1111-1111-1111-111111111111',
    current_date, 9901, gen_random_uuid(), 'pnl-test-order-1',
    'dine_in', 'completed', 'PKR', 2, 'exclusive',
    100000, 10000, 9000, 99000
  );

  -- us order ka ek line (tax rate 500 bps)
  insert into public.order_items (
    tenant_id, order_id, line_no, name, unit_price_minor, quantity_milli,
    gross_minor, discount_minor, tax_rate_bps, tax_minor, total_minor
  )
  select '11111111-1111-1111-1111-111111111111', o.id, 1, 'PNL Test Item',
         100000, 1000, 100000, 10000, 500, 9000, 99000
  from public.orders o where o.idempotency_key = 'pnl-test-order-1';

  -- ek refund (Rs 200)
  insert into public.refunds (
    tenant_id, branch_id, order_id, client_refund_id, amount_minor, method_code, reason, status
  )
  select '11111111-1111-1111-1111-111111111111', 'a1111111-1111-1111-1111-111111111111', o.id,
         gen_random_uuid(), 20000, 'cash', 'customer complaint', 'completed'
  from public.orders o where o.idempotency_key = 'pnl-test-order-1';

  -- food cost: consumption Rs 300 (= -30000 value)
  insert into public.stock_movements (
    tenant_id, branch_id, ingredient_id, kind, quantity_delta_milli, unit_cost_minor, value_minor
  ) values (
    '11111111-1111-1111-1111-111111111111', 'a1111111-1111-1111-1111-111111111111',
    'd1000000-0000-0000-0000-000000000003', 'consumption', -1000, 30000, -30000
  );

  -- kharcha Rs 150 (aaj)
  perform public.expense_create(jsonb_build_object(
    'branch_id', 'a1111111-1111-1111-1111-111111111111',
    'category', 'packaging', 'amount_minor', 15000, 'spent_on', current_date
  ));

  v_report := public.profit_and_loss(
    'a1111111-1111-1111-1111-111111111111', current_date, current_date
  );

  v_sales := (v_report ->> 'sales_minor')::bigint;
  v_refunds := (v_report ->> 'refunds_minor')::bigint;
  v_tax := (v_report ->> 'tax_minor')::bigint;
  v_food := (v_report ->> 'food_cost_minor')::bigint;
  v_expenses := (v_report ->> 'expenses_minor')::bigint;
  v_revenue := (v_report ->> 'revenue_minor')::bigint;
  v_net := (v_report ->> 'net_profit_minor')::bigint;

  if v_sales <> 99000 then raise exception 'sales galat: %', v_sales; end if;
  if v_refunds <> 20000 then raise exception 'refunds galat: %', v_refunds; end if;
  if v_tax <> 9000 then raise exception 'tax galat: %', v_tax; end if;
  if v_food < 30000 then raise exception 'food cost galat: %', v_food; end if;

  -- revenue = sales - refunds - tax
  if v_revenue <> v_sales - v_refunds - v_tax then
    raise exception 'revenue formula galat: % (expected %)', v_revenue, v_sales - v_refunds - v_tax;
  end if;

  -- net = revenue - food cost - expenses
  if v_net <> v_revenue - v_food - v_expenses then
    raise exception 'net profit formula galat: % (expected %)', v_net, v_revenue - v_food - v_expenses;
  end if;

  if (v_report ->> 'expenses_count')::integer < 1 then raise exception 'expenses count galat'; end if;
  if jsonb_array_length(v_report -> 'expenses_by_category') < 1 then
    raise exception 'expenses_by_category khali hai';
  end if;
  if not (v_report -> 'daily') @> jsonb_build_array() then
    raise exception 'daily array galat';
  end if;
end
$$;

-- 6. Tax summary: order line ke rate par
do $$
declare
  v_row record;
begin
  select * into v_row from public.tax_summary(
    'a1111111-1111-1111-1111-111111111111', current_date, current_date
  ) where out_rate_bps = 500;

  if not found then raise exception 'tax summary mein 500 bps wali row nahi mili'; end if;
  if v_row.out_tax_minor <> 9000 then raise exception 'tax summary tax galat: %', v_row.out_tax_minor; end if;
  if v_row.out_taxable_minor <> 90000 then
    raise exception 'taxable galat (gross - discount = 90000 chahiye): %', v_row.out_taxable_minor;
  end if;
end
$$;

-- 7. Voided order P&L se bahar
do $$
declare
  v_before bigint;
  v_after bigint;
begin
  v_before := (public.profit_and_loss('a1111111-1111-1111-1111-111111111111', current_date, current_date) ->> 'sales_minor')::bigint;

  update public.orders set status = 'voided' where idempotency_key = 'pnl-test-order-1';

  v_after := (public.profit_and_loss('a1111111-1111-1111-1111-111111111111', current_date, current_date) ->> 'sales_minor')::bigint;

  if v_after <> v_before - 99000 then
    raise exception 'voided order P&L se nahi nikla: % -> %', v_before, v_after;
  end if;

  -- wapas completed (aage ke blocks ke liye)
  update public.orders set status = 'completed' where idempotency_key = 'pnl-test-order-1';
end
$$;

-- 8. Tenant isolation (RLS)
insert into public.profiles (auth_user_id, tenant_id, role, full_name)
values ('c0000000-0000-0000-0000-000000000009', '11111111-1111-1111-1111-111111111111', 'owner', 'Expense Owner')
on conflict do nothing;

set role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"c0000000-0000-0000-0000-000000000009","role":"authenticated"}', false);

do $$
declare
  n integer;
  v_id uuid;
begin
  select count(*) into n from public.expenses;
  if n = 0 then raise exception 'apni tenant ke expenses nazar nahi aaye'; end if;

  if exists (select 1 from public.expenses where tenant_id <> '11111111-1111-1111-1111-111111111111') then
    raise exception 'doosri tenant ka expense nazar aa raha hai';
  end if;

  -- doosri tenant ke liye insert reject
  begin
    insert into public.expenses (tenant_id, branch_id, category, amount_minor, spent_on)
    values ('22222222-2222-2222-2222-222222222222', 'a2222222-2222-2222-2222-222222222222', 'gas', 100, current_date);
    raise exception 'doosri tenant ke liye insert ho gaya';
  exception when insufficient_privilege or check_violation then null;
  end;

  -- delete policy nahi hai → row delete nahi hoti
  select id into v_id from public.expenses limit 1;
  delete from public.expenses where id = v_id;
  if not exists (select 1 from public.expenses where id = v_id) then
    raise exception 'expense delete ho gayi (delete policy nahi honi chahiye)';
  end if;
end
$$;

reset role;

-- 9. Full export mein expenses shamil
do $$
declare
  v_export jsonb;
begin
  v_export := public.export_tenant_data('11111111-1111-1111-1111-111111111111');
  if jsonb_typeof(v_export -> 'expenses') <> 'array' then
    raise exception 'export mein expenses array nahi hai';
  end if;
  if jsonb_array_length(v_export -> 'expenses') < 1 then
    raise exception 'export mein expenses khali hai';
  end if;
  if (v_export -> 'expenses' -> 0) ? 'tenant_id' then
    raise exception 'export mein tenant_id redundant hai';
  end if;
end
$$;

select 'expenses suite verified' as result;
