-- Phase 45.1 — customer "main ne pay kar diya" -> waiter confirm -> asli payment.
-- Run order: setup.sql -> 0001 .. 0031 -> this file.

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
      'order_type', 'dine_in',
      'table_label', 'T-4',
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
  v_cashier uuid := 'b1111111-1111-1111-1111-111111111111';
  v_waiter uuid := 'b9a9a9a9-9a9a-9a9a-9a9a-9a9a9a9a9a9a';
  v_order uuid;
  v_order2 uuid;
  v_order3 uuid;
  v_order4 uuid;
  v_token uuid;
  v_json jsonb;
  v_claim uuid;
  v_claim2 uuid;
  v_count integer;
  v_paid bigint;
  v_rows record;
begin
  insert into public.profiles (id, tenant_id, branch_id, role, full_name, pin_hash)
  values (v_waiter, v_tenant, 'a1111111-1111-1111-1111-111111111111', 'waiter', 'Test Waiter',
          crypt('1234', gen_salt('bf')))
  on conflict (id) do nothing;

  v_order := pg_temp.simple_order('claim-key-1', 500000, current_date);

  -- guest order jaisa banate hain: public_token (QR/website se aane wale order par hota hai)
  update public.orders set public_token = gen_random_uuid() where id = v_order
  returning public_token into v_token;

  -- 1. customer ka claim: raqam server khud nikalta hai (client jo bheje wo nazar andaaz)
  v_json := public.payment_claim_create(jsonb_build_object(
    'order_public_token', v_token,
    'method_code', 'wallet_transfer',
    'reference', 'JC-99881234',
    'amount_minor', 1
  ));

  if (v_json ->> 'amount_minor')::bigint <> 500000 then
    raise exception 'claim ki raqam order ke due ke barabar honi chahiye: %', v_json;
  end if;

  if (v_json ->> 'status') <> 'pending' then
    raise exception 'naya claim pending hona chahiye: %', v_json;
  end if;

  v_claim := (v_json ->> 'claim_id')::uuid;

  -- claim ne paisa NAHI likha
  select count(*) into v_count from public.order_payments
  where order_id = v_order and status = 'captured';
  if v_count <> 0 then
    raise exception 'claim se payment likh gayi — ye sirf dawa honi chahiye';
  end if;

  -- 2. cash ka claim nahi banta
  v_order2 := pg_temp.simple_order('claim-key-2', 40000, current_date);
  update public.orders set public_token = gen_random_uuid() where id = v_order2;
  begin
    perform public.payment_claim_create(jsonb_build_object(
      'order_public_token', (select public_token from public.orders where id = v_order2),
      'method_code', 'cash',
      'reference', 'CASH-1234'
    ));
    raise exception 'cash ka claim qabool ho gaya (nahi hona chahiye)';
  exception
    when sqlstate '22023' then null;
  end;

  -- 3. chhota reference (TID) mana
  begin
    perform public.payment_claim_create(jsonb_build_object(
      'order_public_token', (select public_token from public.orders where id = v_order2),
      'method_code', 'wallet_transfer',
      'reference', '12'
    ));
    raise exception 'chhota reference qabool ho gaya';
  exception
    when sqlstate '22023' then null;
  end;

  -- 4. wahi TID doosre bill par = fraud ka rukh band
  begin
    perform public.payment_claim_create(jsonb_build_object(
      'order_public_token', (select public_token from public.orders where id = v_order2),
      'method_code', 'wallet_transfer',
      'reference', 'jc-99881234'
    ));
    raise exception 'wahi reference dobara istemaal ho gaya';
  exception
    when sqlstate '23505' then null;
  end;

  -- 5. aik hi bill par doosri pending dawa mana
  begin
    perform public.payment_claim_create(jsonb_build_object(
      'order_public_token', v_token,
      'method_code', 'card',
      'reference', 'CARD-55667788'
    ));
    raise exception 'doosri pending dawa qabool ho gayi';
  exception
    when sqlstate '23505' then null;
  end;

  -- 6. waiter confirm karta hai -> asli payment
  v_json := public.payment_claim_confirm(jsonb_build_object(
    'tenant_id', v_tenant,
    'claim_id', v_claim,
    'confirmed_by', v_waiter
  ));

  if (v_json ->> 'status') <> 'confirmed' then
    raise exception 'confirm ke baad status confirmed hona chahiye: %', v_json;
  end if;

  if (v_json ->> 'due_minor')::bigint <> 0 then
    raise exception 'confirm ke baad due 0 hona chahiye: %', v_json;
  end if;

  select coalesce(sum(amount_minor), 0) into v_paid
  from public.order_payments where order_id = v_order and status = 'captured';
  if v_paid <> 500000 then
    raise exception 'payment likhi gayi raqam ghalat hai: %', v_paid;
  end if;

  select method_code, reference, received_by into v_rows
  from public.order_payments where order_id = v_order and status = 'captured';
  if v_rows.method_code <> 'wallet_transfer' or v_rows.reference <> 'JC-99881234'
     or v_rows.received_by <> v_waiter then
    raise exception 'payment ki tafseel ghalat hai: % / % / %',
      v_rows.method_code, v_rows.reference, v_rows.received_by;
  end if;

  -- 7. dobara confirm (network retry) -> double paisa nahi
  v_json := public.payment_claim_confirm(jsonb_build_object(
    'tenant_id', v_tenant,
    'claim_id', v_claim,
    'confirmed_by', v_waiter
  ));

  if coalesce((v_json ->> 'idempotent')::boolean, false) is not true then
    raise exception 'dohri confirmation idempotent honi chahiye: %', v_json;
  end if;

  select count(*) into v_count from public.order_payments
  where order_id = v_order and status = 'captured';
  if v_count <> 1 then
    raise exception 'dohri confirmation se payment double ho gayi: %', v_count;
  end if;

  -- 8. threshold se zyada raqam waiter confirm nahi kar sakta
  v_order3 := pg_temp.simple_order('claim-key-3', 2000000, current_date);  -- Rs 20,000
  update public.orders set public_token = gen_random_uuid() where id = v_order3;
  v_json := public.payment_claim_create(jsonb_build_object(
    'order_public_token', (select public_token from public.orders where id = v_order3),
    'method_code', 'wallet_transfer',
    'reference', 'JC-77001122'
  ));
  v_claim2 := (v_json ->> 'claim_id')::uuid;

  begin
    perform public.payment_claim_confirm(jsonb_build_object(
      'tenant_id', v_tenant,
      'claim_id', v_claim2,
      'confirmed_by', v_waiter
    ));
    raise exception 'waiter ne bari raqam khud confirm kar li (nahi hona chahiye)';
  exception
    when sqlstate '42501' then null;
  end;

  select status into v_rows from public.payment_claims where id = v_claim2;
  if v_rows.status <> 'pending' then
    raise exception 'mana hone ke baad bhi dawa pending rehni chahiye, mila: %', v_rows.status;
  end if;

  -- cashier wahi dawa confirm kar deta hai
  v_json := public.payment_claim_confirm(jsonb_build_object(
    'tenant_id', v_tenant,
    'claim_id', v_claim2,
    'confirmed_by', v_cashier
  ));
  if (v_json ->> 'status') <> 'confirmed' then
    raise exception 'cashier confirm nahi kar saka: %', v_json;
  end if;

  -- 9. bill badal gaya (add-on) -> dawa expire, paisa nahi likha
  v_order4 := pg_temp.simple_order('claim-key-4', 300000, current_date);
  update public.orders set public_token = gen_random_uuid() where id = v_order4;
  v_json := public.payment_claim_create(jsonb_build_object(
    'order_public_token', (select public_token from public.orders where id = v_order4),
    'method_code', 'card',
    'reference', 'CARD-10101010'
  ));
  v_claim := (v_json ->> 'claim_id')::uuid;

  perform public.record_payment(jsonb_build_object(
    'tenant_id', v_tenant,
    'order_id', v_order4,
    'client_payment_id', gen_random_uuid(),
    'method_code', 'cash',
    'amount_minor', 100000,
    'tendered_minor', 100000,
    'received_by', v_cashier
  ));

  v_json := public.payment_claim_confirm(jsonb_build_object(
    'tenant_id', v_tenant,
    'claim_id', v_claim,
    'confirmed_by', v_cashier
  ));

  if (v_json ->> 'status') <> 'expired' or (v_json ->> 'reason') <> 'amount_changed' then
    raise exception 'bill badalne par dawa expired honi chahiye: %', v_json;
  end if;

  if (v_json ->> 'due_minor')::bigint <> 200000 then
    raise exception 'expired dawa mein naya due ghalat hai: %', v_json;
  end if;

  select status into v_rows from public.payment_claims where id = v_claim;
  if v_rows.status <> 'expired' then
    raise exception 'bill badalne par dawa expired honi chahiye, mila: %', v_rows.status;
  end if;

  select count(*) into v_count from public.order_payments
  where order_id = v_order4 and status = 'captured' and method_code = 'card';
  if v_count <> 0 then
    raise exception 'expired dawa se card payment likh gayi';
  end if;

  -- 10. reject: wajah lazmi, phir confirm nahi hota
  v_order4 := pg_temp.simple_order('claim-key-5', 150000, current_date);
  update public.orders set public_token = gen_random_uuid() where id = v_order4;
  v_json := public.payment_claim_create(jsonb_build_object(
    'order_public_token', (select public_token from public.orders where id = v_order4),
    'method_code', 'wallet_transfer',
    'reference', 'JC-55660011'
  ));
  v_claim := (v_json ->> 'claim_id')::uuid;

  begin
    perform public.payment_claim_decide(jsonb_build_object(
      'tenant_id', v_tenant,
      'claim_id', v_claim,
      'decided_by', v_cashier,
      'status', 'rejected',
      'reason', 'ok'
    ));
    raise exception 'chhoti wajah se reject qabool ho gaya';
  exception
    when sqlstate '22023' then null;
  end;

  v_json := public.payment_claim_decide(jsonb_build_object(
    'tenant_id', v_tenant,
    'claim_id', v_claim,
    'decided_by', v_cashier,
    'status', 'rejected',
    'reason', 'screenshot mein amount match nahi'
  ));
  if (v_json ->> 'status') <> 'rejected' then
    raise exception 'reject ke baad status rejected hona chahiye: %', v_json;
  end if;

  begin
    perform public.payment_claim_confirm(jsonb_build_object(
      'tenant_id', v_tenant,
      'claim_id', v_claim,
      'confirmed_by', v_cashier
    ));
    raise exception 'rejected dawa confirm ho gayi';
  exception
    when sqlstate '22023' then null;
  end;

  -- 11. reconcile: sirf confirmed, sirf cashier+
  v_order4 := pg_temp.simple_order('claim-key-6', 90000, current_date);
  update public.orders set public_token = gen_random_uuid() where id = v_order4;
  v_json := public.payment_claim_create(jsonb_build_object(
    'order_public_token', (select public_token from public.orders where id = v_order4),
    'method_code', 'wallet_transfer',
    'reference', 'JC-33445566'
  ));
  v_claim := (v_json ->> 'claim_id')::uuid;

  begin
    perform public.payment_claim_reconcile(jsonb_build_object(
      'tenant_id', v_tenant,
      'claim_id', v_claim,
      'reconciled_by', v_cashier
    ));
    raise exception 'pending dawa reconcile ho gayi';
  exception
    when sqlstate '22023' then null;
  end;

  perform public.payment_claim_confirm(jsonb_build_object(
    'tenant_id', v_tenant,
    'claim_id', v_claim,
    'confirmed_by', v_waiter
  ));

  begin
    perform public.payment_claim_reconcile(jsonb_build_object(
      'tenant_id', v_tenant,
      'claim_id', v_claim,
      'reconciled_by', v_waiter
    ));
    raise exception 'waiter ne reconcile kar liya';
  exception
    when sqlstate '42501' then null;
  end;

  v_json := public.payment_claim_reconcile(jsonb_build_object(
    'tenant_id', v_tenant,
    'claim_id', v_claim,
    'reconciled_by', v_cashier
  ));
  if coalesce((v_json ->> 'reconciled')::boolean, false) is not true then
    raise exception 'cashier reconcile nahi kar saka: %', v_json;
  end if;

  -- 12. queue: tenant apne claims dekhta hai, doosra tenant nahi
  v_json := public.payment_claim_queue(jsonb_build_object('tenant_id', v_tenant, 'all', true));
  if jsonb_array_length(v_json) < 5 then
    raise exception 'queue mein claims nahi mile: %', jsonb_array_length(v_json);
  end if;

  v_json := public.payment_claim_queue(jsonb_build_object('tenant_id', v_other, 'all', true));
  if jsonb_array_length(v_json) <> 0 then
    raise exception 'doosre tenant ko claims dikh gaye: %', jsonb_array_length(v_json);
  end if;

  -- 13. customer ka view
  v_json := public.public_claim_view((select public_token from public.orders where id = v_order));
  if (v_json ->> 'due_minor')::bigint <> 0 or (v_json -> 'claim' ->> 'status') <> 'confirmed' then
    raise exception 'customer view ghalat hai: %', v_json;
  end if;

  v_json := public.public_claim_view((select public_token from public.orders where id = v_order4));
  if (v_json -> 'claim' ->> 'reference') <> 'JC-33445566' then
    raise exception 'customer view mein dawa ki tafseel nahi mili: %', v_json;
  end if;

  if public.public_claim_view(gen_random_uuid()) is not null then
    raise exception 'ghalat token par bill wapas aaya';
  end if;

  -- 14. band period mein confirm nahi hota (Phase 45 se jurta hai)
  v_order4 := pg_temp.simple_order('claim-key-7', 70000, current_date);
  update public.orders set public_token = gen_random_uuid() where id = v_order4;
  v_json := public.payment_claim_create(jsonb_build_object(
    'order_public_token', (select public_token from public.orders where id = v_order4),
    'method_code', 'wallet_transfer',
    'reference', 'JC-88997766'
  ));
  v_claim := (v_json ->> 'claim_id')::uuid;

  perform public.period_lock(jsonb_build_object(
    'tenant_id', v_tenant,
    'period_start', current_date,
    'period_end', current_date,
    'note', 'claim test'
  ));

  begin
    perform public.payment_claim_confirm(jsonb_build_object(
      'tenant_id', v_tenant,
      'claim_id', v_claim,
      'confirmed_by', v_cashier
    ));
    raise exception 'band period mein payment likh gayi';
  exception
    when sqlstate '23514' then null;
  end;

  select status into v_rows from public.payment_claims where id = v_claim;
  if v_rows.status <> 'pending' then
    raise exception 'band period ke baad dawa pending rehni chahiye, mila: %', v_rows.status;
  end if;

  perform public.period_unlock(jsonb_build_object(
    'tenant_id', v_tenant,
    'period_id', (select id from public.accounting_periods where tenant_id = v_tenant order by created_at desc limit 1),
    'reason', 'claim test khatam'
  ));

  -- 15. claim delete nahi hota
  delete from public.payment_claims where id = v_claim;
  select count(*) into v_count from public.payment_claims where id = v_claim;
  if v_count <> 1 then
    raise exception 'claim delete ho gaya (record rehna chahiye)';
  end if;

  -- 16. doosre tenant ke naam par confirm nahi
  begin
    perform public.payment_claim_confirm(jsonb_build_object(
      'tenant_id', v_other,
      'claim_id', v_claim,
      'confirmed_by', v_cashier
    ));
    raise exception 'doosre tenant ne claim confirm kar li';
  exception
    when sqlstate 'P0002' then null;
  end;

  -- 17. bill poora ada hone ke baad naya claim nahi
  begin
    perform public.payment_claim_create(jsonb_build_object(
      'order_public_token', (select public_token from public.orders where id = v_order),
      'method_code', 'card',
      'reference', 'CARD-99998888'
    ));
    raise exception 'poora ada bill par naya claim qabool ho gaya';
  exception
    when sqlstate '22023' or sqlstate '23505' then null;
  end;

end
$$;
