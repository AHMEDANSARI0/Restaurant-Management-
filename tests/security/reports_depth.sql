-- reports_depth.sql
-- Phase 55 — reports ka pehra: 11 kinds, X/Z, reconcile (totals = raw data), tip pool,
-- ledger P&L, band din ki correction.
--
-- Sabit karta hai:
--   1. sales_summary ke numbers raw tables ke sums ke barabar hain (paisa-paisa).
--   2. payments / items / tax / expenses kinds reconcile se milte hain.
--   3. training order kisi report mein nahi aata.
--   4. X/Z report: drawer expected = opening float + cash - cash refunds; Z closed flag.
--   5. tip_pool_rows staff wise tip deta hai.
--   6. ledger_pl journal se revenue/expense/net nikalta hai.
--   7. ledger_day_locked + post_correction: band din ki entry aaj ki date par jati hai.

grant select, insert, update, delete on all tables in schema public to authenticated, anon;
grant execute on all functions in schema public to authenticated, anon;

create or replace function pg_temp.mk_order(
  p_key text,
  p_subtotal bigint,
  p_discount bigint,
  p_service bigint,
  p_tax bigint,
  p_tip bigint,
  p_training boolean default false,
  p_created_by uuid default 'b1111111-1111-1111-1111-111111111111'
) returns uuid
language plpgsql
as $$
declare
  v_id uuid;
  v_total bigint := p_subtotal - p_discount + p_service + p_tax + p_tip;
begin
  select order_id into v_id from public.create_order(jsonb_build_object(
    'tenant_id', '11111111-1111-1111-1111-111111111111',
    'branch_id', 'a1111111-1111-1111-1111-111111111111',
    'business_date', current_date,
    'client_order_id', gen_random_uuid(),
    'idempotency_key', p_key,
    'order_type', 'takeaway',
    'currency', 'PKR',
    'currency_exponent', 2,
    'tax_mode', 'exclusive',
    'subtotal_minor', p_subtotal,
    'discount_minor', p_discount,
    'service_charge_minor', p_service,
    'tax_minor', p_tax,
    'tip_minor', p_tip,
    'total_minor', v_total,
    'created_by', p_created_by,
    'is_training', p_training,
    'lines', jsonb_build_array(jsonb_build_object(
      'name', 'Chicken Biryani',
      'unit_price_minor', p_subtotal,
      'quantity_milli', 1000,
      'gross_minor', p_subtotal,
      'discount_minor', p_discount,
      'tax_name', 'GST 16%',
      'tax_rate_bps', 1600,
      'tax_inclusive', false,
      'tax_minor', p_tax,
      'total_minor', p_subtotal - p_discount + p_tax
    ))
  ));
  return v_id;
end;
$$;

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

-- ---------- data ----------
-- order A: 100000 - 10000 + 5000 + 16000 + 2000 = 113000 (cash)
-- order B: 50000 + 8000 = 58000 (card)
-- order C: training (30000) — report se bahar
-- order D: voided (20000) — sales report se bahar, voids report mein andar
do $$
declare
  v_a uuid;
  v_b uuid;
  v_c uuid;
  v_d uuid;
begin
  v_a := pg_temp.mk_order('rep-a-0001', 100000, 10000, 5000, 16000, 2000);
  v_b := pg_temp.mk_order('rep-b-0002', 50000, 0, 0, 8000, 0);
  v_c := pg_temp.mk_order('rep-c-0003', 30000, 0, 0, 0, 0, true);
  v_d := pg_temp.mk_order('rep-d-0004', 20000, 0, 0, 0, 0);

  -- training order: POS bhi order banne ke baad flag lagata hai
  update public.orders set is_training = true where id = v_c;

  perform pg_temp.pay(v_a, 113000, 'cash');
  perform pg_temp.pay(v_b, 58000, 'card');

  perform public.transition_order_status(
    v_d, 'voided', 'b1111111-1111-1111-1111-111111111111', 'guest chala gaya'
  );

  perform public.record_refund(jsonb_build_object(
    'tenant_id', '11111111-1111-1111-1111-111111111111',
    'order_id', v_a,
    'client_refund_id', gen_random_uuid(),
    'amount_minor', 20000,
    'method_code', 'cash',
    'reason', 'do plates kam kiye'
  ));

  insert into public.expenses (tenant_id, branch_id, category, amount_minor, spent_on, paid_via)
  values ('11111111-1111-1111-1111-111111111111', 'a1111111-1111-1111-1111-111111111111',
          'rent', 30000, current_date, 'cash');
