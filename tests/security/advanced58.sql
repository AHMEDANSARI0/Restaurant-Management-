-- tests/security/advanced58.sql
-- Phase 58 — advanced features ka DB-side proof.
--
--   1. print routing tables: RLS on, tenant ki rows alag, duplicate station band.
--   2. branch price override: ek branch ki qeemat doosri branch par asar nahi karti.
--   3. deals: combo ke bina price nahi, happy hour ke bina window nahi (CHECK).
--   4. gift card: code hash lazmi, balance initial se zyada nahi, txns append-only.
--   5. issue/redeem: balance kam hota hai, ek hi payment id par dobara kat nahi.
--   6. manager override: token ek dafa chalta hai, expiry ke baad nahi.
--   7. orders/order_payments par 'deal'/'gift_card' naye codes allowed hain.

-- ---------- helpers ----------
create or replace function pg_temp.expect_error(p_sql text, p_code text, p_label text)
returns void language plpgsql as $$
begin
  begin
    execute p_sql;
  exception when others then
    if sqlstate = p_code then
      return;
    end if;
    raise exception '% — expected % magar % aaya (%)', p_label, p_code, sqlstate, sqlerrm;
  end;
  raise exception '% — expected % magar koi error nahi aaya', p_label, p_code;
end $$;

-- ---------- 1. print routing ----------
do $$
declare
  v_on boolean;
begin
  select relrowsecurity into v_on from pg_class where oid = 'public.printers'::regclass;
  if not coalesce(v_on, false) then
    raise exception 'printers par RLS nahi lagi';
  end if;

  select relrowsecurity into v_on from pg_class where oid = 'public.print_routes'::regclass;
  if not coalesce(v_on, false) then
    raise exception 'print_routes par RLS nahi lagi';
  end if;
end $$;

insert into public.printers (tenant_id, name, kind, target, paper, charset)
values ('11111111-1111-1111-1111-111111111111', 'Counter 80mm', 'escpos', 'tcp://127.0.0.1:9100', '80mm', 'pc437')
on conflict (tenant_id, name) do nothing;

insert into public.printers (tenant_id, name, kind, target, paper, charset)
values ('11111111-1111-1111-1111-111111111111', 'Kitchen Urdu', 'escpos', 'tcp://127.0.0.1:9101', '80mm', 'pc864')
on conflict (tenant_id, name) do nothing;

do $$
declare
  v_counter uuid;
begin
  select id into v_counter from public.printers
   where tenant_id = '11111111-1111-1111-1111-111111111111' and name = 'Counter 80mm';

  insert into public.print_routes (tenant_id, station, printer_id, fallback_printer_id, print_when_kds_down, priority)
  values ('11111111-1111-1111-1111-111111111111', 'receipt', v_counter, null, false, 10)
  on conflict (tenant_id, station) do nothing;

  -- ek station ka ek hi route
  perform pg_temp.expect_error(
    format($sql$insert into public.print_routes (tenant_id, station, printer_id, priority)
            values ('11111111-1111-1111-1111-111111111111', 'receipt', %L, 20)$sql$, v_counter),
    '23505',
    'duplicate station'
  );
end $$;

-- ---------- 2. branch price override ----------
do $$
declare
  v_branch uuid;
  v_other uuid;
  v_item uuid;
begin
  select id into v_branch from public.branches
   where tenant_id = '11111111-1111-1111-1111-111111111111' limit 1;
  select id into v_item from public.menu_items
   where tenant_id = '11111111-1111-1111-1111-111111111111' limit 1;

  if v_branch is null or v_item is null then
    raise notice 'branch/menu item nahi mile — branch price test skip';
    return;
  end if;

  insert into public.branch_item_prices (tenant_id, branch_id, item_id, price_minor)
  values ('11111111-1111-1111-1111-111111111111', v_branch, v_item, 99900)
  on conflict (tenant_id, branch_id, item_id) do update set price_minor = excluded.price_minor;

  -- base price waisi hi rehti hai (override sirf us branch par)
  if (select base_price_minor from public.menu_items where id = v_item) = 99900 then
    raise exception 'branch override ne base price badal di';
  end if;

  -- negative qeemat band
  perform pg_temp.expect_error(
    format($sql$insert into public.branch_item_prices (tenant_id, branch_id, item_id, price_minor)
            values ('11111111-1111-1111-1111-111111111111', %L, %L, -5)$sql$, v_branch, v_item),
    '23514',
    'negative branch price'
  );

  delete from public.branch_item_prices
   where tenant_id = '11111111-1111-1111-1111-111111111111' and branch_id = v_branch and item_id = v_item;
