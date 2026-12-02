-- Phase 13: multi-branch (branch create/update, members, branch access, comparison).
-- Run order: setup.sql -> 0001 .. 0015 -> this file (fresh database).
-- Har block fail hui to exception raise karta hai (CI isi par fail hota hai).

grant select, insert, update, delete on all tables in schema public to authenticated, anon;
grant execute on all functions in schema public to authenticated, anon;

-- Test profiles: ek owner, ek manager (dono branches), ek cashier (sirf main branch)
insert into public.profiles (id, auth_user_id, tenant_id, branch_id, role, full_name)
values
  ('e0000000-0000-0000-0000-000000000001', 'e1000000-0000-0000-0000-000000000001',
   '11111111-1111-1111-1111-111111111111', 'a1111111-1111-1111-1111-111111111111', 'owner', 'Branch Owner'),
  ('e0000000-0000-0000-0000-000000000002', 'e1000000-0000-0000-0000-000000000002',
   '11111111-1111-1111-1111-111111111111', 'a1111111-1111-1111-1111-111111111111', 'manager', 'Branch Manager'),
  ('e0000000-0000-0000-0000-000000000003', 'e1000000-0000-0000-0000-000000000003',
   '11111111-1111-1111-1111-111111111111', 'a1111111-1111-1111-1111-111111111111', 'cashier', 'Branch Cashier'),
  ('e0000000-0000-0000-0000-000000000004', 'e1000000-0000-0000-0000-000000000004',
   '22222222-2222-2222-2222-222222222222', 'a2222222-2222-2222-2222-222222222222', 'owner', 'Other Owner')
on conflict (id) do nothing;

create or replace function pg_temp.as_user(p_auth uuid) returns void
language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_auth, 'role', 'authenticated')::text, false);
end
$$;

-- 1. Demo seed: do branches (0015 ne Gulshan add ki), code backfill hua
do $$
declare
  v_main text;
  v_second integer;
begin
  select code into v_main from public.branches where id = 'a1111111-1111-1111-1111-111111111111';
  if v_main is null or v_main = '' then raise exception 'main branch ka code backfill nahi hua'; end if;

  select count(*) into v_second from public.branches
  where tenant_id = '11111111-1111-1111-1111-111111111111' and is_active;
  if v_second <> 2 then raise exception 'demo tenant ke 2 active branches hone chahiye, mile %', v_second; end if;

  if not exists (
    select 1 from public.branches
    where id = 'a1111111-1111-1111-1111-111111111112'
      and code = 'GLN-02' and city = 'Karachi' and is_active
  ) then
    raise exception 'Gulshan branch theek seed nahi hui';
  end if;
end
$$;

-- 2. branch_create — happy path + list mein nazar aana
do $$
declare
  r jsonb;
  v_id uuid;
  v_token uuid;
begin
  r := public.branch_create(jsonb_build_object(
    'tenant_id', '11111111-1111-1111-1111-111111111111',
    'name', 'DHA Phase 6',
    'code', 'dha-06',
    'city', 'Karachi',
    'phone', '+923009998877'
  ));

  v_id := (r ->> 'out_branch_id')::uuid;
  if v_id is null then raise exception 'branch_create id wapas nahi ki'; end if;
  if (r ->> 'out_code') <> 'DHA-06' then raise exception 'code upper case hona chahiye, mila %', r ->> 'out_code'; end if;

  select public_token into v_token from public.branches where id = v_id;
  if v_token is null then raise exception 'nayi branch ko public_token nahi mila'; end if;

  if not exists (
    select 1 from jsonb_array_elements(public.branch_list('11111111-1111-1111-1111-111111111111')) e
    where (e ->> 'id')::uuid = v_id
  ) then
    raise exception 'branch_list nayi branch nahi dikha rahi';
  end if;
end
$$;

-- 3. branch_create — validation (duplicate code, chhota naam, ghalat phone, khaali code)
do $$
declare
  v_auto jsonb;
  v_count integer;
