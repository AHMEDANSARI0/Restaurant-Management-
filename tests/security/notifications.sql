-- Phase 12: notifications (settings, outbox queue, dedupe, dispatch state, stats, RLS).
-- Run order: setup.sql -> 0001 .. 0016 -> this file (fresh database).

grant select, insert, update, delete on all tables in schema public to authenticated, anon;
grant execute on all functions in schema public to authenticated, anon;

insert into public.profiles (id, auth_user_id, tenant_id, branch_id, role, full_name)
values
  ('f0000000-0000-0000-0000-000000000001', 'f1000000-0000-0000-0000-000000000001',
   '11111111-1111-1111-1111-111111111111', 'a1111111-1111-1111-1111-111111111111', 'owner', 'Notif Owner'),
  ('f0000000-0000-0000-0000-000000000002', 'f1000000-0000-0000-0000-000000000002',
   '11111111-1111-1111-1111-111111111111', 'a1111111-1111-1111-1111-111111111111', 'cashier', 'Notif Cashier'),
  ('f0000000-0000-0000-0000-000000000003', 'f1000000-0000-0000-0000-000000000003',
   '22222222-2222-2222-2222-222222222222', 'a2222222-2222-2222-2222-222222222222', 'owner', 'Other Notif Owner')
on conflict (id) do nothing;

-- 1. Settings save + defaults
do $$
declare
  r jsonb;
  v_row public.notification_settings;
begin
  r := public.notification_settings_save(jsonb_build_object(
    'tenant_id', '11111111-1111-1111-1111-111111111111',
    'whatsapp_enabled', true,
    'sms_enabled', false,
    'owner_whatsapp', '03001234567',
    'manager_whatsapp', '03007654321',
    'owner_sms', null,
    'alert_on_order', true,
    'alert_on_ready', false,
    'alert_on_low_stock', true,
    'alert_on_refund', true,
    'daily_summary', true,
    'daily_summary_time', '22:30',
    'locale', 'ur'
  ));

  if (r ->> 'out_whatsapp_enabled')::boolean is not true then
    raise exception 'whatsapp_enabled true hona chahiye tha';
  end if;
  if (r ->> 'out_daily_summary_time') <> '22:30' then
    raise exception 'summary time 22:30 hona chahiye, mila %', r ->> 'out_daily_summary_time';
  end if;
  if (r ->> 'out_locale') <> 'ur' then raise exception 'locale ur hona chahiye'; end if;

  select * into v_row from public.notification_settings
  where tenant_id = '11111111-1111-1111-1111-111111111111';
  if v_row.owner_whatsapp <> '03001234567' then raise exception 'owner_whatsapp save nahi hua'; end if;

  -- doosri dafa save karne par update ho, duplicate row na bane
  perform public.notification_settings_save(jsonb_build_object(
    'tenant_id', '11111111-1111-1111-1111-111111111111',
    'whatsapp_enabled', true,
    'owner_whatsapp', '03009999999',
    'locale', 'en'
  ));

  if (select count(*) from public.notification_settings
      where tenant_id = '11111111-1111-1111-1111-111111111111') <> 1 then
    raise exception 'settings ki ek hi row honi chahiye';
  end if;
  if (select owner_whatsapp from public.notification_settings
      where tenant_id = '11111111-1111-1111-1111-111111111111') <> '03009999999' then
    raise exception 'settings update nahi hui';
  end if;

  -- ghalat locale reject
  begin
    perform public.notification_settings_save(jsonb_build_object(
      'tenant_id', '11111111-1111-1111-1111-111111111111', 'locale', 'fr'));
    raise exception 'ghalat locale accept ho gayi';
  exception when others then
    if position('locale' in sqlerrm) = 0 then raise; end if;
  end;
end
$$;

-- 2. Enqueue happy path
do $$
declare
  r jsonb;
  v_id uuid;
