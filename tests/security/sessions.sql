-- Phase 38 — table session, guest session, service requests.
-- Run order: setup.sql -> 0001 .. 0023 -> this file.

do $$
declare
  v_table uuid;
  v_session uuid;
  v_json jsonb;
  v_token text;
  v_check jsonb;
  v_closed integer;
  v_request uuid;
  v_second uuid;
begin
  select id into v_table from public.dining_tables
  where tenant_id = '11111111-1111-1111-1111-111111111111'
    and branch_id = 'a1111111-1111-1111-1111-111111111111'
  limit 1;

  if v_table is null then
    insert into public.dining_tables (tenant_id, branch_id, code, seats)
    values ('11111111-1111-1111-1111-111111111111', 'a1111111-1111-1111-1111-111111111111', 'S1', 4)
    returning id into v_table;
  end if;

  -- 1. session khulti hai
  v_session := public.table_session_open(jsonb_build_object(
    'tenant_id', '11111111-1111-1111-1111-111111111111',
    'branch_id', 'a1111111-1111-1111-1111-111111111111',
    'table_id', v_table,
    'guest_count', 3,
    'idle_minutes', 60
  ));

  if v_session is null then raise exception 'session nahi khuli'; end if;

  -- 2. dobara open karne par wahi session (aik hi khuli rehti hai)
  v_second := public.table_session_open(jsonb_build_object(
    'tenant_id', '11111111-1111-1111-1111-111111111111',
    'branch_id', 'a1111111-1111-1111-1111-111111111111',
    'table_id', v_table,
    'guest_count', 2
  ));

  if v_second <> v_session then raise exception 'aik table par do khuli sessions ban gayin'; end if;

  -- 3. guest join — Guest 1
  v_json := public.guest_session_join(jsonb_build_object(
    'table_session_id', v_session,
    'device_hash', 'device-a'
  ));
  if v_json ->> 'label' <> 'Guest 1' then
    raise exception 'pehla guest Guest 1 hona chahiye, mila %', v_json ->> 'label';
  end if;
  v_token := v_json ->> 'token';

  -- 4. wahi device dobara — wahi guest (naya label nahi)
  v_json := public.guest_session_join(jsonb_build_object(
    'table_session_id', v_session,
    'device_hash', 'device-a'
  ));
  if v_json ->> 'label' <> 'Guest 1' then
    raise exception 'wahi device naya guest ban gaya: %', v_json ->> 'label';
  end if;

  -- 5. doosra device — Guest 2
  v_json := public.guest_session_join(jsonb_build_object(
    'table_session_id', v_session,
    'device_hash', 'device-b'
  ));
  if v_json ->> 'label' <> 'Guest 2' then
    raise exception 'doosra guest Guest 2 hona chahiye, mila %', v_json ->> 'label';
  end if;

  -- 6. token check — session khuli hai
  v_check := public.guest_session_check(v_token);
  if not (v_check ->> 'session_open')::boolean then
    raise exception 'khuli session ka token band bataya';
  end if;
  if (v_check ->> 'table_id')::uuid <> v_table then
    raise exception 'token ghalat table par';
  end if;

  -- 7. ghalat token — kuch nahi milta
  if public.guest_session_check(repeat('ff', 16)) is not null then
    raise exception 'unknown token par row mil gayi';
  end if;

  -- 8. service request + 2 minute ke andar dobara nahi
  v_request := public.service_request_create(jsonb_build_object(
    'tenant_id', '11111111-1111-1111-1111-111111111111',
    'table_id', v_table,
    'table_session_id', v_session,
    'kind', 'water'
  ));
  if v_request is null then raise exception 'service request nahi bani'; end if;

  if public.service_request_create(jsonb_build_object(
    'tenant_id', '11111111-1111-1111-1111-111111111111',
    'table_id', v_table,
    'kind', 'water'
  )) is not null then
    raise exception 'duplicate service request bani';
  end if;

  if not public.service_request_resolve(jsonb_build_object(
    'tenant_id', '11111111-1111-1111-1111-111111111111',
    'id', v_request
  )) then
    raise exception 'service request resolve nahi hui';
  end if;

  -- ghalat kind
  begin
    perform public.service_request_create(jsonb_build_object(
      'tenant_id', '11111111-1111-1111-1111-111111111111',
      'table_id', v_table,
      'kind', 'pizza'
    ));
    raise exception 'ghalat kind qabool nahi honi chahiye';
  exception
    when others then
      if position('invalid kind' in sqlerrm) = 0 then raise; end if;
  end;

  -- 9. session band — guest token bhi dead
  v_closed := public.table_session_close(jsonb_build_object(
    'tenant_id', '11111111-1111-1111-1111-111111111111',
    'table_id', v_table,
    'reason', 'paid'
  ));
  if v_closed < 1 then raise exception 'session band nahi hui'; end if;

  v_check := public.guest_session_check(v_token);
  if (v_check ->> 'session_open')::boolean then
    raise exception 'band session ka token abhi bhi chal raha hai';
  end if;

  -- band session mein join namumkin
  begin
    perform public.guest_session_join(jsonb_build_object(
      'table_session_id', v_session,
      'device_hash', 'device-c'
    ));
    raise exception 'band session mein join qabool nahi hona chahiye';
  exception
    when others then
      if position('session closed' in sqlerrm) = 0 then raise; end if;
  end;

  -- 10. ghalat reason
  begin
    perform public.table_session_close(jsonb_build_object(
      'tenant_id', '11111111-1111-1111-1111-111111111111',
      'table_id', v_table,
      'reason', 'mood'
    ));
    raise exception 'ghalat reason qabool nahi hona chahiye';
  exception
    when others then
      if position('invalid reason' in sqlerrm) = 0 then raise; end if;
  end;

  -- 11. idle sweep — expires_at guzar jaye to khud band
  v_session := public.table_session_open(jsonb_build_object(
    'tenant_id', '11111111-1111-1111-1111-111111111111',
    'branch_id', 'a1111111-1111-1111-1111-111111111111',
    'table_id', v_table,
    'idle_minutes', 15
  ));

  update public.table_sessions set expires_at = now() - interval '1 minute' where id = v_session;

  if public.table_session_sweep(jsonb_build_object(
    'tenant_id', '11111111-1111-1111-1111-111111111111'
  )) < 1 then
    raise exception 'idle session sweep nahi hui';
  end if;

  if exists (select 1 from public.table_sessions where id = v_session and status = 'open') then
    raise exception 'idle session khuli reh gayi';
  end if;

  -- 12. order par session + confirmation bandha ja sakta hai
  v_session := public.table_session_open(jsonb_build_object(
    'tenant_id', '11111111-1111-1111-1111-111111111111',
    'branch_id', 'a1111111-1111-1111-1111-111111111111',
    'table_id', v_table,
    'idle_minutes', 60
  ));

  update public.table_sessions set status = 'closed', close_reason = 'staff' where id = v_session;
end
$$;