begin
  begin
    perform public.branch_create(jsonb_build_object(
      'tenant_id', '11111111-1111-1111-1111-111111111111',
      'name', 'Duplicate Code', 'code', 'GLN-02'));
    raise exception 'duplicate code accept ho gaya';
  exception when others then
    if position('pehle se mojood' in sqlerrm) = 0 then raise; end if;
  end;

  begin
    perform public.branch_create(jsonb_build_object(
      'tenant_id', '11111111-1111-1111-1111-111111111111',
      'name', 'X', 'code', 'XX-1'));
    raise exception '1 character ka naam accept ho gaya';
  exception when others then
    if position('2 se 80' in sqlerrm) = 0 then raise; end if;
  end;

  begin
    perform public.branch_create(jsonb_build_object(
      'tenant_id', '11111111-1111-1111-1111-111111111111',
      'name', 'Bad Phone', 'code', 'BAD-1', 'phone', 'hello'));
    raise exception 'ghalat phone accept ho gaya';
  exception when others then
    if position('phone' in sqlerrm) = 0 then raise; end if;
  end;

  begin
    perform public.branch_create(jsonb_build_object(
      'tenant_id', '11111111-1111-1111-1111-111111111111',
      'name', 'Bad Code', 'code', 'lower case'));
    raise exception 'ghalat code accept ho gaya';
  exception when others then
    if position('code' in sqlerrm) = 0 then raise; end if;
  end;

  -- code khaali ho to khud ban jata hai
  v_auto := public.branch_create(jsonb_build_object(
    'tenant_id', '11111111-1111-1111-1111-111111111111',
    'name', 'Auto Code Branch'));
  if coalesce(v_auto ->> 'out_code', '') = '' then
    raise exception 'khaali code par auto code nahi bana';
  end if;

  select count(*) into v_count from public.branches
  where tenant_id = '11111111-1111-1111-1111-111111111111';
  if v_count < 4 then raise exception 'branches count ghalat: %', v_count; end if;
end
$$;

-- 4. branch_update — rename, code change, deactivate guard
do $$
declare
  v_new uuid := 'a1111111-1111-1111-1111-111111111112';
  r jsonb;
  v_active integer;
begin
  r := public.branch_update(jsonb_build_object(
    'tenant_id', '11111111-1111-1111-1111-111111111111',
    'branch_id', v_new,
    'name', 'Gulshan-e-Iqbal',
    'city', 'Karachi'
  ));
  if (r ->> 'out_name') <> 'Gulshan-e-Iqbal' then raise exception 'rename nahi hua'; end if;

  -- sab branches band karne ki koshish — aakhri par exception
  perform public.branch_update(jsonb_build_object(
    'tenant_id', '11111111-1111-1111-1111-111111111111',
    'branch_id', v_new, 'is_active', false));

  select count(*) into v_active from public.branches
  where tenant_id = '11111111-1111-1111-1111-111111111111' and is_active;
  if v_active < 2 then raise exception 'ek branch band hui magar baqi active kam ho gayi: %', v_active; end if;

  -- ab sirf ek active branch chhor kar baqi band karein, phir aakhri par exception aana chahiye
  update public.branches set is_active = false
  where tenant_id = '11111111-1111-1111-1111-111111111111'
    and id not in ('a1111111-1111-1111-1111-111111111111');

  begin
    perform public.branch_update(jsonb_build_object(
      'tenant_id', '11111111-1111-1111-1111-111111111111',
      'branch_id', 'a1111111-1111-1111-1111-111111111111',
      'is_active', false));
    raise exception 'aakhri active branch band ho gayi';
  exception when others then
    if position('aakhri active branch' in sqlerrm) = 0 then raise; end if;
  end;

  -- wapas sirf demo ki do branches active karein (test 2/3 ki banayi hui band rehne dein)
  update public.branches set is_active = true
  where tenant_id = '11111111-1111-1111-1111-111111111111'
    and id in ('a1111111-1111-1111-1111-111111111111', 'a1111111-1111-1111-1111-111111111112');
end
$$;

-- 5. branch_assign_members — assignment + owner skip + cross-tenant reject
do $$
declare
  v_count integer;
