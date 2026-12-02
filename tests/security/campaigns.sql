-- Phase 15: campaigns — audience preview, snapshot, consent, status, cancel, stats, RLS.
-- Run order: setup.sql -> 0001 .. 0017 -> this file (fresh database).

grant select, insert, update, delete on all tables in schema public to authenticated, anon;
grant execute on all functions in schema public to authenticated, anon;

insert into public.profiles (id, auth_user_id, tenant_id, branch_id, role, full_name)
values
  ('f0000000-0000-0000-0000-000000000001', 'f1000000-0000-0000-0000-000000000001',
   '11111111-1111-1111-1111-111111111111', 'a1111111-1111-1111-1111-111111111111', 'owner', 'Camp Owner'),
  ('f0000000-0000-0000-0000-000000000002', 'f1000000-0000-0000-0000-000000000002',
   '11111111-1111-1111-1111-111111111111', 'a1111111-1111-1111-1111-111111111111', 'cashier', 'Camp Cashier'),
  ('f0000000-0000-0000-0000-000000000003', 'f1000000-0000-0000-0000-000000000003',
   '22222222-2222-2222-2222-222222222222', 'a2222222-2222-2222-2222-222222222222', 'owner', 'Other Camp Owner')
on conflict (id) do nothing;

-- demo seed mein pehle se 3 customers hain — is liye har assertion baseline + delta par hai
drop table if exists pg_temp.camp_baseline;
create temp table camp_baseline as
select public.campaign_audience_counts('11111111-1111-1111-1111-111111111111') as j;
grant select on camp_baseline to authenticated, anon;

-- ---------- 0. customers (segments ke liye) ----------
insert into public.customers
  (id, tenant_id, phone, name, is_opted_in, orders_count, lifetime_spend_minor,
   first_order_at, last_order_at)
values
  ('e0000000-0000-0000-0000-000000000001', '11111111-1111-1111-1111-111111111111',
   '03001000001', 'Naya Ali', true, 1, 45000, now() - interval '2 days', now() - interval '2 days'),
  ('e0000000-0000-0000-0000-000000000002', '11111111-1111-1111-1111-111111111111',
   '03001000002', 'Repeat Bilal', true, 6, 500000, now() - interval '300 days', now() - interval '3 days'),
  ('e0000000-0000-0000-0000-000000000003', '11111111-1111-1111-1111-111111111111',
   '03001000003', 'Lapsed Sana', true, 4, 300000, now() - interval '200 days', now() - interval '45 days'),
  ('e0000000-0000-0000-0000-000000000004', '11111111-1111-1111-1111-111111111111',
   '03001000004', 'Gold Hamza', true, 12, 3000000, now() - interval '400 days', now() - interval '1 day'),
  ('e0000000-0000-0000-0000-000000000005', '11111111-1111-1111-1111-111111111111',
   '03001000005', 'NoConsent Zara', false, 2, 120000, now() - interval '60 days', now() - interval '5 days')
on conflict (tenant_id, phone) do nothing;

-- ---------- 1. audience counts ----------
do $$
declare
  j jsonb;
  b jsonb;
begin
  b := (select cb.j from pg_temp.camp_baseline cb);
  j := public.campaign_audience_counts('11111111-1111-1111-1111-111111111111');

  if (j -> 'all' ->> 'total')::int - (b -> 'all' ->> 'total')::int <> 5 then
    raise exception '5 naye customers count hone chahiye the, mile %',
      (j -> 'all' ->> 'total')::int - (b -> 'all' ->> 'total')::int;
  end if;
  if (j -> 'all' ->> 'opted_in')::int - (b -> 'all' ->> 'opted_in')::int <> 4 then
    raise exception '4 opted_in count hone chahiye the, mile %',
      (j -> 'all' ->> 'opted_in')::int - (b -> 'all' ->> 'opted_in')::int;
  end if;
  if (j -> 'new' ->> 'total')::int - (b -> 'new' ->> 'total')::int <> 1 then
    raise exception 'new segment mein 1 naya customer hona chahiye';
  end if;
  if (j -> 'lapsed' ->> 'total')::int - (b -> 'lapsed' ->> 'total')::int <> 1 then
    raise exception 'lapsed segment mein 1 hona chahiye';
  end if;
  if (j -> 'high_value' ->> 'total')::int - (b -> 'high_value' ->> 'total')::int <> 1 then
    raise exception 'high_value segment mein 1 hona chahiye';
  end if;
  if (j -> 'repeat' ->> 'total')::int - (b -> 'repeat' ->> 'total')::int <> 2 then
    raise exception 'repeat segment mein 2 hone chahiye the, mile %',
      (j -> 'repeat' ->> 'total')::int - (b -> 'repeat' ->> 'total')::int;
  end if;
  if (j -> 'repeat' ->> 'opted_in')::int - (b -> 'repeat' ->> 'opted_in')::int <> 1 then
    raise exception 'repeat opted_in mein 1 hona chahiye';
  end if;
