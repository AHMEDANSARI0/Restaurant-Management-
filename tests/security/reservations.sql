-- Phase 40 — reservations aur waiting list.
-- Run order: setup.sql -> 0001 .. 0025 -> this file.

do $$
declare
  v_table uuid;
  v_other uuid;
  v_tenant uuid := '11111111-1111-1111-1111-111111111111';
  v_branch uuid := 'a1111111-1111-1111-1111-111111111111';
  v_res jsonb;
  v_res2 jsonb;
  v_id uuid;
  v_status jsonb;
  v_wl jsonb;
  v_wl_status jsonb;
  v_public jsonb;
begin
  select id into v_table from public.dining_tables
  where tenant_id = v_tenant and branch_id = v_branch limit 1;

  if v_table is null then
    insert into public.dining_tables (tenant_id, branch_id, code, seats)
    values (v_tenant, v_branch, 'R1', 4) returning id into v_table;
  end if;

  insert into public.dining_tables (tenant_id, branch_id, code, seats)
  values (v_tenant, v_branch, 'R2', 2)
  on conflict (tenant_id, branch_id, code) do nothing;

  select id into v_other from public.dining_tables
  where tenant_id = v_tenant and branch_id = v_branch and code = 'R2';

  -- 1. booking banti hai
  v_res := public.reservation_create(jsonb_build_object(
    'tenant_id', v_tenant,
    'branch_id', v_branch,
    'customer_name', 'Ali Raza',
    'customer_phone', '03001234567',
    'party_size', 4,
    'reserved_for', (current_date + interval '20 hours'),
    'duration_minutes', 90,
    'table_id', v_table,
    'note', 'window seat'
  ));

  v_id := (v_res ->> 'id')::uuid;
  if v_id is null then raise exception 'reservation nahi bani'; end if;
  if length(v_res ->> 'token') <> 32 then raise exception 'token 32 hex nahi hai'; end if;

  -- 2. wahi table, wahi waqt — doosri booking mana
  begin
    perform public.reservation_create(jsonb_build_object(
      'tenant_id', v_tenant,
      'branch_id', v_branch,
      'customer_name', 'Bilal',
      'party_size', 2,
      'reserved_for', (current_date + interval '20 hours 30 minutes'),
      'duration_minutes', 90,
      'table_id', v_table
    ));
    raise exception 'takra hua booking qabool nahi hona chahiye';
  exception
    when unique_violation then null;
  end;

  -- 3. doosri table ya doosra waqt — theek
  v_res2 := public.reservation_create(jsonb_build_object(
    'tenant_id', v_tenant,
    'branch_id', v_branch,
    'customer_name', 'Bilal',
    'party_size', 2,
    'reserved_for', (current_date + interval '20 hours 30 minutes'),
    'duration_minutes', 60,
    'table_id', v_other
  ));
  if v_res2 ->> 'id' is null then raise exception 'doosri table par booking nahi bani'; end if;

  -- 4. table free check
  if public.reservation_table_free(v_tenant, v_table, (current_date + interval '20 hours'), 90) then
    raise exception 'reservation_table_free ne booked table khali batayi';
  end if;
  if not public.reservation_table_free(v_tenant, v_table, (current_date + interval '23 hours'), 60) then
    raise exception 'baad ka waqt khali hona chahiye';
  end if;

  -- 5. seat karna — table session khud khulti hai
  v_status := public.reservation_set_status(jsonb_build_object(
    'tenant_id', v_tenant, 'id', v_id, 'status', 'seated'
  ));

  if v_status ->> 'status' <> 'seated' then
    raise exception 'seated nahi hua: %', v_status ->> 'status';
  end if;
  if (v_status ->> 'table_session_id') is null then
    raise exception 'seated par table session nahi khuli';
  end if;

  if not exists (
    select 1 from public.table_sessions
    where id = (v_status ->> 'table_session_id')::uuid
      and status = 'open'
      and table_id = v_table
      and guest_count = 4
  ) then
    raise exception 'table session ghalat khuli';
  end if;

  -- 6. seated se wapas booked nahi
  begin
    perform public.reservation_set_status(jsonb_build_object(
      'tenant_id', v_tenant, 'id', v_id, 'status', 'no_show'
    ));
    raise exception 'seated se no_show nahi hona chahiye';
  exception
    when others then
      if position('already' in sqlerrm) = 0 and position('invalid' in sqlerrm) = 0 then raise; end if;
  end;

  -- 7. khatam
  v_status := public.reservation_set_status(jsonb_build_object(
    'tenant_id', v_tenant, 'id', v_id, 'status', 'completed'
  ));
  if v_status ->> 'status' <> 'completed' then raise exception 'completed nahi hua'; end if;

  -- band reservation ko chheda nahi ja sakta
  begin
    perform public.reservation_set_status(jsonb_build_object(
      'tenant_id', v_tenant, 'id', v_id, 'status', 'cancelled'
    ));
    raise exception 'band reservation badalni nahi chahiye';
  exception
    when others then
      if position('already' in sqlerrm) = 0 then raise; end if;
  end;

  -- 8. waiting list
  v_wl := public.waitlist_add(jsonb_build_object(
    'tenant_id', v_tenant,
    'branch_id', v_branch,
    'customer_name', 'Sara',
    'customer_phone', '03211234567',
    'party_size', 3,
    'quoted_minutes', 20
  ));

  if v_wl ->> 'id' is null then raise exception 'waitlist entry nahi bani'; end if;

  v_wl_status := public.waitlist_set_status(jsonb_build_object(
    'tenant_id', v_tenant, 'id', v_wl ->> 'id', 'status', 'called'
  ));
  if v_wl_status ->> 'status' <> 'called' then raise exception 'called nahi hua'; end if;

  if not exists (
    select 1 from public.waitlist_entries where id = (v_wl ->> 'id')::uuid and called_at is not null
  ) then
    raise exception 'called_at set nahi hua';
  end if;

  v_wl_status := public.waitlist_set_status(jsonb_build_object(
    'tenant_id', v_tenant, 'id', v_wl ->> 'id', 'status', 'seated'
  ));
  if v_wl_status ->> 'status' <> 'seated' then raise exception 'waitlist seated nahi hua'; end if;

  -- ghalat status
  begin
    perform public.waitlist_set_status(jsonb_build_object(
      'tenant_id', v_tenant, 'id', v_wl ->> 'id', 'status', 'dancing'
    ));
    raise exception 'ghalat waitlist status qabool nahi hona chahiye';
  exception
    when others then
      if position('invalid status' in sqlerrm) = 0 then raise; end if;
  end;

  -- 9. customer token se dekhe aur cancel kare
  v_public := public.reservation_by_token((v_res2 ->> 'token'));
  if v_public ->> 'customer_name' <> 'Bilal' then
    raise exception 'token se ghalat reservation mili';
  end if;
  if (v_public ->> 'table_code') <> 'R2' then
    raise exception 'token jawab mein table code ghalat: %', v_public ->> 'table_code';
  end if;

  if not public.reservation_cancel_by_token(v_res2 ->> 'token') then
    raise exception 'customer cancel nahi kar saka';
  end if;

  if public.reservation_cancel_by_token(v_res2 ->> 'token') then
    raise exception 'dobara cancel nahi hona chahiye';
  end if;

  if public.reservation_cancel_by_token(repeat('ff', 16)) then
    raise exception 'unknown token par cancel nahi hona chahiye';
  end if;
end
$$;