begin
  v_count := public.branch_assign_members(
    '11111111-1111-1111-1111-111111111111',
    'a1111111-1111-1111-1111-111111111112',
    array[
      'e0000000-0000-0000-0000-000000000001'::uuid,  -- owner (skip)
      'e0000000-0000-0000-0000-000000000002'::uuid,  -- manager
      'e0000000-0000-0000-0000-000000000003'::uuid   -- cashier
    ]
  );
  if v_count <> 2 then raise exception 'owner skip ho kar 2 members banne chahiye, bane %', v_count; end if;

  if exists (select 1 from public.branch_members where profile_id = 'e0000000-0000-0000-0000-000000000001') then
    raise exception 'owner ko branch_members mein daal diya gaya';
  end if;

  begin
    perform public.branch_assign_members(
      '11111111-1111-1111-1111-111111111111',
      'a1111111-1111-1111-1111-111111111112',
      array['e0000000-0000-0000-0000-000000000004'::uuid]);
    raise exception 'doosre tenant ka profile assign ho gaya';
  exception when others then
    if position('tenant ka nahi' in sqlerrm) = 0 then raise; end if;
  end;
end
$$;

-- 6. auth_branch_ids() — owner sab, cashier sirf assigned
do $$
declare
  v_ids uuid[];
begin
  perform pg_temp.as_user('e1000000-0000-0000-0000-000000000001');
  v_ids := public.auth_branch_ids();
  if array_length(v_ids, 1) <> 2 then
    raise exception 'owner ko 2 active branches dikhni chahiye, mili %', array_length(v_ids, 1);
  end if;
  if not public.auth_can_branch('a1111111-1111-1111-1111-111111111112') then
    raise exception 'owner ko doosri branch ka access nahi mila';
  end if;

  perform pg_temp.as_user('e1000000-0000-0000-0000-000000000003');
  v_ids := public.auth_branch_ids();
  if array_length(v_ids, 1) <> 2 then
    raise exception 'assigned cashier ko 2 branches dikhni chahiye (home + assigned), mili %', array_length(v_ids, 1);
  end if;

  -- cashier ka doosri branch se assignment hata dein — phir sirf home branch
  delete from public.branch_members where profile_id = 'e0000000-0000-0000-0000-000000000003';
  v_ids := public.auth_branch_ids();
  if array_length(v_ids, 1) <> 1 then
    raise exception 'assignment hatne ke baad cashier ko 1 branch dikhni chahiye, mili %', array_length(v_ids, 1);
  end if;
  if public.auth_can_branch('a1111111-1111-1111-1111-111111111112') then
    raise exception 'cashier ko un-assigned branch ka access mila';
  end if;

  perform set_config('request.jwt.claims', '{}', false);
end
$$;

-- 7. branch_members RLS — sirf apni branch ka assignment, doosra tenant kuch na dekhe
set role authenticated;

select set_config('request.jwt.claims',
  '{"sub":"e1000000-0000-0000-0000-000000000003","role":"authenticated"}', false);
do $$
declare n integer;
begin
  -- cashier ko sirf apni row dikhni chahiye (ya koi nahi, agar assignment nahi)
  select count(*) into n from public.branch_members
  where profile_id <> 'e0000000-0000-0000-0000-000000000003';
  if n <> 0 then raise exception 'cashier ne doosre staff ke % assignment dekhe', n; end if;
end
$$;

select set_config('request.jwt.claims',
  '{"sub":"e1000000-0000-0000-0000-000000000001","role":"authenticated"}', false);
do $$
declare n integer;
begin
  select count(*) into n from public.branch_members
  where tenant_id <> '11111111-1111-1111-1111-111111111111';
  if n <> 0 then raise exception 'owner ne doosre tenant ke % assignment dekhe', n; end if;

  select count(*) into n from public.branch_members;
  if n < 1 then raise exception 'owner ko assignments dikhni chahiye, mili %', n; end if;
end
$$;

reset role;