end $$;

-- ---------- 1. pagal kind ----------
do $$
begin
  begin
    perform public.report_rows('11111111-1111-1111-1111-111111111111',
      'a1111111-1111-1111-1111-111111111111', current_date, current_date, 'bakwas');
    raise exception 'anjaan kind guzar gaya';
  exception when sqlstate '22023' then null;
  end;

  begin
    perform public.report_rows('11111111-1111-1111-1111-111111111111',
      'a1111111-1111-1111-1111-111111111111', current_date, current_date - 5, 'sales_daily');
    raise exception 'ulti date range guzar gayi';
  exception when sqlstate '22023' then null;
  end;
end $$;

-- ---------- 2. totals = raw data (paisa) ----------
do $$
declare
  v_sum jsonb;
  v_rec jsonb;
begin
  v_sum := public.report_rows('11111111-1111-1111-1111-111111111111',
    'a1111111-1111-1111-1111-111111111111', current_date, current_date, 'sales_summary') -> 0;

  v_rec := public.report_reconcile('11111111-1111-1111-1111-111111111111',
    'a1111111-1111-1111-1111-111111111111', current_date, current_date);

  if (v_sum ->> 'orders')::bigint <> (v_rec ->> 'orders_count')::bigint then
    raise exception 'orders count mel nahi khata: % vs %', v_sum ->> 'orders', v_rec ->> 'orders_count';
  end if;
  if (v_sum ->> 'net_minor')::bigint <> (v_rec ->> 'orders_net_minor')::bigint then
    raise exception 'net mel nahi khata: % vs %', v_sum ->> 'net_minor', v_rec ->> 'orders_net_minor';
  end if;
  if (v_sum ->> 'gross_minor')::bigint <> (v_rec ->> 'orders_gross_minor')::bigint then
    raise exception 'gross mel nahi khata';
  end if;
  if (v_sum ->> 'tax_minor')::bigint <> (v_rec ->> 'orders_tax_minor')::bigint then
    raise exception 'tax mel nahi khata';
  end if;
  if (v_sum ->> 'tip_minor')::bigint <> (v_rec ->> 'orders_tip_minor')::bigint then
    raise exception 'tip mel nahi khata';
  end if;
  if (v_sum ->> 'discount_minor')::bigint <> (v_rec ->> 'orders_discount_minor')::bigint then
    raise exception 'discount mel nahi khata';
  end if;
  if (v_sum ->> 'service_charge_minor')::bigint <> (v_rec ->> 'orders_service_minor')::bigint then
    raise exception 'service charge mel nahi khata';
  end if;
  if (v_sum ->> 'refund_minor')::bigint <> (v_rec ->> 'refunds_minor')::bigint then
    raise exception 'refund mel nahi khata';
  end if;

  -- asli qadrein (data khud check hota hai, sirf aapas mein nahi)
  if (v_sum ->> 'orders')::bigint <> 2 then
    raise exception 'do sale orders chahiye the, mile %', v_sum ->> 'orders';
  end if;
  if (v_sum ->> 'net_minor')::bigint <> 171000 then
    raise exception 'net 171000 chahiye, mila %', v_sum ->> 'net_minor';
  end if;
  if (v_sum ->> 'refund_minor')::bigint <> 20000 then
    raise exception 'refund 20000 chahiye, mila %', v_sum ->> 'refund_minor';
  end if;
  if (v_sum ->> 'avg_ticket_minor')::bigint <> 85500 then
    raise exception 'avg ticket 85500 chahiye, mila %', v_sum ->> 'avg_ticket_minor';
  end if;