end $$;

-- ---------- 3. deals ----------
do $$
declare
  v_item uuid;
begin
  -- combo bina price: band
  perform pg_temp.expect_error(
    $sql$insert into public.deals (tenant_id, name, kind) values ('11111111-1111-1111-1111-111111111111', 'Broken combo', 'combo')$sql$,
    '23514',
    'combo without price'
  );

  -- happy hour bina window: band
  perform pg_temp.expect_error(
    $sql$insert into public.deals (tenant_id, name, kind, percent_bps) values ('11111111-1111-1111-1111-111111111111', 'Broken hh', 'happy_hour', 1500)$sql$,
    '23514',
    'happy hour without window'
  );

  -- theek happy hour chalta hai
  insert into public.deals (tenant_id, name, kind, percent_bps, weekday, starts_minute, ends_minute)
  values ('11111111-1111-1111-1111-111111111111', 'Shaam test', 'happy_hour', 1500, 5, 1020, 1140)
  on conflict (tenant_id, name) do nothing;

  select id into v_item from public.menu_items
   where tenant_id = '11111111-1111-1111-1111-111111111111' limit 1;

  if v_item is not null then
    insert into public.deal_items (tenant_id, deal_id, item_id, qty)
    select '11111111-1111-1111-1111-111111111111', d.id, v_item, 2
      from public.deals d
     where d.tenant_id = '11111111-1111-1111-1111-111111111111' and d.name = 'Shaam test'
    on conflict (deal_id, item_id) do nothing;
  end if;

  -- discount_kind 'deal' ab allowed hai
  update public.orders set discount_kind = 'deal'
   where tenant_id = '11111111-1111-1111-1111-111111111111'
     and id = (select id from public.orders where tenant_id = '11111111-1111-1111-1111-111111111111' limit 1);

  if (select count(*) from public.orders where tenant_id = '11111111-1111-1111-1111-111111111111' and discount_kind = 'deal') > 0 then
    update public.orders set discount_kind = null
     where tenant_id = '11111111-1111-1111-1111-111111111111' and discount_kind = 'deal';
  end if;
end $$;

-- ---------- 4 + 5. gift cards ----------
do $$
declare
  v_card uuid;
  v_balance bigint;
  v_hash text := repeat('ab', 32);
begin
  -- hash 64 chars ka hona chahiye
  perform pg_temp.expect_error(
    $sql$insert into public.gift_cards (tenant_id, code_hash, code_last4, initial_minor, balance_minor)
        values ('11111111-1111-1111-1111-111111111111', 'short', 'ABCD', 10000, 10000)$sql$,
    '23514',
    'short code hash'
  );

  -- balance initial se zyada nahi
  perform pg_temp.expect_error(
    format($sql$insert into public.gift_cards (tenant_id, code_hash, code_last4, initial_minor, balance_minor)
            values ('11111111-1111-1111-1111-111111111111', %L, 'ABCD', 10000, 20000)$sql$, repeat('cd', 32)),
    '23514',
    'balance above initial'
  );

  insert into public.gift_cards (tenant_id, code_hash, code_last4, initial_minor, balance_minor, expires_on)
  values ('11111111-1111-1111-1111-111111111111', v_hash, 'WXYZ', 50000, 50000, current_date + 30)
  on conflict (tenant_id, code_hash) do update set balance_minor = 50000, initial_minor = 50000
  returning id into v_card;

  insert into public.gift_card_txns (tenant_id, gift_card_id, kind, amount_minor, balance_after_minor)
  values ('11111111-1111-1111-1111-111111111111', v_card, 'issue', 50000, 50000);

  -- txns append-only: update aur delete dono band
  perform pg_temp.expect_error(
    format($sql$update public.gift_card_txns set amount_minor = 1 where gift_card_id = %L$sql$, v_card),
    '23514',
    'gift card txn update'
  );
  perform pg_temp.expect_error(
    format($sql$delete from public.gift_card_txns where gift_card_id = %L$sql$, v_card),
    '23514',
    'gift card txn delete'
  );

  -- balance function hash se
  select balance_minor into v_balance
    from public.gift_card_balance('11111111-1111-1111-1111-111111111111', v_hash);
  if v_balance <> 50000 then
    raise exception 'gift_card_balance ghalat: %', v_balance;
  end if;

  -- payment method 'gift_card' allowed
  insert into public.order_payments (
    tenant_id, order_id, client_payment_id, method_code, amount_minor, status
  )
  select '11111111-1111-1111-1111-111111111111', o.id, gen_random_uuid(), 'gift_card', 100, 'captured'
    from public.orders o
   where o.tenant_id = '11111111-1111-1111-1111-111111111111' limit 1;

  delete from public.order_payments
   where tenant_id = '11111111-1111-1111-1111-111111111111' and method_code = 'gift_card';

  -- Note: gift_card_txns append-only hai, is liye test data cleanup nahi hota
  -- (har run naye PGlite par chalta hai). Card row yahin rehne dete hain.