begin
  r := public.notification_enqueue(jsonb_build_object(
    'tenant_id', '11111111-1111-1111-1111-111111111111',
    'branch_id', 'a1111111-1111-1111-1111-111111111111',
    'event', 'order_created',
    'channel', 'whatsapp',
    'recipients', jsonb_build_array('03001234567'),
    'body', 'Naya order #42 — Rs 1,250',
    'locale', 'en',
    'dedupe_key', 'order_created:test-42'
  ));

  v_id := (r ->> 'out_notification_id')::uuid;
  if v_id is null then raise exception 'enqueue id wapas nahi ki'; end if;
  if (r ->> 'out_duplicate')::boolean then raise exception 'pehla enqueue duplicate nahi hona chahiye'; end if;

  if not exists (
    select 1 from public.notifications
    where id = v_id and status = 'pending' and attempts = 0
      and channel = 'whatsapp' and event = 'order_created'
  ) then
    raise exception 'notification row theek save nahi hui';
  end if;
end
$$;

-- 3. Dedupe: same key dobara enqueue ho to nayi row nahi banti
do $$
declare
  r jsonb;
  v_count integer;
begin
  r := public.notification_enqueue(jsonb_build_object(
    'tenant_id', '11111111-1111-1111-1111-111111111111',
    'event', 'order_created',
    'channel', 'whatsapp',
    'recipients', jsonb_build_array('03001234567'),
    'body', 'Naya order #42 — Rs 1,250 (dobara)',
    'dedupe_key', 'order_created:test-42'
  ));

  if not (r ->> 'out_duplicate')::boolean then
    raise exception 'duplicate email detect nahi hua';
  end if;

  select count(*) into v_count from public.notifications
  where tenant_id = '11111111-1111-1111-1111-111111111111'
    and dedupe_key = 'order_created:test-42';
  if v_count <> 1 then raise exception 'dedupe ke baad % rows hain', v_count; end if;
end
$$;

-- 4. Validation: ghalat channel / event / khali body / doosre tenant ki branch
do $$
begin
  begin
    perform public.notification_enqueue(jsonb_build_object(
      'tenant_id', '11111111-1111-1111-1111-111111111111',
      'event', 'order_created', 'channel', 'telegram', 'body', 'x'));
    raise exception 'ghalat channel accept ho gaya';
  exception when others then
    if position('channel' in sqlerrm) = 0 then raise; end if;
  end;

  begin
    perform public.notification_enqueue(jsonb_build_object(
      'tenant_id', '11111111-1111-1111-1111-111111111111',
      'event', 'spam_everyone', 'channel', 'sms', 'body', 'x'));
    raise exception 'ghalat event accept ho gaya';
  exception when check_violation then null;
  end;

  begin
    perform public.notification_enqueue(jsonb_build_object(
      'tenant_id', '11111111-1111-1111-1111-111111111111',
      'event', 'test', 'channel', 'sms', 'body', '   '));
    raise exception 'khali body accept ho gayi';
  exception when others then
    if position('body' in sqlerrm) = 0 then raise; end if;
  end;

  begin
    perform public.notification_enqueue(jsonb_build_object(
      'tenant_id', '11111111-1111-1111-1111-111111111111',
      'branch_id', 'a2222222-2222-2222-2222-222222222222',
      'event', 'test', 'channel', 'sms', 'body', 'cross tenant'));
    raise exception 'doosre tenant ki branch accept ho gayi';
  exception when others then
    if position('branch' in sqlerrm) = 0 then raise; end if;
  end;
end
$$;

-- 5. Pending queue + mark sent / failed / retry
do $$
declare
  r jsonb;
  v_id uuid;
  v_row record;
  v_found boolean := false;