-- 8. branch_overview — per branch numbers alag (aaj ki sales + period P&L)
do $$
declare
  v_order record;
  v_payload jsonb := jsonb_build_object(
    'tenant_id', '11111111-1111-1111-1111-111111111111',
    'branch_id', 'a1111111-1111-1111-1111-111111111111',
    'business_date', current_date,
    'client_order_id', gen_random_uuid(),
    'idempotency_key', 'branch-overview-1',
    'order_type', 'takeaway',
    'currency', 'PKR',
    'currency_exponent', 2,
    'tax_mode', 'inclusive',
    'subtotal_minor', 50000,
    'discount_minor', 0,
    'service_charge_minor', 0,
    'tax_minor', 0,
    'tip_minor', 0,
    'rounding_minor', 0,
    'total_minor', 50000,
    'tax_breakdown', '[]'::jsonb,
    'lines', jsonb_build_array(jsonb_build_object(
      'menu_item_id', 'cc000000-0000-0000-0000-000000000010',
      'name', 'Cola',
      'unit_price_minor', 25000,
      'quantity_milli', 2000,
      'gross_minor', 50000,
      'discount_minor', 0,
      'tax_rate_id', 'c1000000-0000-0000-0000-000000000001',
      'tax_name', 'GST 16%',
      'tax_rate_bps', 1600,
      'tax_inclusive', true,
      'tax_minor', 0,
      'total_minor', 50000,
      'modifiers', '[]'::jsonb
    ))
  );
  v_order_id uuid;
  r record;
  v_main_today bigint := 0;
  v_other_today bigint := -1;
begin
  select * into v_order from public.create_order(v_payload);
  v_order_id := v_order.order_id;
  if v_order_id is null then raise exception 'test order ban nahi paya'; end if;

  for r in
    select * from public.branch_overview(
      '11111111-1111-1111-1111-111111111111',
      current_date,
      current_date,
      current_date
    )
  loop
    if r.out_branch_id = 'a1111111-1111-1111-1111-111111111111' then
      v_main_today := r.out_today_sales_minor;
      if r.out_today_orders < 1 then raise exception 'main branch par aaj ka order count 0 hai'; end if;
      if r.out_staff_count < 1 then raise exception 'main branch par staff count 0 hai'; end if;
    elsif r.out_branch_id = 'a1111111-1111-1111-1111-111111111112' then
      v_other_today := r.out_today_sales_minor;
      if r.out_period_sales_minor <> 0 then
        raise exception 'doosri branch par sales 0 honi chahiye, mili %', r.out_period_sales_minor;
      end if;
    end if;
  end loop;

  if v_main_today <> 50000 then
    raise exception 'main branch ki aaj ki sales 50000 honi chahiye, mili %', v_main_today;
  end if;
  if v_other_today <> 0 then
    raise exception 'doosri branch ki aaj ki sales 0 honi chahiye, mili %', v_other_today;
  end if;
end
$$;

-- 9. Branch isolation: doosri branch ka kharcha main branch ke P&L mein nahi aata
do $$
declare
  v_before jsonb;
  v_after jsonb;
  v_before_profit bigint;
  v_after_profit bigint;
begin
  v_before := public.profit_and_loss('a1111111-1111-1111-1111-111111111111', current_date, current_date);

  perform public.expense_create(jsonb_build_object(
    'branch_id', 'a1111111-1111-1111-1111-111111111112',
    'category', 'utilities',
    'amount_minor', 999900,
    'spent_on', current_date,
    'paid_via', 'cash',
    'note', 'doosri branch ka bill'
  ));

  v_after := public.profit_and_loss('a1111111-1111-1111-1111-111111111111', current_date, current_date);

  v_before_profit := (v_before ->> 'net_profit_minor')::bigint;
  v_after_profit := (v_after ->> 'net_profit_minor')::bigint;

  if v_before_profit <> v_after_profit then
    raise exception 'doosri branch ka kharcha main branch ke net profit mein aa gaya (% -> %)', v_before_profit, v_after_profit;
  end if;
  if (v_after ->> 'expenses_minor')::bigint <> (v_before ->> 'expenses_minor')::bigint then
    raise exception 'doosri branch ka kharcha main branch ke expenses mein aa gaya';
  end if;
end
$$;

-- 10. Cross-tenant: doosre tenant ki branches list mein nahi aatin
do $$
declare
  n integer;
begin
  select count(*) into n
  from jsonb_array_elements(public.branch_list('22222222-2222-2222-2222-222222222222')) e
  where (e ->> 'id')::uuid in (
    'a1111111-1111-1111-1111-111111111111',
    'a1111111-1111-1111-1111-111111111112'
  );
  if n <> 0 then raise exception 'tenant B ko tenant A ki % branches dikhi', n; end if;

  select count(*) into n
  from jsonb_array_elements(public.branch_list('22222222-2222-2222-2222-222222222222')) e;
  if n <> 1 then raise exception 'tenant B ki 1 branch honi chahiye, mili %', n; end if;
end
$$;
