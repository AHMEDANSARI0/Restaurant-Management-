-- Phase 44 — supplier ke bill, adaigi aur aging (udhaar ka hisaab).
-- Run order: setup.sql -> 0001 .. 0029 -> this file.

do $$
declare
  v_tenant uuid := '11111111-1111-1111-1111-111111111111';
  v_branch uuid := 'a1111111-1111-1111-1111-111111111111';
  v_supplier uuid;
  v_other_supplier uuid;
  v_bill uuid;
  v_second uuid;
  v_json jsonb;
  v_due bigint;
  v_paid bigint;
  v_bucket jsonb;
  v_count integer;
  v_status text;
  v_client uuid := gen_random_uuid();
begin
  insert into public.suppliers (tenant_id, name, phone)
  values (v_tenant, 'Payables Test Supplier', '+920000000001')
  on conflict (tenant_id, name) do update set phone = excluded.phone
  returning id into v_supplier;

  insert into public.suppliers (tenant_id, name, phone)
  values (v_tenant, 'Payables Other Supplier', '+920000000002')
  on conflict (tenant_id, name) do update set phone = excluded.phone
  returning id into v_other_supplier;

  delete from public.supplier_bill_payments where tenant_id = v_tenant;
  delete from public.supplier_bills where tenant_id = v_tenant;

  -- 1. bill banta hai
  v_json := public.payable_save_bill(jsonb_build_object(
    'tenant_id', v_tenant,
    'branch_id', v_branch,
    'supplier_id', v_supplier,
    'bill_number', 'INV-1001',
    'bill_date', current_date - 10,
    'due_date', current_date + 20,
    'amount_minor', 500000,
    'notes', 'Chawal aur ghee'
  ));

  v_bill := (v_json ->> 'bill_id')::uuid;

  if v_bill is null then
    raise exception 'bill save nahi hua';
  end if;

  if (v_json ->> 'idempotent')::boolean then
    raise exception 'pehli dafa idempotent true nahi hona chahiye';
  end if;

  -- 2. wahi bill number dobara — naya bill nahi, wahi id
  v_json := public.payable_save_bill(jsonb_build_object(
    'tenant_id', v_tenant,
    'branch_id', v_branch,
    'supplier_id', v_supplier,
    'bill_number', 'INV-1001',
    'bill_date', current_date - 10,
    'due_date', current_date + 20,
    'amount_minor', 500000
  ));

  if (v_json ->> 'bill_id')::uuid <> v_bill then
    raise exception 'wahi bill number dobara likhne se naya bill ban gaya';
  end if;

  if not (v_json ->> 'idempotent')::boolean then
    raise exception 'dusri dafa idempotent true hona chahiye';
  end if;

  select count(*) into v_count from public.supplier_bills where tenant_id = v_tenant;
  if v_count <> 1 then
    raise exception 'idempotency ke baad bills % hain (1 hona chahiye)', v_count;
  end if;

  -- 3. ghalat inputs mana
  begin
    perform public.payable_save_bill(jsonb_build_object(
      'tenant_id', v_tenant, 'branch_id', v_branch, 'supplier_id', v_supplier,
      'bill_number', 'INV-0', 'bill_date', current_date, 'due_date', current_date,
      'amount_minor', 0
    ));
    raise exception 'zero amount ka bill qabool ho gaya';
  exception
    when sqlstate '22023' then null;
  end;

  begin
    perform public.payable_save_bill(jsonb_build_object(
      'tenant_id', v_tenant, 'branch_id', v_branch, 'supplier_id', v_supplier,
      'bill_number', 'INV-DATES', 'bill_date', current_date, 'due_date', current_date - 5,
      'amount_minor', 1000
    ));
    raise exception 'due date bill date se pehle qabool ho gayi';
  exception
    when sqlstate '22023' then null;
  end;

  begin
    perform public.payable_save_bill(jsonb_build_object(
      'tenant_id', v_tenant, 'branch_id', v_branch, 'supplier_id', v_supplier,
      'bill_number', 'INV-FUTURE', 'bill_date', current_date + 10, 'due_date', current_date + 20,
      'amount_minor', 1000
    ));
    raise exception 'aane wali tareekh ka bill qabool ho gaya';
  exception
    when sqlstate '22023' then null;
  end;

  begin
    perform public.payable_save_bill(jsonb_build_object(
      'tenant_id', v_tenant, 'branch_id', v_branch, 'supplier_id', gen_random_uuid(),
      'bill_number', 'INV-GHOST', 'bill_date', current_date, 'due_date', current_date,
      'amount_minor', 1000
    ));
    raise exception 'anjaan supplier ka bill qabool ho gaya';
  exception
    when sqlstate 'P0002' then null;
  end;

  -- 4. hisaab: 500000 ka bill, 0 paid
  v_due := public.payable_due_minor(v_bill);
  if v_due <> 500000 then
    raise exception 'naye bill ka due % nikla (500000 hona chahiye)', v_due;
  end if;

  -- 5. bill ke due se zyada adaigi mana
  begin
    perform public.payable_pay_bill(jsonb_build_object(
      'tenant_id', v_tenant, 'bill_id', v_bill, 'amount_minor', 600000, 'method_code', 'cash'
    ));
    raise exception 'due se zyada adaigi qabool ho gayi';
  exception
    when sqlstate '22023' then null;
  end;

  -- 6. aadhi adaigi
  v_json := public.payable_pay_bill(jsonb_build_object(
    'tenant_id', v_tenant,
    'bill_id', v_bill,
    'client_payment_id', v_client,
    'amount_minor', 200000,
    'method_code', 'bank',
    'reference', 'TRX-99'
  ));

  if (v_json ->> 'due_minor')::bigint <> 300000 then
    raise exception 'aadhi adaigi ke baad due % nikla (300000 hona chahiye)', v_json ->> 'due_minor';
  end if;

  -- 7. wahi client_payment_id dobara — doublé nahi
  v_json := public.payable_pay_bill(jsonb_build_object(
    'tenant_id', v_tenant,
    'bill_id', v_bill,
    'client_payment_id', v_client,
    'amount_minor', 200000,
    'method_code', 'bank'
  ));

  if not (v_json ->> 'idempotent')::boolean then
    raise exception 'dohri adaigi idempotent nahi thi';
  end if;

  v_paid := public.payable_paid_minor(v_bill);
  if v_paid <> 200000 then
    raise exception 'idempotency ke baad paid % ho gaya (200000 hona chahiye)', v_paid;
  end if;

  -- 8. bill void nahi ho sakta jab adaigi ho chuki ho
  begin
    perform public.payable_void_bill(jsonb_build_object(
      'tenant_id', v_tenant, 'bill_id', v_bill, 'reason', 'galti se likha'
    ));
    raise exception 'adaigi wala bill void ho gaya';
  exception
    when sqlstate '23514' then null;
  end;

  -- 9. baqi adaigi — bill paid
  v_json := public.payable_pay_bill(jsonb_build_object(
    'tenant_id', v_tenant, 'bill_id', v_bill, 'amount_minor', 300000, 'method_code', 'cash'
  ));

  if (v_json ->> 'due_minor')::bigint <> 0 then
    raise exception 'poori adaigi ke baad due % hai', v_json ->> 'due_minor';
  end if;

  select status into v_status from public.supplier_bills where id = v_bill;

  if v_status is null then
    raise exception 'bill ghayab';
  end if;

  if v_status <> 'paid' then
    raise exception 'poori adaigi ke baad status % hai (paid hona chahiye)', v_status;
  end if;

  -- 10. paid bill par dobara adaigi mana
  begin
    perform public.payable_pay_bill(jsonb_build_object(
      'tenant_id', v_tenant, 'bill_id', v_bill,
      'amount_minor', 1000, 'method_code', 'cash'
    ));
    raise exception 'poora paid bill par dobara adaigi qabool ho gayi';
  exception
    when sqlstate '22023' then null;
  end;

  -- 11. void: wajah ke baghair mana, aur void ke baad adaigi mana
  v_json := public.payable_save_bill(jsonb_build_object(
    'tenant_id', v_tenant, 'branch_id', v_branch, 'supplier_id', v_supplier,
    'bill_number', 'INV-1002', 'bill_date', current_date, 'due_date', current_date + 5,
    'amount_minor', 90000
  ));
  v_second := (v_json ->> 'bill_id')::uuid;

  begin
    perform public.payable_void_bill(jsonb_build_object(
      'tenant_id', v_tenant, 'bill_id', v_second, 'reason', 'x'
    ));
    raise exception 'chhoti wajah se void qabool ho gaya';
  exception
    when sqlstate '22023' then null;
  end;

  perform public.payable_void_bill(jsonb_build_object(
    'tenant_id', v_tenant, 'bill_id', v_second, 'reason', 'supplier ne bill wapas liya'
  ));

  begin
    perform public.payable_pay_bill(jsonb_build_object(
      'tenant_id', v_tenant, 'bill_id', v_second, 'amount_minor', 1000, 'method_code', 'cash'
    ));
    raise exception 'void bill par adaigi qabool ho gayi';
  exception
    when sqlstate '22023' then null;
  end;

  -- 12. aging: har bucket apni jagah
  perform public.payable_save_bill(jsonb_build_object(
    'tenant_id', v_tenant, 'branch_id', v_branch, 'supplier_id', v_other_supplier,
    'bill_number', 'AGE-CUR', 'bill_date', current_date - 2, 'due_date', current_date,
    'amount_minor', 10000
  ));
  perform public.payable_save_bill(jsonb_build_object(
    'tenant_id', v_tenant, 'branch_id', v_branch, 'supplier_id', v_other_supplier,
    'bill_number', 'AGE-30', 'bill_date', current_date - 20, 'due_date', current_date - 10,
    'amount_minor', 20000
  ));
  perform public.payable_save_bill(jsonb_build_object(
    'tenant_id', v_tenant, 'branch_id', v_branch, 'supplier_id', v_other_supplier,
    'bill_number', 'AGE-60', 'bill_date', current_date - 60, 'due_date', current_date - 45,
    'amount_minor', 30000
  ));
  perform public.payable_save_bill(jsonb_build_object(
    'tenant_id', v_tenant, 'branch_id', v_branch, 'supplier_id', v_other_supplier,
    'bill_number', 'AGE-90', 'bill_date', current_date - 90, 'due_date', current_date - 75,
    'amount_minor', 40000
  ));
  perform public.payable_save_bill(jsonb_build_object(
    'tenant_id', v_tenant, 'branch_id', v_branch, 'supplier_id', v_other_supplier,
    'bill_number', 'AGE-120', 'bill_date', current_date - 130, 'due_date', current_date - 120,
    'amount_minor', 50000
  ));

  select value into v_bucket
  from jsonb_array_elements(public.supplier_aging(v_tenant, v_branch)) value
  where value ->> 'supplier_id' = v_other_supplier::text;

  if v_bucket is null then
    raise exception 'aging mein supplier nahi mila';
  end if;

  if (v_bucket ->> 'due_minor')::bigint <> 150000 then
    raise exception 'aging ka total due % hai (150000 hona chahiye)', v_bucket ->> 'due_minor';
  end if;

  if (v_bucket ->> 'current_minor')::bigint <> 10000 then
    raise exception 'current bucket % hai', v_bucket ->> 'current_minor';
  end if;

  if (v_bucket ->> 'd1_30_minor')::bigint <> 20000 then
    raise exception '1-30 bucket % hai', v_bucket ->> 'd1_30_minor';
  end if;

  if (v_bucket ->> 'd31_60_minor')::bigint <> 30000 then
    raise exception '31-60 bucket % hai', v_bucket ->> 'd31_60_minor';
  end if;

  if (v_bucket ->> 'd61_90_minor')::bigint <> 40000 then
    raise exception '61-90 bucket % hai', v_bucket ->> 'd61_90_minor';
  end if;

  if (v_bucket ->> 'd90_plus_minor')::bigint <> 50000 then
    raise exception '90+ bucket % hai', v_bucket ->> 'd90_plus_minor';
  end if;

  if (v_bucket ->> 'overdue_minor')::bigint <> 140000 then
    raise exception 'overdue % hai (140000 hona chahiye)', v_bucket ->> 'overdue_minor';
  end if;

  if (v_bucket ->> 'worst_days_late')::int <> 120 then
    raise exception 'sab se purana % din late hai', v_bucket ->> 'worst_days_late';
  end if;

  -- 13. void bill aging mein nahi aata
  if exists (
    select 1 from jsonb_array_elements(public.supplier_aging(v_tenant, v_branch)) value
    where value ->> 'supplier_id' = v_supplier::text
      and (value ->> 'due_minor')::bigint <> 0
      and (value ->> 'due_minor')::bigint is null
  ) then
    raise exception 'void bill aging mein ghus gaya';
  end if;

  select coalesce(sum((value ->> 'due_minor')::bigint), 0) into v_due
  from jsonb_array_elements(public.supplier_aging(v_tenant, v_branch)) value
  where value ->> 'supplier_id' = v_supplier::text;

  if v_due <> 0 then
    raise exception 'paid/void bills ke baad bhi due % hai', v_due;
  end if;

  -- 14. delete haram — record bacha rehta hai
  delete from public.supplier_bills where tenant_id = v_tenant and id = v_second;
  select count(*) into v_count from public.supplier_bills where tenant_id = v_tenant and id = v_second;
  if v_count <> 1 then
    raise exception 'bill delete ho gaya (record rehna chahiye)';
  end if;

  -- 15. doosre tenant ka supplier qabool nahi
  begin
    perform public.payable_save_bill(jsonb_build_object(
      'tenant_id', '22222222-2222-2222-2222-222222222222',
      'branch_id', v_branch,
      'supplier_id', v_supplier,
      'bill_number', 'CROSS-1',
      'bill_date', current_date,
      'due_date', current_date,
      'amount_minor', 1000
    ));
    raise exception 'doosre tenant ka supplier qabool ho gaya';
  exception
    when sqlstate 'P0002' then null;
  end;
end
$$;
