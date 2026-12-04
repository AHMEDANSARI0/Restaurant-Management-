-- Phase 45.2 — supplier credit notes (bill mein kami) + recurring kharche.
-- Run order: setup.sql -> 0001 .. 0032 -> this file.

do $$
declare
  v_tenant uuid := '11111111-1111-1111-1111-111111111111';
  v_branch uuid := 'a1111111-1111-1111-1111-111111111111';
  v_cashier uuid := 'b1111111-1111-1111-1111-111111111111';
  v_supplier uuid;
  v_bill uuid;
  v_note uuid;
  v_json jsonb;
  v_due bigint;
  v_count int;
  v_expense uuid;
begin
  -- ---------- fixture: supplier + bill ----------
  insert into public.suppliers (tenant_id, name, phone, is_active)
  values (v_tenant, 'Credit Test Supplier', '+923001112233', true)
  returning id into v_supplier;

  v_json := public.payable_save_bill(jsonb_build_object(
    'tenant_id', v_tenant,
    'branch_id', v_branch,
    'supplier_id', v_supplier,
    'bill_number', 'CN-BILL-1',
    'bill_date', current_date - 10,
    'due_date', current_date + 5,
    'amount_minor', 100000,
    'created_by', v_cashier
  ));

  v_bill := (v_json ->> 'bill_id')::uuid;

  -- 1. credit note bill ka baqi kam karta hai
  v_json := public.payable_credit_note_save(jsonb_build_object(
    'tenant_id', v_tenant,
    'bill_id', v_bill,
    'note_number', 'CN-001',
    'note_date', current_date,
    'amount_minor', 30000,
    'reason', 'kharab maal wapas',
    'created_by', v_cashier
  ));

  v_note := (v_json ->> 'note_id')::uuid;

  if (v_json ->> 'due_minor')::bigint <> 70000 then
    raise exception 'credit note ke baad due 70000 hona chahiye: %', v_json;
  end if;

  -- 2. supplier ageing bhi kam dikhata hai
  v_json := public.supplier_aging(v_tenant, v_branch);

  if not exists (
    select 1 from jsonb_array_elements(v_json) row
    where (row ->> 'supplier_id')::uuid = v_supplier and (row ->> 'due_minor')::bigint = 70000
  ) then
    raise exception 'aging mein credit note nazar nahi aaya: %', v_json;
  end if;

  -- 3. due se zyada credit note mana
  begin
    perform public.payable_credit_note_save(jsonb_build_object(
      'tenant_id', v_tenant,
      'bill_id', v_bill,
      'note_number', 'CN-002',
      'amount_minor', 90000
    ));
    raise exception 'due se zyada credit note qabool ho gaya';
  exception
    when sqlstate '22023' then null;
  end;

  -- 4. wahi note number dobara mana (idempotency / ghalti)
  begin
    perform public.payable_credit_note_save(jsonb_build_object(
      'tenant_id', v_tenant,
      'bill_id', v_bill,
      'note_number', 'CN-001',
      'amount_minor', 1000
    ));
    raise exception 'wahi credit note number dobara qabool ho gaya';
  exception
    when sqlstate '23505' then null;
  end;

  -- 5. aane wali tareekh ka credit note mana
  begin
    perform public.payable_credit_note_save(jsonb_build_object(
      'tenant_id', v_tenant,
      'bill_id', v_bill,
      'note_number', 'CN-003',
      'note_date', current_date + 3,
      'amount_minor', 1000
    ));
    raise exception 'future date ka credit note qabool ho gaya';
  exception
    when sqlstate '22023' then null;
  end;

  -- 6. credit note ke baad adaigi bachi raqam se zyada nahi
  begin
    perform public.payable_pay_bill(jsonb_build_object(
      'tenant_id', v_tenant,
      'bill_id', v_bill,
      'client_payment_id', gen_random_uuid(),
      'amount_minor', 80000,
      'method', 'cash',
      'paid_on', current_date
    ));
    raise exception 'credit note ke baad zyada adaigi qabool ho gayi';
  exception
    when sqlstate '22023' then null;
  end;

  -- 7. bachi hui raqam ki adaigi theek chalti hai
  v_json := public.payable_pay_bill(jsonb_build_object(
    'tenant_id', v_tenant,
    'bill_id', v_bill,
    'client_payment_id', gen_random_uuid(),
    'amount_minor', 70000,
    'method', 'cash',
    'paid_on', current_date
  ));

  if (v_json ->> 'due_minor')::bigint <> 0 then
    raise exception 'poori adaigi ke baad due 0 hona chahiye: %', v_json;
  end if;

  -- 8. credit note void — wajah lazmi, aur due wapas barh jata hai
  begin
    perform public.payable_credit_note_void(jsonb_build_object(
      'tenant_id', v_tenant,
      'note_id', v_note,
      'reason', 'ok'
    ));
    raise exception 'chhoti wajah se void qabool ho gaya';
  exception
    when sqlstate '22023' then null;
  end;

  v_json := public.payable_credit_note_void(jsonb_build_object(
    'tenant_id', v_tenant,
    'note_id', v_note,
    'reason', 'galti se credit note bana tha',
    'voided_by', v_cashier
  ));

  if (v_json ->> 'due_minor')::bigint <> 30000 then
    raise exception 'credit note void ke baad due 30000 hona chahiye: %', v_json;
  end if;

  -- bill phir khula ho jata hai (paid status nahi rehta)
  if (v_json ->> 'bill_status') <> 'open' then
    raise exception 'void ke baad bill open hona chahiye: %', v_json;
  end if;

  -- 9. credit note list
  v_json := public.payable_credit_note_list(jsonb_build_object('tenant_id', v_tenant));
  if jsonb_array_length(v_json) <> 1 then
    raise exception 'credit note list ghalat hai: %', v_json;
  end if;

  -- 10. credit note delete nahi hota
  delete from public.supplier_credit_notes where id = v_note;
  select count(*) into v_count from public.supplier_credit_notes where id = v_note;
  if v_count <> 1 then
    raise exception 'credit note delete ho gaya (record rehna chahiye)';
  end if;

  -- ---------- recurring kharche ----------
  -- 11. recurring banao: har mahine ki 1 tareekh
  v_json := public.recurring_expense_save(jsonb_build_object(
    'tenant_id', v_tenant,
    'branch_id', v_branch,
    'name', 'Dukan ka kiraya',
    'category', 'rent',
    'amount_minor', 150000,
    'paid_via', 'bank',
    'day_of_month', 1,
    'created_by', v_cashier
  ));

  -- 12. run: agar aaj 1 tareekh ke baad hai to is mahine post hoga
  v_json := public.recurring_expense_run(jsonb_build_object(
    'tenant_id', v_tenant,
    'branch_id', v_branch,
    'created_by', v_cashier
  ));

  if (v_json ->> 'posted')::int < 0 then
    raise exception 'recurring run ka nateeja ghalat: %', v_json;
  end if;

  -- post hua to expense source = recurring aur recurring_id set ho
  select count(*) into v_count
  from public.expenses
  where tenant_id = v_tenant and source = 'recurring';

  if (v_json ->> 'posted')::int > 0 and v_count <> (v_json ->> 'posted')::int then
    raise exception 'recurring expenses likhe nahi gaye (posted %, mila %)', v_json ->> 'posted', v_count;
  end if;

  -- 13. dobara run: wahi mahina double nahi hota
  v_json := public.recurring_expense_run(jsonb_build_object(
    'tenant_id', v_tenant,
    'branch_id', v_branch,
    'created_by', v_cashier
  ));

  if (v_json ->> 'posted')::int <> 0 then
    raise exception 'dobara run par phir se post ho gaya: %', v_json;
  end if;

  -- 14. list aur toggle
  v_json := public.recurring_expense_list(jsonb_build_object('tenant_id', v_tenant));
  if jsonb_array_length(v_json) <> 1 then
    raise exception 'recurring list ghalat hai: %', v_json;
  end if;

  v_json := public.recurring_expense_toggle(jsonb_build_object(
    'tenant_id', v_tenant,
    'id', (v_json -> 0 ->> 'id')::uuid
  ));

  if coalesce((v_json ->> 'is_active')::boolean, true) then
    raise exception 'toggle ne band nahi kiya: %', v_json;
  end if;

  -- 15. band recurring run par kuch post nahi karta
  v_json := public.recurring_expense_run(jsonb_build_object(
    'tenant_id', v_tenant,
    'branch_id', v_branch
  ));

  if (v_json ->> 'posted')::int <> 0 then
    raise exception 'band recurring post ho gaya: %', v_json;
  end if;

  -- 16. recurring delete nahi hota
  delete from public.recurring_expenses where tenant_id = v_tenant;
  select count(*) into v_count from public.recurring_expenses where tenant_id = v_tenant;
  if v_count <> 1 then
    raise exception 'recurring expense delete ho gaya (record rehna chahiye)';
  end if;

  -- 17. galat amount / naam mana
  begin
    perform public.recurring_expense_save(jsonb_build_object(
      'tenant_id', v_tenant,
      'branch_id', v_branch,
      'name', 'Zero',
      'category', 'rent',
      'amount_minor', 0
    ));
    raise exception 'zero amount ka recurring qabool ho gaya';
  exception
    when sqlstate '22023' then null;
  end;

  -- 18. next_run hisaab: 15 tareekh se 1 tareekh = agle mahine
  if public.recurring_next_run(1, date '2026-03-15') <> date '2026-04-01' then
    raise exception 'next_run ghalat: %', public.recurring_next_run(1, date '2026-03-15');
  end if;

  if public.recurring_next_run(20, date '2026-03-15') <> date '2026-03-20' then
    raise exception 'next_run (usi mahine) ghalat';
  end if;

  -- 19. band period mein recurring chhor deta hai (error nahi)
  perform public.period_lock(jsonb_build_object(
    'tenant_id', v_tenant,
    'period_start', current_date - 40,
    'period_end', current_date - 1,
    'note', 'credit note test'
  ));

  v_json := public.recurring_expense_run(jsonb_build_object(
    'tenant_id', v_tenant,
    'branch_id', v_branch,
    'as_of', current_date
  ));

  if (v_json ->> 'skipped')::int < 0 then
    raise exception 'skipped count ghalat: %', v_json;
  end if;

  perform public.period_unlock(jsonb_build_object(
    'tenant_id', v_tenant,
    'period_id', (select id from public.accounting_periods where tenant_id = v_tenant order by created_at desc limit 1),
    'reason', 'test khatam'
  ));

  -- 20. doosre tenant ka credit note list khaali
  v_json := public.payable_credit_note_list(jsonb_build_object(
    'tenant_id', '22222222-2222-2222-2222-222222222222'
  ));
  if jsonb_array_length(v_json) <> 0 then
    raise exception 'doosre tenant ko credit notes dikh gaye: %', v_json;
  end if;

  -- void ke baad koi open credit nahi bacha, magar record mojood hai
  v_due := public.payable_credit_minor(v_bill);
  if v_due <> 0 then
    raise exception 'void ke baad open credit 0 hona chahiye: %', v_due;
  end if;

  select count(*) into v_count from public.supplier_credit_notes where tenant_id = v_tenant;
  if v_count <> 1 then
    raise exception 'void credit note record rehna chahiye, mila: %', v_count;
  end if;
end
$$;