end
$$;

-- ---------- 2. preview (kuch likhta nahi) ----------
do $$
declare
  j jsonb;
  b jsonb := (select cb.j from pg_temp.camp_baseline cb);
begin
  j := public.campaign_preview(jsonb_build_object(
    'tenant_id', '11111111-1111-1111-1111-111111111111',
    'audience', 'all',
    'only_opted_in', true
  ));
  if (j ->> 'out_total')::int <> (select (b -> 'all' ->> 'opted_in')::int) + 4 then
    raise exception 'preview total baseline+4 hona chahiye, mila %', j ->> 'out_total';
  end if;
  if jsonb_array_length(j -> 'out_sample') <> least((j ->> 'out_total')::int, 5) then
    raise exception 'sample mein % customers hone chahiye, mile %',
      least((j ->> 'out_total')::int, 5), jsonb_array_length(j -> 'out_sample');
  end if;

  j := public.campaign_preview(jsonb_build_object(
    'tenant_id', '11111111-1111-1111-1111-111111111111',
    'audience', 'repeat',
    'only_opted_in', false
  ));
  if (j ->> 'out_total')::int - (select (b -> 'repeat' ->> 'total')::int) <> 2 then
    raise exception 'repeat without consent mein 2 naye hone chahiye, mile %', j ->> 'out_total';
  end if;

  j := public.campaign_preview(jsonb_build_object(
    'tenant_id', '11111111-1111-1111-1111-111111111111',
    'audience', 'repeat',
    'only_opted_in', true
  ));
  if (j ->> 'out_total')::int - (select (b -> 'repeat' ->> 'opted_in')::int) <> 1 then
    raise exception 'repeat with consent mein 1 naya hona chahiye, mila %', j ->> 'out_total';
  end if;

  -- preview ne kuch insert nahi kiya
  if (select count(*) from public.campaigns) <> 0 then
    raise exception 'preview ne campaign bana di';
  end if;

  -- ghalat audience
  begin
    perform public.campaign_preview(jsonb_build_object(
      'tenant_id', '11111111-1111-1111-1111-111111111111', 'audience', 'vip'));
    raise exception 'ghalat audience accept ho gayi';
  exception when others then
    if position('audience' in sqlerrm) = 0 then raise; end if;
  end;
end
$$;

-- ---------- 3. create — validation ----------
do $$
begin
  begin
    perform public.campaign_create(jsonb_build_object(
      'tenant_id', '11111111-1111-1111-1111-111111111111', 'name', 'X', 'message', 'Biryani offer'));
    raise exception 'chhota naam accept ho gaya';
  exception when others then
    if position('naam' in sqlerrm) = 0 then raise; end if;
  end;

  begin
    perform public.campaign_create(jsonb_build_object(
      'tenant_id', '11111111-1111-1111-1111-111111111111', 'name', 'Eid Offer', 'message', '   '));
    raise exception 'khali message accept ho gaya';
  exception when others then
    if position('message' in sqlerrm) = 0 then raise; end if;
  end;

  begin
    perform public.campaign_create(jsonb_build_object(
      'tenant_id', '11111111-1111-1111-1111-111111111111', 'name', 'Eid Offer',
      'message', 'Biryani offer', 'channel', 'email'));
    raise exception 'ghalat channel accept ho gaya';
  exception when others then
    if position('channel' in sqlerrm) = 0 then raise; end if;
  end;

  -- doosre tenant ki branch reject
  begin
    perform public.campaign_create(jsonb_build_object(
      'tenant_id', '11111111-1111-1111-1111-111111111111', 'name', 'Eid Offer',
      'message', 'Biryani offer', 'branch_id', 'a2222222-2222-2222-2222-222222222222'));
    raise exception 'doosre tenant ki branch accept ho gayi';
  exception when others then
    if position('branch' in sqlerrm) = 0 then raise; end if;
  end;

  if (select count(*) from public.campaigns) <> 0 then
    raise exception 'ghalat input se campaign ban gayi';
  end if;
