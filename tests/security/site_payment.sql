-- Phase 48.4 — website payment claim view (kya dikhta hai, kya nahi).

do $$
declare
  v_tenant uuid := 'd0000000-0000-0000-0000-000000000001';
  v_other uuid := 'd0000000-0000-0000-0000-000000000009';
  v_branch uuid := 'd0000000-0000-0000-0000-000000000002';
  v_cat uuid := 'd0000000-0000-0000-0000-000000000003';
  v_item uuid := 'd0000000-0000-0000-0000-000000000004';
  v_out jsonb;
  v_bill jsonb;
  v_token uuid;
begin
  insert into public.tenants (id, slug, name, status)
  values (v_tenant, 'pay-suite', 'Pay Suite', 'active'),
         (v_other, 'pay-other', 'Other', 'active');

  insert into public.branches (id, tenant_id, name, public_token, online_ordering_enabled)
  values (v_branch, v_tenant, 'Main', 'd0000000-0000-0000-0000-0000000000aa', true);

  insert into public.menu_categories (id, tenant_id, name) values (v_cat, v_tenant, 'Karahi');
  insert into public.menu_items (id, tenant_id, category_id, name, base_price_minor)
  values (v_item, v_tenant, v_cat, 'Karahi', 100000);

  -- online methods sirf wallet_transfer chalu (card band)
  insert into public.payment_methods (tenant_id, code, name, requires_proof, sort_order, is_active)
  values (v_tenant, 'wallet_transfer', 'JazzCash / bank', true, 1, true),
         (v_tenant, 'card', 'Card', true, 2, false),
         (v_tenant, 'cod', 'Cash on delivery', false, 3, true)
  on conflict do nothing;

  -- website se order
  v_out := public.site_place_order(jsonb_build_object(
    'slug', 'pay-suite',
    'customer_name', 'Nadia',
    'customer_phone', '03451234567',
    'order_type', 'takeaway',
    'items', jsonb_build_array(jsonb_build_object('itemId', v_item, 'quantity', 2))
  ));
  v_token := (v_out ->> 'public_token')::uuid;

  -- ---------- 1. bill milta hai, cash/cod nahi dikhte ----------
  v_bill := public.site_payment_view('pay-suite', v_token);
  if (v_bill ->> 'total_minor')::bigint <> 200000 then
    raise exception 'bill total ghalat: %', v_bill;
  end if;
  if (v_bill ->> 'due_minor')::bigint <> 200000 then
    raise exception 'due ghalat: %', v_bill;
  end if;
  if (v_bill ->> 'order_source') <> 'website' then
    raise exception 'source website nahi: %', v_bill ->> 'order_source';
  end if;
  if jsonb_array_length(v_bill -> 'methods') <> 1 then
    raise exception 'methods filter nahi hua (sirf wallet_transfer chahiye): %', v_bill -> 'methods';
  end if;
  if (v_bill -> 'methods' -> 0 ->> 'code') <> 'wallet_transfer' then
    raise exception 'galat method: %', v_bill -> 'methods';
  end if;

  -- ---------- 2. dusre tenant ka slug is token par kuch nahi deta ----------
  begin
    perform public.site_payment_view('pay-other', v_token);
    raise exception 'dusre tenant ne order dekh liya';
  exception
    when sqlstate 'P0002' then null;
  end;

  -- ghayab restaurant
  begin
    perform public.site_payment_view('koi-nahi', v_token);
    raise exception 'ghayab restaurant ka view mil gaya';
  exception
    when sqlstate 'P0002' then null;
  end;

  -- ---------- 3. guest dawa banata hai (paisa nahi) ----------
  v_out := public.payment_claim_create(jsonb_build_object(
    'order_public_token', v_token,
    'method_code', 'wallet_transfer',
    'reference', 'JC-778812',
    'claimed_from', 'guest'
  ));
  if (v_out ->> 'status') <> 'pending' then
    raise exception 'claim pending nahi: %', v_out;
  end if;

  v_bill := public.site_payment_view('pay-suite', v_token);
  if (v_bill -> 'claim' ->> 'status') <> 'pending' then
    raise exception 'view mein pending claim nahi: %', v_bill -> 'claim';
  end if;
  -- paisa abhi nahi likha gaya
  if (v_bill ->> 'paid_minor')::bigint <> 0 then
    raise exception 'dawa banne par paisa likh diya gaya: %', v_bill ->> 'paid_minor';
  end if;

  -- ---------- 4. wohi reference dobara nahi chalta ----------
  v_out := public.site_place_order(jsonb_build_object(
    'slug', 'pay-suite',
    'customer_name', 'Kamran',
    'customer_phone', '03009998877',
    'order_type', 'takeaway',
    'items', jsonb_build_array(jsonb_build_object('itemId', v_item, 'quantity', 1))
  ));
  begin
    perform public.payment_claim_create(jsonb_build_object(
      'order_public_token', (v_out ->> 'public_token')::uuid,
      'method_code', 'wallet_transfer',
      'reference', 'jc-778812',
      'claimed_from', 'guest'
    ));
    raise exception 'aik hi TID do order par chali gayi';
  exception
    when sqlstate '23505' then null;
  end;

  -- ---------- 5. admin queue mein source + phone aata hai ----------
  v_bill := public.payment_claim_queue(jsonb_build_object(
    'tenant_id', v_tenant, 'all', true, 'limit', 10
  ));
  if jsonb_array_length(v_bill) <> 1 then
    raise exception 'queue mein claims % mile', jsonb_array_length(v_bill);
  end if;
  if (v_bill -> 0 ->> 'source') <> 'website' then
    raise exception 'queue mein source nahi: %', v_bill -> 0;
  end if;
  if (v_bill -> 0 ->> 'customer_phone') is null then
    raise exception 'queue mein phone nahi';
  end if;

  raise notice 'site_payment: OK';
end
$$;