end $$;

-- ---------- 3. payments / items / tax / expenses ----------
do $$
declare
  v_rec jsonb;
  v_pay jsonb;
  v_items jsonb;
  v_tax jsonb;
  v_exp jsonb;
begin
  v_rec := public.report_reconcile('11111111-1111-1111-1111-111111111111',
    'a1111111-1111-1111-1111-111111111111', current_date, current_date);

  v_pay := public.report_rows('11111111-1111-1111-1111-111111111111',
    'a1111111-1111-1111-1111-111111111111', current_date, current_date, 'payments');
  if (select coalesce(sum((r ->> 'amount_minor')::bigint), 0) from jsonb_array_elements(v_pay) r)
     <> (v_rec ->> 'payments_minor')::bigint then
    raise exception 'payments reconcile se mel nahi khata';
  end if;

  v_items := public.report_rows('11111111-1111-1111-1111-111111111111',
    'a1111111-1111-1111-1111-111111111111', current_date, current_date, 'items');
  if (select coalesce(sum((r ->> 'gross_minor')::bigint), 0) from jsonb_array_elements(v_items) r)
     <> (v_rec ->> 'items_gross_minor')::bigint then
    raise exception 'items gross reconcile se mel nahi khata';
  end if;

  v_tax := public.report_rows('11111111-1111-1111-1111-111111111111',
    'a1111111-1111-1111-1111-111111111111', current_date, current_date, 'tax');
  if (select coalesce(sum((r ->> 'tax_minor')::bigint), 0) from jsonb_array_elements(v_tax) r)
     <> (v_rec ->> 'items_tax_minor')::bigint then
    raise exception 'tax report reconcile se mel nahi khata';
  end if;
  if (select coalesce(sum((r ->> 'tax_minor')::bigint), 0) from jsonb_array_elements(v_tax) r) <> 24000 then
    raise exception 'tax 24000 chahiye (16000 + 8000)';
  end if;

  v_exp := public.report_rows('11111111-1111-1111-1111-111111111111',
    'a1111111-1111-1111-1111-111111111111', current_date, current_date, 'expenses');
  if (select coalesce(sum((r ->> 'amount_minor')::bigint), 0) from jsonb_array_elements(v_exp) r)
     <> (v_rec ->> 'expenses_minor')::bigint then
    raise exception 'expenses reconcile se mel nahi khata';
  end if;
end $$;

-- ---------- 4. training order kisi report mein nahi ----------
do $$
declare
  v_items jsonb;
  v_tips jsonb;
begin
  v_items := public.report_rows('11111111-1111-1111-1111-111111111111',
    'a1111111-1111-1111-1111-111111111111', current_date, current_date, 'items');
  if (select coalesce(sum((r ->> 'quantity_milli')::bigint), 0) from jsonb_array_elements(v_items) r) <> 2000 then
    raise exception 'training order report mein aa gaya (qty 2000 honi chahiye)';
  end if;

  v_tips := public.report_rows('11111111-1111-1111-1111-111111111111',
    'a1111111-1111-1111-1111-111111111111', current_date, current_date, 'tips');
  if jsonb_array_length(v_tips) <> 1 then
    raise exception 'tips rows % hain, 1 chahiye', jsonb_array_length(v_tips);
  end if;
  if (v_tips -> 0 ->> 'tip_minor')::bigint <> 2000 then
    raise exception 'tip 2000 chahiye, mili %', v_tips -> 0 ->> 'tip_minor';
  end if;
  if (v_tips -> 0 ->> 'staff_name') <> 'Demo Cashier' then
    raise exception 'staff name ghalat: %', v_tips -> 0 ->> 'staff_name';
  end if;
end $$;

-- ---------- 5. X / Z ----------
do $$
declare
  v_x jsonb;