end
$$;

-- ---------- 4. create happy path + snapshot ----------
do $$
declare
  j jsonb;
  b jsonb := (select cb.j from pg_temp.camp_baseline cb);
  v_campaign uuid;
  v_count integer;
begin
  j := public.campaign_create(jsonb_build_object(
    'tenant_id', '11111111-1111-1111-1111-111111111111',
    'branch_id', 'a1111111-1111-1111-1111-111111111111',
    'name', 'Eid Mubarak Offer',
    'channel', 'whatsapp',
    'locale', 'ur',
    'audience', 'all',
    'only_opted_in', true,
    'message', 'Assalam-o-Alaikum {name}! Aaj 20% chhoot — code EID20.',
    'created_by', 'f0000000-0000-0000-0000-000000000001'
  ));

  v_campaign := (j ->> 'out_campaign_id')::uuid;
  if v_campaign is null then raise exception 'campaign id nahi mili'; end if;
  if (j ->> 'out_total_recipients')::int
      <> (select (b -> 'all' ->> 'opted_in')::int) + 4 then
    raise exception 'recipients baseline+4 hone chahiye the, mile %', j ->> 'out_total_recipients';
  end if;
  if (j ->> 'out_skipped_no_consent')::int
      <> ((b -> 'all' ->> 'total')::int - (b -> 'all' ->> 'opted_in')::int) + 1 then
    raise exception 'no-consent skip count ghalat hai, mila %', j ->> 'out_skipped_no_consent';
  end if;

  select count(*) into v_count from public.campaign_recipients where campaign_id = v_campaign;
  if v_count <> (select (b -> 'all' ->> 'opted_in')::int) + 4 then
    raise exception 'snapshot mein baseline+4 rows honi chahiye, mili %', v_count;
  end if;

  if (select total_recipients from public.campaigns where id = v_campaign) <> v_count then
    raise exception 'campaign ka total_recipients update nahi hua';
  end if;
  if (select status from public.campaigns where id = v_campaign) <> 'draft' then
    raise exception 'nayi campaign draft honi chahiye';
  end if;

  -- consent wala customer snapshot mein nahi
  if exists (
    select 1 from public.campaign_recipients
    where campaign_id = v_campaign and phone = '03001000005'
  ) then
    raise exception 'no-consent customer snapshot mein aa gaya';
  end if;

  -- snapshot fix hai: naya customer add karne par campaign nahi badalti
  insert into public.customers (tenant_id, phone, name, is_opted_in, orders_count, lifetime_spend_minor)
  values ('11111111-1111-1111-1111-111111111111', '03001000009', 'Late Customer', true, 3, 90000)
  on conflict (tenant_id, phone) do nothing;

  if (select count(*) from public.campaign_recipients where campaign_id = v_campaign) <> v_count then
    raise exception 'snapshot baad mein badal gaya';
  end if;
end
$$;

-- ---------- 5. queue (notifications outbox par) + mark + stats ----------
do $$
declare
  v_campaign uuid;
  v_recipient uuid;
  v_phone text;
  v_note uuid;
  j jsonb;
