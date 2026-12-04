-- Phase 45 — hisaab band (closed periods) aur cash book (ledger).
-- Run order: setup.sql -> 0001 .. 0030 -> this file.

create or replace function pg_temp.simple_order(p_key text, p_total bigint, p_date date)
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
      'business_date', p_date,
      'client_order_id', gen_random_uuid(),
      'idempotency_key', p_key,
      'order_type', 'takeaway',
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
  return v_id;
end;
$$;

do $$
declare
  v_tenant uuid := '11111111-1111-1111-1111-111111111111';
  v_other uuid := '22222222-2222-2222-2222-222222222222';
  v_branch uuid := 'a1111111-1111-1111-1111-111111111111';
  v_start date := current_date - 40;
  v_end date := current_date - 10;
  v_json jsonb;
  v_period uuid;
  v_order uuid;
  v_payment uuid;
  v_rows record;
  v_count integer;
  v_sales bigint := 0;
  v_cash_in bigint := 0;
  v_cash_out bigint := 0;
begin
  delete from public.accounting_periods where tenant_id in (v_tenant, v_other);

  -- 1. ghalat periods mana
  begin
    perform public.period_lock(jsonb_build_object(
      'tenant_id', v_tenant, 'period_start', current_date, 'period_end', current_date + 10
    ));
    raise exception 'aane wala period band ho gaya';
  exception
    when sqlstate '22023' then null;
  end;

  begin
    perform public.period_lock(jsonb_build_object(
      'tenant_id', v_tenant, 'period_start', current_date - 5, 'period_end', current_date - 10
    ));
    raise exception 'ulta period qabool ho gaya';
  exception
    when sqlstate '22023' then null;
  end;

  begin
    perform public.period_lock(jsonb_build_object(
      'tenant_id', v_tenant, 'period_start', current_date - 500, 'period_end', current_date - 1
    ));
    raise exception '400 din se lamba period qabool ho gaya';
  exception
    when sqlstate '22023' then null;
  end;

  -- 2. period band
  v_json := public.period_lock(jsonb_build_object(
    'tenant_id', v_tenant,
    'period_start', v_start,
    'period_end', v_end,
    'note', 'pichla mahina'
  ));

  v_period := (v_json ->> 'period_id')::uuid;

  if v_period is null then
    raise exception 'period band nahi hua';
  end if;

  if not public.period_locked(v_tenant, v_start) then
    raise exception 'shuru wali tareekh locked nahi';
  end if;

  if not public.period_locked(v_tenant, v_end) then
    raise exception 'aakhri tareekh locked nahi';
  end if;

  if public.period_locked(v_tenant, current_date) then
    raise exception 'aaj ka din bhi locked ho gaya';
  end if;

  if public.period_locked(v_other, v_start) then
    raise exception 'doosre tenant par bhi lock lag gaya';
  end if;

  -- 3. wahi period dobara — idempotent
  v_json := public.period_lock(jsonb_build_object(
    'tenant_id', v_tenant, 'period_start', v_start, 'period_end', v_end
  ));

  if not (v_json ->> 'idempotent')::boolean then
    raise exception 'wahi period dobara band karne par idempotent nahi';
  end if;

  -- 4. overlap mana
  begin
    perform public.period_lock(jsonb_build_object(
      'tenant_id', v_tenant, 'period_start', v_end - 5, 'period_end', current_date - 1
    ));
    raise exception 'overlap wala period qabool ho gaya';
  exception
    when sqlstate '23514' then null;
  end;

  -- 5. band period mein entry mana (expense)
  begin
    perform public.expense_create(jsonb_build_object(
      'branch_id', v_branch,
      'category', 'utilities',
      'amount_minor', 500000,
      'spent_on', v_start + 5,
      'paid_via', 'cash'
    ));
    raise exception 'band period mein kharcha likh diya gaya';
  exception
    when sqlstate '23514' then null;
  end;

  -- 6. band period mein order mana
  begin
    perform pg_temp.simple_order('acct-locked-order', 1000, v_start + 5);
    raise exception 'band period mein order ban gaya';
  exception
    when sqlstate '23514' then null;
  end;

  -- 7. band period mein adaigi mana
  v_order := pg_temp.simple_order('acct-open-order', 10000, current_date);

  begin
    insert into public.order_payments (
      tenant_id, order_id, client_payment_id, method_code, amount_minor, created_at
    ) values (
      v_tenant, v_order, gen_random_uuid(), 'cash', 1000, (v_start + 3)::timestamptz
    );
    raise exception 'band period mein adaigi likh di gayi';
  exception
    when sqlstate '23514' then null;
  end;

  -- 8. band period ke bahar sab chalta hai
  select payment_id into v_payment from public.record_payment(jsonb_build_object(
    'tenant_id', v_tenant,
    'order_id', v_order,
    'client_payment_id', gen_random_uuid(),
    'method_code', 'cash',
    'amount_minor', 10000
  ));

  if v_payment is null then
    raise exception 'khuli tareekh par adaigi nahi hui';
  end if;

  -- 9. unlock: wajah zaroori
  begin
    perform public.period_unlock(jsonb_build_object(
      'tenant_id', v_tenant, 'period_id', v_period, 'reason', 'x'
    ));
    raise exception 'chhoti wajah se period khul gaya';
  exception
    when sqlstate '22023' then null;
  end;

  v_json := public.period_unlock(jsonb_build_object(
    'tenant_id', v_tenant,
    'period_id', v_period,
    'reason', 'supplier ka bill reh gaya tha'
  ));

  if (v_json ->> 'status') <> 'open' then
    raise exception 'period khula nahi';
  end if;

  if public.period_locked(v_tenant, v_start) then
    raise exception 'unlock ke baad bhi locked hai';
  end if;

  begin
    perform public.period_unlock(jsonb_build_object(
      'tenant_id', v_tenant, 'period_id', v_period, 'reason', 'dobara kholna'
    ));
    raise exception 'khula period dobara khul gaya';
  exception
    when sqlstate '22023' then null;
  end;

  -- 10. unlock ke baad entry chalti hai
  v_order := pg_temp.simple_order('acct-unlocked-order', 7000, v_start + 5);

  if v_order is null then
    raise exception 'unlock ke baad order nahi bana';
  end if;

  -- 11. ledger: sale + payment + kharcha
  perform public.expense_create(jsonb_build_object(
    'branch_id', v_branch,
    'category', 'gas',
    'amount_minor', 250000,
    'spent_on', current_date,
    'paid_via', 'cash',
    'vendor', 'Gas wala'
  ));

  v_order := pg_temp.simple_order('acct-ledger-order', 45000, current_date);

  perform public.record_payment(jsonb_build_object(
    'tenant_id', v_tenant,
    'order_id', v_order,
    'client_payment_id', gen_random_uuid(),
    'method_code', 'cash',
    'amount_minor', 45000
  ));

  select count(*) into v_count from public.ledger_rows(v_tenant, v_branch, current_date, current_date);
  if v_count = 0 then
    raise exception 'ledger khali hai';
  end if;

  for v_rows in
    select * from public.ledger_rows(v_tenant, v_branch, current_date, current_date)
  loop
    if v_rows.kind = 'sale' then
      v_sales := v_sales + v_rows.in_minor;
      if v_rows.is_cash then
        raise exception 'sale row cash nahi honi chahiye';
      end if;
    elsif v_rows.kind = 'payment' then
      v_cash_in := v_cash_in + v_rows.in_minor;
      if not v_rows.is_cash then
        raise exception 'payment row cash honi chahiye';
      end if;
    elsif v_rows.kind in ('expense', 'refund', 'supplier_payment') then
      v_cash_out := v_cash_out + v_rows.out_minor;
    end if;
  end loop;

  if v_sales < 45000 then
    raise exception 'ledger mein sale kam hai: %', v_sales;
  end if;

  if v_cash_in < 55000 then
    raise exception 'ledger mein cash in kam hai: %', v_cash_in;
  end if;

  if v_cash_out < 250000 then
    raise exception 'ledger mein cash out kam hai: %', v_cash_out;
  end if;

  -- 12. ledger range ke bahar kuch nahi
  select count(*) into v_count from public.ledger_rows(v_tenant, v_branch, current_date - 300, current_date - 200);
  if v_count <> 0 then
    raise exception 'purane arse ka data ledger mein aa gaya: %', v_count;
  end if;

  -- 13. period delete nahi hota
  delete from public.accounting_periods where tenant_id = v_tenant and id = v_period;
  select count(*) into v_count from public.accounting_periods where tenant_id = v_tenant and id = v_period;
  if v_count <> 1 then
    raise exception 'period delete ho gaya (record rehna chahiye)';
  end if;

  delete from public.accounting_periods where tenant_id in (v_tenant, v_other);
end
$$;