begin
  v_x := public.report_xz('11111111-1111-1111-1111-111111111111',
    'a1111111-1111-1111-1111-111111111111', current_date, 'x');

  if (v_x ->> 'cash_sales_minor')::bigint <> 113000 then
    raise exception 'cash sales 113000 chahiye, mila %', v_x ->> 'cash_sales_minor';
  end if;
  if (v_x ->> 'cash_refunds_minor')::bigint <> 20000 then
    raise exception 'cash refund 20000 chahiye, mila %', v_x ->> 'cash_refunds_minor';
  end if;
  if (v_x ->> 'drawer_expected_minor')::bigint <> 93000 then
    raise exception 'drawer 93000 chahiye, mila %', v_x ->> 'drawer_expected_minor';
  end if;
  if (v_x ->> 'voids_count')::int <> 1 then
    raise exception 'voids 1 chahiye, mila %', v_x ->> 'voids_count';
  end if;
  if (v_x ->> 'closed')::boolean is not false then
    raise exception 'din abhi band nahi hua';
  end if;
  if (v_x ->> 'kind') <> 'x' then
    raise exception 'kind x chahiye';
  end if;

  begin
    perform public.report_xz('11111111-1111-1111-1111-111111111111',
      'a1111111-1111-1111-1111-111111111111', current_date, 'q');
    raise exception 'kind q guzar gaya';
  exception when sqlstate '22023' then null;
  end;
end $$;

-- ---------- 6. tip pool rows ----------
do $$
declare
  v_total bigint;
  v_rows bigint;
begin
  select coalesce(sum(tip_minor), 0), count(*) into v_total, v_rows
  from public.tip_pool_rows('11111111-1111-1111-1111-111111111111',
    'a1111111-1111-1111-1111-111111111111', current_date, current_date);

  if v_total <> 2000 then
    raise exception 'tip pool total 2000 chahiye, mila %', v_total;
  end if;
  if v_rows <> 1 then
    raise exception 'tip pool rows % hain, 1 chahiye', v_rows;
  end if;
end $$;

-- ---------- 7. ledger_pl ----------
do $$
declare
  v_pl jsonb;
  v_id public.ledger_accounts;
begin
  insert into public.ledger_accounts (tenant_id, code, name, kind) values
    ('11111111-1111-1111-1111-111111111111', '4000', 'Sales', 'income'),
    ('11111111-1111-1111-1111-111111111111', '1000', 'Cash in drawer', 'asset'),
    ('11111111-1111-1111-1111-111111111111', '5100', 'Expenses', 'expense')
  on conflict (tenant_id, code) do nothing;

  perform public.post_journal(jsonb_build_object(
    'tenant_id', '11111111-1111-1111-1111-111111111111',
    'branch_id', 'a1111111-1111-1111-1111-111111111111',
    'entry_date', current_date,
    'source', 'sale',
    'source_id', 'reports-pl-1',
    'lines', jsonb_build_array(
      jsonb_build_object('code', '1000', 'debit_minor', 100000),
      jsonb_build_object('code', '4000', 'credit_minor', 100000)
    )
  ));

  perform public.post_journal(jsonb_build_object(
    'tenant_id', '11111111-1111-1111-1111-111111111111',
    'branch_id', 'a1111111-1111-1111-1111-111111111111',
    'entry_date', current_date,
    'source', 'expense',
    'source_id', 'reports-pl-2',
    'lines', jsonb_build_array(
      jsonb_build_object('code', '5100', 'debit_minor', 30000),
      jsonb_build_object('code', '1000', 'credit_minor', 30000)
    )
  ));

  v_pl := public.ledger_pl('11111111-1111-1111-1111-111111111111',
    'a1111111-1111-1111-1111-111111111111', current_date, current_date);

  if (v_pl ->> 'revenue_minor')::bigint <> 100000 then
    raise exception 'revenue 100000 chahiye, mila %', v_pl ->> 'revenue_minor';
  end if;
  if (v_pl ->> 'expenses_minor')::bigint <> 30000 then
    raise exception 'expenses 30000 chahiye, mila %', v_pl ->> 'expenses_minor';
  end if;
  if (v_pl ->> 'net_minor')::bigint <> 70000 then
    raise exception 'net 70000 chahiye, mila %', v_pl ->> 'net_minor';
  end if;

  -- pnl kind ledger se hi aata hai
  if jsonb_array_length(public.report_rows('11111111-1111-1111-1111-111111111111',
      'a1111111-1111-1111-1111-111111111111', current_date, current_date, 'pnl')) <> 7 then
    raise exception 'pnl rows 7 chahiye';
  end if;
