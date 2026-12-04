-- Phase 45.3 — petty cash (chhota cash box) + fiscal invoice numbering (gapless).
-- Run order: setup.sql -> 0001 .. 0033 -> this file.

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
  v_cashier uuid := 'b1111111-1111-1111-1111-111111111111';
  v_box uuid;
  v_order uuid;
  v_invoice uuid;
  v_json jsonb;
  v_balance bigint;
  v_number text;
  v_count int;
begin
  -- ---------- petty cash ----------
  -- 1. box banaya: float Rs 5,000
  v_json := public.petty_cash_box_save(jsonb_build_object(
    'tenant_id', v_tenant,
    'branch_id', v_branch,
    'name', 'Counter ka petty cash',
    'float_minor', 500000,
    'created_by', v_cashier
  ));

  v_box := (v_json ->> 'id')::uuid;

  if (v_json ->> 'balance_minor')::bigint <> 500000 then
    raise exception 'shuru ka balance ghalat: %', v_json;
  end if;

  -- 2. kharcha: expense bhi banta hai
  v_json := public.petty_cash_spend(jsonb_build_object(
    'tenant_id', v_tenant,
    'box_id', v_box,
    'amount_minor', 12000,
    'category', 'transport',
    'reason', 'rickshaw sabzi laane ke liye',
    'created_by', v_cashier
  ));

  if (v_json ->> 'balance_minor')::bigint <> 488000 then
    raise exception 'kharcha ke baad balance ghalat: %', v_json;
  end if;

  select count(*) into v_count
  from public.expenses
  where tenant_id = v_tenant and source = 'petty_cash' and amount_minor = 12000;

  if v_count <> 1 then
    raise exception 'petty cash ka expense nahi bana: %', v_count;
  end if;

  -- 3. balance se zyada kharcha mana
  begin
    perform public.petty_cash_spend(jsonb_build_object(
      'tenant_id', v_tenant,
      'box_id', v_box,
      'amount_minor', 9990000,
      'category', 'other',
      'reason', 'bohat zyada'
    ));
    raise exception 'balance se zyada kharcha ho gaya';
  exception
    when sqlstate '22023' then null;
  end;

  -- 4. wajah lazmi
  begin
    perform public.petty_cash_spend(jsonb_build_object(
      'tenant_id', v_tenant,
      'box_id', v_box,
      'amount_minor', 1000,
      'category', 'other',
      'reason', 'ok'
    ));
    raise exception 'chhoti wajah se kharcha qabool ho gaya';
  exception
    when sqlstate '22023' then null;
  end;

  -- 5. top-up se balance barhta hai
  v_json := public.petty_cash_topup(jsonb_build_object(
    'tenant_id', v_tenant,
    'box_id', v_box,
    'amount_minor', 200000,
    'reason', 'counter se cash daala',
    'created_by', v_cashier
  ));

  if (v_json ->> 'balance_minor')::bigint <> 688000 then
    raise exception 'top-up ke baad balance ghalat: %', v_json;
  end if;

  -- 6. list
  v_json := public.petty_cash_list(jsonb_build_object('tenant_id', v_tenant, 'box_id', v_box));
  if jsonb_array_length(v_json) <> 2 then
    raise exception 'petty cash list ghalat: %', jsonb_array_length(v_json);
  end if;

  -- 7. future date mana
  begin
    perform public.petty_cash_spend(jsonb_build_object(
      'tenant_id', v_tenant,
      'box_id', v_box,
      'amount_minor', 500,
      'category', 'other',
      'reason', 'kal ka kharcha',
      'occurred_on', current_date + 2
    ));
    raise exception 'future date ka kharcha qabool ho gaya';
  exception
    when sqlstate '22023' then null;
  end;

  -- 8. delete nahi hota
  delete from public.petty_cash_entries where tenant_id = v_tenant;
  select count(*) into v_count from public.petty_cash_entries where tenant_id = v_tenant;
  if v_count <> 2 then
    raise exception 'petty cash entry delete ho gayi (record rehna chahiye): %', v_count;
  end if;

  -- 9. band period mein kharcha nahi
  perform public.period_lock(jsonb_build_object(
    'tenant_id', v_tenant,
    'period_start', current_date,
    'period_end', current_date,
    'note', 'petty test'
  ));

  begin
    perform public.petty_cash_spend(jsonb_build_object(
      'tenant_id', v_tenant,
      'box_id', v_box,
      'amount_minor', 1000,
      'category', 'other',
      'reason', 'band din ka kharcha'
    ));
    raise exception 'band period mein kharcha likh gaya';
  exception
    when sqlstate '23514' then null;
  end;

  perform public.period_unlock(jsonb_build_object(
    'tenant_id', v_tenant,
    'period_id', (select id from public.accounting_periods where tenant_id = v_tenant order by created_at desc limit 1),
    'reason', 'petty test khatam'
  ));

  v_balance := public.petty_cash_balance(v_box);
  if v_balance <> 688000 then
    raise exception 'band period ke baad balance ghalat: %', v_balance;
  end if;

  -- ---------- fiscal invoice ----------
  -- 10. fiscal year (July se June)
  if public.fiscal_year_for(date '2026-08-15', 7) <> 2026 then
    raise exception 'fiscal year ghalat (Aug)';
  end if;

  if public.fiscal_year_for(date '2026-03-15', 7) <> 2025 then
    raise exception 'fiscal year ghalat (Mar)';
  end if;

  -- 11. config default
  v_json := public.fiscal_config(v_tenant);
  if (v_json ->> 'prefix') <> 'INV' or (v_json ->> 'year_start_month')::int <> 7 then
    raise exception 'fiscal config default ghalat: %', v_json;
  end if;

  -- 12. invoice number gapless
  v_order := pg_temp.simple_order('fiscal-key-1', 250000, current_date);

  v_json := public.fiscal_issue_invoice(jsonb_build_object(
    'tenant_id', v_tenant,
    'order_id', v_order,
    'created_by', v_cashier
  ));

  v_number := v_json ->> 'invoice_number';
  v_invoice := (v_json ->> 'invoice_id')::uuid;

  if v_number not like 'INV-%-000001' then
    raise exception 'pehla invoice number ghalat: %', v_number;
  end if;

  -- 13. wahi order dobara -> wahi invoice (naya serial nahi)
  v_json := public.fiscal_issue_invoice(jsonb_build_object(
    'tenant_id', v_tenant,
    'order_id', v_order
  ));

  if (v_json ->> 'invoice_number') <> v_number or coalesce((v_json ->> 'idempotent')::boolean, false) is not true then
    raise exception 'dobara issue par naya number ban gaya: %', v_json;
  end if;

  -- 14. agla order -> serial 2
  v_order := pg_temp.simple_order('fiscal-key-2', 90000, current_date);
  v_json := public.fiscal_issue_invoice(jsonb_build_object(
    'tenant_id', v_tenant,
    'order_id', v_order
  ));

  if (v_json ->> 'serial')::int <> 2 or (v_json ->> 'invoice_number') not like '%-000002' then
    raise exception 'doosra serial ghalat: %', v_json;
  end if;

  -- 15. FBR stub payload
  v_json := public.fiscal_fbr_payload(v_invoice);

  if (v_json ->> 'invoiceNumber') <> v_number then
    raise exception 'FBR payload mein invoice number ghalat: %', v_json;
  end if;

  if (v_json ->> 'TotalBill')::numeric <> 2500.00 then
    raise exception 'FBR payload ka total ghalat: %', v_json ->> 'TotalBill';
  end if;

  if jsonb_array_length(v_json -> 'Items') <> 1 then
    raise exception 'FBR payload ke items ghalat: %', v_json;
  end if;

  -- 16. FBR status
  v_json := public.fiscal_mark_submitted(jsonb_build_object(
    'tenant_id', v_tenant,
    'invoice_id', v_invoice,
    'status', 'submitted',
    'reference', 'FBR-SANDBOX-1',
    'response', jsonb_build_object('code', '100', 'message', 'ok')
  ));

  if (v_json ->> 'fbr_status') <> 'submitted' then
    raise exception 'FBR status update nahi hua: %', v_json;
  end if;

  -- 17. galat status mana
  begin
    perform public.fiscal_mark_submitted(jsonb_build_object(
      'tenant_id', v_tenant,
      'invoice_id', v_invoice,
      'status', 'random'
    ));
    raise exception 'galat FBR status qabool ho gaya';
  exception
    when sqlstate '22023' then null;
  end;

  -- 18. void order par invoice nahi
  v_order := pg_temp.simple_order('fiscal-key-3', 70000, current_date);
  update public.orders set status = 'voided' where id = v_order;

  begin
    perform public.fiscal_issue_invoice(jsonb_build_object(
      'tenant_id', v_tenant,
      'order_id', v_order
    ));
    raise exception 'void order par invoice ban gayi';
  exception
    when sqlstate '22023' then null;
  end;

  -- 19. list + delete band
  v_json := public.fiscal_invoice_list(jsonb_build_object('tenant_id', v_tenant));
  if jsonb_array_length(v_json) <> 2 then
    raise exception 'fiscal list ghalat: %', jsonb_array_length(v_json);
  end if;

  delete from public.fiscal_invoices where tenant_id = v_tenant;
  select count(*) into v_count from public.fiscal_invoices where tenant_id = v_tenant;
  if v_count <> 2 then
    raise exception 'fiscal invoice delete ho gayi (record rehna chahiye): %', v_count;
  end if;

  -- 20. doosre tenant ka fiscal data khaali
  v_json := public.fiscal_invoice_list(jsonb_build_object('tenant_id', v_other));
  if jsonb_array_length(v_json) <> 0 then
    raise exception 'doosre tenant ko fiscal invoices dikh gayi: %', v_json;
  end if;

  v_json := public.petty_cash_list(jsonb_build_object('tenant_id', v_other));
  if jsonb_array_length(v_json) <> 0 then
    raise exception 'doosre tenant ko petty cash dikh gaya: %', v_json;
  end if;
end
$$;