begin
  r := public.notification_enqueue(jsonb_build_object(
    'tenant_id', '11111111-1111-1111-1111-111111111111',
    'event', 'test', 'channel', 'sms',
    'recipients', jsonb_build_array('03001234567'),
    'body', 'test message'
  ));
  v_id := (r ->> 'out_notification_id')::uuid;

  for v_row in select * from public.notification_pending(100) loop
    if v_row.out_id = v_id then v_found := true; end if;
  end loop;
  if not v_found then raise exception 'pending queue mein notification nahi mili'; end if;

  if not public.notification_mark(v_id, 'sent', 'log', 'ref-1', null) then
    raise exception 'mark sent false wapas aya';
  end if;

  if not exists (
    select 1 from public.notifications
    where id = v_id and status = 'sent' and attempts = 1
      and provider = 'log' and provider_ref = 'ref-1' and sent_at is not null
  ) then
    raise exception 'sent state theek save nahi hui';
  end if;

  -- sent row pending queue mein dobara nahi aati
  for v_row in select * from public.notification_pending(100) loop
    if v_row.out_id = v_id then raise exception 'sent notification dobara pending hai'; end if;
  end loop;

  -- retry se wapas pending
  if not public.notification_retry(v_id) then raise exception 'retry false wapas aya'; end if;
  if not exists (select 1 from public.notifications where id = v_id and status = 'pending') then
    raise exception 'retry ke baad pending nahi hui';
  end if;

  -- failed mark + error message save
  perform public.notification_mark(v_id, 'failed', 'whatsapp', null, 'graph api 131047: invalid number');
  if not exists (
    select 1 from public.notifications
    where id = v_id and status = 'failed' and attempts = 2
      and last_error like '%invalid number%'
  ) then
    raise exception 'failed state theek save nahi hui';
  end if;

  begin
    perform public.notification_mark(v_id, 'weird');
    raise exception 'ghalat status accept ho gaya';
  exception when others then
    if position('status' in sqlerrm) = 0 then raise; end if;
  end;
end
$$;

-- 6. Stats
do $$
declare
  j jsonb;
begin
  j := public.notification_stats('11111111-1111-1111-1111-111111111111', current_date, current_date);

  if (j ->> 'total')::int < 2 then raise exception 'total 2 se kam hai: %', j ->> 'total'; end if;
  if (j ->> 'pending')::int < 1 then raise exception 'pending count ghalat: %', j ->> 'pending'; end if;
  if (j ->> 'failed')::int < 1 then raise exception 'failed count ghalat: %', j ->> 'failed'; end if;

  -- doosre tenant ka data na aaye
  j := public.notification_stats('22222222-2222-2222-2222-222222222222', current_date, current_date);
  if (j ->> 'total')::int <> 0 then raise exception 'doosre tenant ka data stats mein aa gaya'; end if;
end
$$;

-- 7. RLS: owner apne tenant ki notifications dekhe, cashier bhi (read), doosra tenant kuch na dekhe
insert into public.notifications (tenant_id, event, channel, body, status)
values ('22222222-2222-2222-2222-222222222222', 'test', 'sms', 'tenant B ka message', 'pending');

set role authenticated;

select set_config('request.jwt.claims',
  '{"sub":"f1000000-0000-0000-0000-000000000001","role":"authenticated"}', false);
do $$
declare n integer;
begin
  select count(*) into n from public.notifications
  where tenant_id <> '11111111-1111-1111-1111-111111111111';
  if n <> 0 then raise exception 'owner ne doosre tenant ki % notifications dekhi', n; end if;

  select count(*) into n from public.notifications;
  if n < 2 then raise exception 'owner ko apni notifications dikhni chahiye, mili %', n; end if;
end
$$;

select set_config('request.jwt.claims',
  '{"sub":"f1000000-0000-0000-0000-000000000002","role":"authenticated"}', false);
do $$
declare n integer;
begin
  select count(*) into n from public.notifications;
  if n < 2 then raise exception 'cashier ko apne tenant ki notifications dikhni chahiye'; end if;
end
$$;

-- client direct insert nahi kar sakta (policy nahi hai)
do $$
begin
  begin
    insert into public.notifications (tenant_id, event, channel, body)
    values ('11111111-1111-1111-1111-111111111111', 'test', 'sms', 'client insert');
    raise exception 'client ne seedha insert kar diya';
  exception when insufficient_privilege then null;
  end;
end
$$;

-- cashier settings update nahi kar sakta
do $$
begin
  begin
    update public.notification_settings set whatsapp_enabled = true
    where tenant_id = '11111111-1111-1111-1111-111111111111';
    if found then raise exception 'cashier ne settings update kar di'; end if;
  exception when insufficient_privilege then null;
  end;
end
$$;

reset role;

-- 8. Cross-tenant isolation: tenant B ki row tenant A ke stats mein nahi
do $$
declare j jsonb;
begin
  j := public.notification_stats('11111111-1111-1111-1111-111111111111', current_date, current_date);
  if (j ->> 'total')::int > (select count(*) from public.notifications
      where tenant_id = '11111111-1111-1111-1111-111111111111') then
    raise exception 'stats mein extra rows aa gayi';
  end if;
end
$$;