end $$;

-- ---------- 8. band din: correction nayi entry, purani nahi chhedi ----------
do $$
declare
  v_first jsonb;
  v_second jsonb;
  v_pl_before bigint;
  v_pl_after bigint;
begin
  -- din band karein (day_closes row)
  insert into public.day_closes (tenant_id, branch_id, business_date, report)
  values ('11111111-1111-1111-1111-111111111111', 'a1111111-1111-1111-1111-111111111111',
          current_date, '{}'::jsonb)
  on conflict (tenant_id, branch_id, business_date) do nothing;

  if public.ledger_day_locked('11111111-1111-1111-1111-111111111111',
       'a1111111-1111-1111-1111-111111111111', current_date) is not true then
    raise exception 'band din lock nahi dikha raha';
  end if;

  v_first := public.post_correction(jsonb_build_object(
    'tenant_id', '11111111-1111-1111-1111-111111111111',
    'branch_id', 'a1111111-1111-1111-1111-111111111111',
    'entry_date', current_date,
    'source', 'correction',
    'source_id', 'corr-1',
    'memo', 'chhoot ghalat lagi thi',
    'lines', jsonb_build_array(
      jsonb_build_object('code', '4000', 'debit_minor', 1000),
      jsonb_build_object('code', '1000', 'credit_minor', 1000)
    )
  ));

  if (v_first ->> 'moved')::boolean is not true then
    raise exception 'band din par entry move nahi hui';
  end if;

  v_second := public.post_correction(jsonb_build_object(
    'tenant_id', '11111111-1111-1111-1111-111111111111',
    'branch_id', 'a1111111-1111-1111-1111-111111111111',
    'entry_date', current_date,
    'source', 'correction',
    'source_id', 'corr-1',
    'lines', jsonb_build_array(
      jsonb_build_object('code', '4000', 'debit_minor', 1000),
      jsonb_build_object('code', '1000', 'credit_minor', 1000)
    )
  ));

  if (v_second ->> 'entry_id') <> (v_first ->> 'entry_id') then
    raise exception 'correction idempotent nahi (dobara post ho gayi)';
  end if;

  select coalesce(sum(case when a.code like '4%' then l.credit_minor - l.debit_minor end), 0)
    into v_pl_after
  from public.journal_lines l
  join public.journal_entries e on e.tenant_id = l.tenant_id and e.id = l.entry_id
  join public.ledger_accounts a on a.tenant_id = l.tenant_id and a.id = l.account_id
  where e.tenant_id = '11111111-1111-1111-1111-111111111111';

  if v_pl_after <> 99000 then
    raise exception 'revenue 99000 chahiye (100000 - 1000), mila %', v_pl_after;
  end if;

  begin
    perform public.post_correction(jsonb_build_object(
      'tenant_id', '11111111-1111-1111-1111-111111111111',
      'entry_date', current_date,
      'source', 'sale',
      'source_id', 'corr-bad',
      'lines', jsonb_build_array(
        jsonb_build_object('code', '4000', 'debit_minor', 100),
        jsonb_build_object('code', '1000', 'credit_minor', 100)
      )
    ));
    raise exception 'correction ne sale source qabool kar liya';
  exception when sqlstate '22023' then null;
  end;
end $$;
