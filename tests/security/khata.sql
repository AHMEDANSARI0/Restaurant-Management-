-- Phase 48.1 — khata (customer udhaar): limit, charge, pay, writeoff, aging.

do $$
declare
  v_tenant uuid := '99999999-dddd-dddd-dddd-dddddddddddd';
  v_cust uuid := '99999999-eeee-eeee-eeee-eeeeeeeeeeee';
  v_cust2 uuid := '99999999-ffff-ffff-ffff-ffffffffffff';
  v_json jsonb;
  v_bal bigint;
begin
  insert into public.tenants (id, slug, name, status)
  values (v_tenant, 'khata-demo', 'Khata Demo', 'active')
  on conflict do nothing;

  insert into public.customers (id, tenant_id, phone, name)
  values (v_cust, v_tenant, '03001234567', 'Chacha Ji'),
         (v_cust2, v_tenant, '03007654321', 'Ali Bhai')
  on conflict do nothing;

  -- ---------- 1. bina limit ke charge nahi ----------
  begin
    perform public.khata_charge(jsonb_build_object(
      'tenant_id', v_tenant, 'customer_id', v_cust, 'amount_minor', 50000
    ));
    raise exception 'bina limit ke udhaar chala gaya';
  exception
    when sqlstate 'K0003' then null;
  end;

  -- ---------- 2. limit set ----------
  v_json := public.khata_set_limit(jsonb_build_object(
    'tenant_id', v_tenant, 'customer_id', v_cust, 'credit_limit_minor', 200000, 'due_days', 15
  ));
  if (v_json ->> 'credit_limit_minor')::bigint <> 200000 then
    raise exception 'limit set nahi hui: %', v_json;
  end if;

  -- ---------- 3. charge + limit check ----------
  v_json := public.khata_charge(jsonb_build_object(
    'tenant_id', v_tenant, 'customer_id', v_cust, 'amount_minor', 150000, 'note', 'Biryani + karahi'
  ));
  if (v_json ->> 'balance_minor')::bigint <> 150000 then
    raise exception 'pehla charge ghalat: %', v_json;
  end if;

  begin
    perform public.khata_charge(jsonb_build_object(
      'tenant_id', v_tenant, 'customer_id', v_cust, 'amount_minor', 60000
    ));
    raise exception 'limit se zyada udhaar qabool ho gaya';
  exception
    when sqlstate 'K0001' then null;
  end;

  -- ---------- 4. block ----------
  perform public.khata_set_limit(jsonb_build_object(
    'tenant_id', v_tenant, 'customer_id', v_cust, 'credit_limit_minor', 200000, 'is_blocked', true
  ));

  begin
    perform public.khata_charge(jsonb_build_object(
      'tenant_id', v_tenant, 'customer_id', v_cust, 'amount_minor', 10000
    ));
    raise exception 'block ho kar bhi udhaar chala gaya';
  exception
    when sqlstate 'K0002' then null;
  end;

  perform public.khata_set_limit(jsonb_build_object(
    'tenant_id', v_tenant, 'customer_id', v_cust, 'credit_limit_minor', 200000, 'is_blocked', false
  ));

  -- ---------- 5. wasooli ----------
  v_json := public.khata_pay(jsonb_build_object(
    'tenant_id', v_tenant, 'customer_id', v_cust, 'amount_minor', 50000, 'method', 'jazzcash', 'reference', 'JC-1'
  ));
  if (v_json ->> 'balance_minor')::bigint <> 100000 then
    raise exception 'wasooli ke baad balance ghalat: %', v_json;
  end if;
  if (v_json ->> 'is_clear')::boolean then
    raise exception 'aadha udhaar clear ho gaya dikhaya';
  end if;

  -- advance: balance minus
  v_json := public.khata_pay(jsonb_build_object(
    'tenant_id', v_tenant, 'customer_id', v_cust, 'amount_minor', 120000, 'method', 'cash'
  ));
  if (v_json ->> 'balance_minor')::bigint <> -20000 then
    raise exception 'advance minus nahi hua: %', v_json;
  end if;
  if not (v_json ->> 'is_advance')::boolean then
    raise exception 'advance flag nahi aya';
  end if;

  -- ghalat method
  begin
    perform public.khata_pay(jsonb_build_object(
      'tenant_id', v_tenant, 'customer_id', v_cust, 'amount_minor', 1000, 'method', 'bitcoin'
    ));
    raise exception 'ghalat method qabool ho gaya';
  exception
    when sqlstate '22023' then null;
  end;

  -- ---------- 6. writeoff ----------
  v_json := public.khata_charge(jsonb_build_object(
    'tenant_id', v_tenant, 'customer_id', v_cust, 'amount_minor', 30000
  ));
  begin
    perform public.khata_writeoff(jsonb_build_object(
      'tenant_id', v_tenant, 'customer_id', v_cust, 'amount_minor', 5000
    ));
    raise exception 'bina wajah writeoff qabool ho gaya';
  exception
    when sqlstate '22023' then null;
  end;

  v_json := public.khata_writeoff(jsonb_build_object(
    'tenant_id', v_tenant, 'customer_id', v_cust, 'amount_minor', 5000, 'note', 'Purana jhagra'
  ));
  v_bal := public.khata_balance_minor(v_tenant, v_cust);
  if v_bal <> 5000 then
    raise exception 'writeoff ke baad balance ghalat: %', v_bal;
  end if;

  -- ---------- 7. entries immutable ----------
  -- agar update/delete chalta gaya to row count badal jayega — usi se check
  begin
    update public.khata_entries set amount_minor = 1 where tenant_id = v_tenant;
  exception
    when sqlstate '22023' then null;
  end;
  if exists (select 1 from public.khata_entries where tenant_id = v_tenant and amount_minor = 1) then
    raise exception 'khata entry badal gayi';
  end if;

  begin
    delete from public.khata_entries where tenant_id = v_tenant;
  exception
    when sqlstate '22023' then null;
  end;
  if not exists (select 1 from public.khata_entries where tenant_id = v_tenant) then
    raise exception 'khata entry mit gayi';
  end if;

  -- ---------- 8. state ----------
  v_json := public.khata_state(jsonb_build_object('tenant_id', v_tenant, 'customer_id', v_cust));
  if (v_json ->> 'balance_minor')::bigint <> 5000 then
    raise exception 'state balance ghalat: %', v_json;
  end if;
  if (v_json ->> 'available_minor')::bigint <> 195000 then
    raise exception 'available ghalat: %', v_json;
  end if;
  if not (v_json ->> 'has_account')::boolean then
    raise exception 'has_account false';
  end if;

  -- jas ka koi account nahi
  v_json := public.khata_state(jsonb_build_object('tenant_id', v_tenant, 'customer_id', v_cust2));
  if (v_json ->> 'has_account')::boolean or (v_json ->> 'balance_minor')::bigint <> 0 then
    raise exception 'naye customer ka state ghalat: %', v_json;
  end if;

  -- ---------- 9. list ----------
  perform public.khata_set_limit(jsonb_build_object(
    'tenant_id', v_tenant, 'customer_id', v_cust2, 'credit_limit_minor', 100000
  ));
  -- purana udhaar: due date 40 din pehle (register se system mein aaya)
  perform public.khata_charge(jsonb_build_object(
    'tenant_id', v_tenant, 'customer_id', v_cust2, 'amount_minor', 25000,
    'due_at', (now() - interval '40 days')::text, 'note', 'Purane register se'
  ));

  v_json := public.khata_list(jsonb_build_object('tenant_id', v_tenant));
  if jsonb_array_length(v_json) <> 2 then
    raise exception 'list mein 2 nahi: %', v_json;
  end if;
  if (select (e ->> 'overdue_days')::int from jsonb_array_elements(v_json) e where e ->> 'customer_id' = v_cust2::text) < 39 then
    raise exception 'overdue_days ghalat';
  end if;

  -- only_due
  v_json := public.khata_list(jsonb_build_object('tenant_id', v_tenant, 'only_due', true));
  if jsonb_array_length(v_json) <> 2 then
    raise exception 'only_due mein 2 nahi';
  end if;

  -- ---------- 10. aging ----------
  v_json := public.khata_aging(jsonb_build_object('tenant_id', v_tenant));
  if (v_json ->> 'b31_60_minor')::bigint <> 25000 then
    raise exception 'aging 31-60 ghalat: %', v_json;
  end if;
  if (v_json ->> 'total_minor')::bigint <> 30000 then
    raise exception 'aging total ghalat: %', v_json;
  end if;
  if (v_json ->> 'customers_with_udhaar')::int <> 2 then
    raise exception 'customers_with_udhaar ghalat: %', v_json;
  end if;

  -- ---------- 11. statement ----------
  v_json := public.khata_statement(jsonb_build_object(
    'tenant_id', v_tenant, 'customer_id', v_cust, 'limit', 50
  ));
  if jsonb_array_length(v_json) < 4 then
    raise exception 'statement mein entries kam hain: %', jsonb_array_length(v_json);
  end if;

  -- ---------- 12. dusre tenant ka data nahi ----------
  if jsonb_array_length(public.khata_list(jsonb_build_object(
    'tenant_id', '99999999-0000-0000-0000-000000000000'
  ))) <> 0 then
    raise exception 'dusre tenant ko khata nazar aa gaya';
  end if;

  raise notice 'khata: OK';
end
$$;