begin
  select id into v_campaign from public.campaigns where name = 'Eid Mubarak Offer';
  select id, phone into v_recipient, v_phone
  from public.campaign_recipients where campaign_id = v_campaign order by phone limit 1;

  begin
    perform public.campaign_mark_recipient(v_recipient, 'bogus');
    raise exception 'ghalat recipient status accept ho gaya';
  exception when others then
    if position('status' in sqlerrm) = 0 then raise; end if;
  end;

  -- har recipient ke liye notification row (Phase 12 outbox)
  j := public.notification_enqueue(jsonb_build_object(
    'tenant_id', '11111111-1111-1111-1111-111111111111',
    'branch_id', 'a1111111-1111-1111-1111-111111111111',
    'event', 'campaign',
    'channel', 'whatsapp',
    'recipients', jsonb_build_array(v_phone),
    'body', 'Assalam-o-Alaikum! Aaj 20% chhoot — code EID20.',
    'locale', 'ur',
    'dedupe_key', 'campaign:' || v_campaign::text || ':' || v_phone
  ));
  v_note := (j ->> 'out_notification_id')::uuid;
  if v_note is null then raise exception 'campaign notification queue nahi hui'; end if;

  -- doosri dafa wahi dedupe key → duplicate
  j := public.notification_enqueue(jsonb_build_object(
    'tenant_id', '11111111-1111-1111-1111-111111111111',
    'event', 'campaign',
    'channel', 'whatsapp',
    'recipients', jsonb_build_array(v_phone),
    'body', 'Assalam-o-Alaikum! Aaj 20% chhoot — code EID20.',
    'dedupe_key', 'campaign:' || v_campaign::text || ':' || v_phone
  ));
  if (j ->> 'out_duplicate')::boolean is not true then
    raise exception 'campaign dedupe kaam nahi kar rahi';
  end if;

  perform public.campaign_mark_recipient(v_recipient, 'sent', v_note);
  perform public.campaign_set_status(v_campaign, 'sending');

  j := public.campaign_stats(v_campaign);
  if (j ->> 'total')::int <> (select total_recipients from public.campaigns where id = v_campaign) then
    raise exception 'stats total campaign ke total_recipients ke barabar hona chahiye';
  end if;
  if (j ->> 'sent')::int <> 1 then raise exception 'stats sent 1 hona chahiye, mila %', j ->> 'sent'; end if;
  if (j ->> 'pending')::int <> (j ->> 'total')::int - 1 then
    raise exception 'stats pending total-1 hone chahiye, mile %', j ->> 'pending';
  end if;
  if (j ->> 'queued_messages')::int <> 1 then
    raise exception 'queued_messages 1 hona chahiye (jis recipient ko outbox mein daala), mila %',
      j ->> 'queued_messages';
  end if;
end
$$;

-- ---------- 6. cancel ----------
do $$
declare
  v_campaign uuid;
  v_phone text;
  j jsonb;
begin
  select id into v_campaign from public.campaigns where name = 'Eid Mubarak Offer';
  select phone into v_phone from public.campaign_recipients
  where campaign_id = v_campaign and status = 'pending' order by phone limit 1;

  perform public.notification_enqueue(jsonb_build_object(
    'tenant_id', '11111111-1111-1111-1111-111111111111',
    'event', 'campaign',
    'channel', 'whatsapp',
    'recipients', jsonb_build_array(v_phone),
    'body', 'pending campaign message',
    'dedupe_key', 'campaign:' || v_campaign::text || ':' || v_phone
  ));

  j := public.campaign_cancel(v_campaign);
  if (j ->> 'out_skipped_recipients')::int
      <> (select total_recipients - 1 from public.campaigns where id = v_campaign) then
    raise exception 'cancel par baqi sab recipients skip hone chahiye the, mile %', j ->> 'out_skipped_recipients';
  end if;
  -- block 5 wali notification bhi ab tak pending hai (dispatch nahi hua) — dono skip honi chahiye
  if (j ->> 'out_cancelled_notifications')::int <> 2 then
    raise exception 'cancel par 2 pending notifications skip honi chahiye thin, mili %',
      j ->> 'out_cancelled_notifications';
  end if;

  if (select status from public.campaigns where id = v_campaign) <> 'cancelled' then
    raise exception 'campaign cancelled status mein nahi aayi';
  end if;
  if (select count(*) from public.campaign_recipients where campaign_id = v_campaign and status = 'pending') <> 0 then
    raise exception 'cancel ke baad pending recipients baaqi hain';
  end if;
  if (select count(*) from public.notifications
      where event = 'campaign' and status = 'pending'
        and dedupe_key like 'campaign:' || v_campaign::text || ':%') <> 0 then
    raise exception 'cancel ke baad pending campaign notifications baaqi hain';
  end if;

  -- dobara cancel → kuch nahi
  j := public.campaign_cancel(v_campaign);
  if (j ->> 'out_skipped_recipients')::int <> 0 then
    raise exception 'dobara cancel par kuch skip hua';
  end if;

  -- cancelled campaign ka status badalne ki koshish
  begin
    perform public.campaign_set_status(v_campaign, 'queued');
    raise exception 'cancelled campaign ka status badal gaya';
  exception when others then
    if position('cancelled' in sqlerrm) = 0 then raise; end if;
  end;