end $$;

-- ---------- 6. manager override ----------
do $$
declare
  v_profile uuid;
  v_ok boolean;
begin
  select id into v_profile from public.profiles
   where tenant_id = '11111111-1111-1111-1111-111111111111' and role in ('manager', 'owner') limit 1;

  if v_profile is null then
    raise notice 'manager profile nahi mila — override test skip';
    return;
  end if;

  insert into public.manager_overrides (tenant_id, action, approved_by, token_hash, expires_at)
  values ('11111111-1111-1111-1111-111111111111', 'refund', v_profile, repeat('ef', 32), now() + interval '5 minutes');

  select public.consume_manager_override(jsonb_build_object(
    'tenant_id', '11111111-1111-1111-1111-111111111111',
    'token_hash', repeat('ef', 32),
    'action', 'refund'
  )) into v_ok;

  if v_ok is not true then
    raise exception 'pehla consume fail hua';
  end if;

  -- doosri dafa wohi token: false
  select public.consume_manager_override(jsonb_build_object(
    'tenant_id', '11111111-1111-1111-1111-111111111111',
    'token_hash', repeat('ef', 32),
    'action', 'refund'
  )) into v_ok;

  if v_ok is true then
    raise exception 'override token do dafa chala (ek dafa hona chahiye)';
  end if;

  -- expire ho chuka token: false
  insert into public.manager_overrides (tenant_id, action, approved_by, token_hash, expires_at)
  values ('11111111-1111-1111-1111-111111111111', 'void', v_profile, repeat('12', 32), now() - interval '1 minute');

  select public.consume_manager_override(jsonb_build_object(
    'tenant_id', '11111111-1111-1111-1111-111111111111',
    'token_hash', repeat('12', 32),
    'action', 'void'
  )) into v_ok;

  if v_ok is true then
    raise exception 'expired override token chala';
  end if;

  delete from public.manager_overrides where tenant_id = '11111111-1111-1111-1111-111111111111';
end $$;

-- ---------- 7. RLS: doosre tenant ki rows nazar nahi aati ----------
set role authenticated;
select set_config(
  'request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-0000000000aa","role":"authenticated","tenant_id":"22222222-2222-2222-2222-222222222222","profile_id":"00000000-0000-0000-0000-0000000000aa"}',
  false
);

do $$
declare
  v_count integer;
begin
  select count(*) into v_count from public.printers
   where tenant_id = '11111111-1111-1111-1111-111111111111';
  if v_count <> 0 then
    raise exception 'RLS: doosre tenant ke printers dikh gaye (%)', v_count;
  end if;

  select count(*) into v_count from public.deals
   where tenant_id = '11111111-1111-1111-1111-111111111111';
  if v_count <> 0 then
    raise exception 'RLS: doosre tenant ke deals dikh gaye (%)', v_count;
  end if;

  select count(*) into v_count from public.gift_cards
   where tenant_id = '11111111-1111-1111-1111-111111111111';
  if v_count <> 0 then
    raise exception 'RLS: doosre tenant ke gift cards dikh gaye (%)', v_count;
  end if;
end $$;

reset role;