end
$$;

-- ---------- 7. scheduled campaign + due list ----------
do $$
declare
  j jsonb;
  v_campaign uuid;
  v_found integer;
begin
  j := public.campaign_create(jsonb_build_object(
    'tenant_id', '11111111-1111-1111-1111-111111111111',
    'name', 'Friday Special',
    'channel', 'sms',
    'audience', 'lapsed',
    'only_opted_in', true,
    'message', 'Wapas aayen — Friday ko 15% chhoot.',
    'scheduled_for', (now() + interval '1 hour')::text
  ));
  v_campaign := (j ->> 'out_campaign_id')::uuid;

  if (select status from public.campaigns where id = v_campaign) <> 'queued' then
    raise exception 'future schedule par campaign queued honi chahiye';
  end if;

  select count(*) into v_found from public.campaign_due(5);
  if v_found <> 0 then raise exception 'future campaign due list mein nahi honi chahiye'; end if;

  -- waqt guzar gaya
  update public.campaigns set scheduled_for = now() - interval '1 minute' where id = v_campaign;

  select count(*) into v_found from public.campaign_due(5) where out_campaign_id = v_campaign;
  if v_found <> 1 then raise exception 'due campaign list mein nahi aayi'; end if;

  -- sent campaign ka status wapas nahi
  perform public.campaign_set_status(v_campaign, 'sent');
  begin
    perform public.campaign_set_status(v_campaign, 'draft');
    raise exception 'sent campaign ka status wapas ho gaya';
  exception when others then
    if position('sent' in sqlerrm) = 0 then raise; end if;
  end;

  -- ghalat status
  begin
    perform public.campaign_set_status(v_campaign, 'archived');
    raise exception 'ghalat status accept ho gaya';
  exception when others then
    if position('status' in sqlerrm) = 0 then raise; end if;
  end;
end
$$;

-- ---------- 8. RLS ----------
set role authenticated;

select set_config('request.jwt.claims',
  '{"sub":"f1000000-0000-0000-0000-000000000001","role":"authenticated"}', false);
do $$
declare n integer;
begin
  select count(*) into n from public.campaigns;
  if n < 2 then raise exception 'owner ko apne tenant ki campaigns dikhni chahiye, mili %', n; end if;

  select count(*) into n from public.campaign_recipients;
  if n < 4 then raise exception 'owner ko recipients dikhne chahiye, mile %', n; end if;
end
$$;

select set_config('request.jwt.claims',
  '{"sub":"f1000000-0000-0000-0000-000000000002","role":"authenticated"}', false);
do $$
declare n integer;
begin
  select count(*) into n from public.campaigns;
  if n < 2 then raise exception 'cashier ko campaigns parhne ki ijazat honi chahiye'; end if;

  -- client direct insert nahi
  begin
    insert into public.campaigns (tenant_id, name, message)
    values ('11111111-1111-1111-1111-111111111111', 'Client Campaign', 'hello');
    raise exception 'client ne seedha campaign insert kar di';
  exception when insufficient_privilege then null;
  end;

  -- cashier campaign update nahi kar sakta
  begin
    update public.campaigns set name = 'Hacked'
    where tenant_id = '11111111-1111-1111-1111-111111111111';
    if found then raise exception 'cashier ne campaign update kar di'; end if;
  exception when insufficient_privilege then null;
  end;
end
$$;

-- ---------- 9. cross-tenant isolation ----------
select set_config('request.jwt.claims',
  '{"sub":"f1000000-0000-0000-0000-000000000003","role":"authenticated"}', false);
do $$
declare n integer;
begin
  select count(*) into n from public.campaigns
  where tenant_id = '11111111-1111-1111-1111-111111111111';
  if n <> 0 then raise exception 'doosre tenant ki campaigns nazar aa gayin'; end if;

  select count(*) into n from public.campaign_recipients;
  if n <> 0 then raise exception 'doosre tenant ke recipients nazar aa gaye'; end if;
end
$$;
reset role;
