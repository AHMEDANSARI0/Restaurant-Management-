-- Phase 47.3 — ticket replies, announcements, growth metrics.

do $$
declare
  v_tenant uuid := '99999999-5555-5555-5555-555555555555';
  v_ticket uuid;
  v_json jsonb;
  v_int integer;
begin
  insert into public.tenants (id, slug, name, status)
  values (v_tenant, 'ops-demo', 'Ops Demo', 'active')
  on conflict do nothing;

  -- ---------- 1. ticket + reply dono taraf ----------
  insert into public.support_tickets (tenant_id, subject, body, status, source)
  values (v_tenant, 'Plan upgrade chahiye', 'Basic se Pro par jana hai', 'open', 'billing')
  returning id into v_ticket;

  perform public.ticket_reply(jsonb_build_object(
    'tenant_id', v_tenant, 'ticket_id', v_ticket, 'author', 'platform', 'body', 'Theek hai — invoice bhej rahe hain.'
  ));

  v_json := public.ticket_list(jsonb_build_object('tenant_id', v_tenant));
  if jsonb_array_length(v_json) <> 1 then
    raise exception 'ticket list mein 1 nahi: %', v_json;
  end if;
  if jsonb_array_length(v_json -> 0 -> 'messages') <> 1 then
    raise exception 'reply record nahi hui';
  end if;
  if v_json -> 0 ->> 'status' <> 'waiting' then
    raise exception 'platform reply ke baad status waiting nahi: %', v_json -> 0 ->> 'status';
  end if;

  -- owner ka jawab
  perform public.ticket_reply(jsonb_build_object(
    'tenant_id', v_tenant, 'ticket_id', v_ticket, 'author', 'tenant', 'body', 'Invoice mil gayi, shukriya.'
  ));
  v_json := public.ticket_list(jsonb_build_object('tenant_id', v_tenant, 'status', 'open'));
  if jsonb_array_length(v_json) <> 1 then
    raise exception 'tenant reply ke baad ticket open nahi hua';
  end if;

  -- ---------- 2. ghalat input ----------
  begin
    perform public.ticket_reply(jsonb_build_object(
      'tenant_id', v_tenant, 'ticket_id', v_ticket, 'author', 'hacker', 'body', 'x'
    ));
    raise exception 'ghalat author qabool ho gaya';
  exception
    when sqlstate '22023' then null;
  end;

  begin
    perform public.ticket_reply(jsonb_build_object(
      'tenant_id', v_tenant, 'ticket_id', v_ticket, 'author', 'tenant', 'body', ''
    ));
    raise exception 'khaali jawab qabool ho gaya';
  exception
    when sqlstate '22023' then null;
  end;

  begin
    perform public.ticket_reply(jsonb_build_object(
      'tenant_id', '99999999-6666-6666-6666-666666666666', 'ticket_id', v_ticket,
      'author', 'tenant', 'body', 'dusre tenant se'
    ));
    raise exception 'dusre tenant ne ticket par jawab likh diya';
  exception
    when sqlstate 'P0002' then null;
  end;

  -- band ticket par owner jawab nahi de sakta
  update public.support_tickets set status = 'closed' where id = v_ticket;
  begin
    perform public.ticket_reply(jsonb_build_object(
      'tenant_id', v_tenant, 'ticket_id', v_ticket, 'author', 'tenant', 'body', 'dobara kholna hai'
    ));
    raise exception 'band ticket par jawab chala gaya';
  exception
    when sqlstate '22023' then null;
  end;

  -- ---------- 3. announcements ----------
  v_json := public.announcement_save(jsonb_build_object(
    'title', 'Eid ke din support band', 'body', 'Support 3 din tak band rahega.', 'level', 'info',
    'expires_at', (now() + interval '10 days')::text
  ));
  if v_json ->> 'level' <> 'info' then
    raise exception 'announcement save ghalat: %', v_json;
  end if;

  v_json := public.announcement_list('{}'::jsonb);
  if jsonb_array_length(v_json) < 1 then
    raise exception 'announcement list khaali';
  end if;

  -- expire ho jaye to list se nikal jaye
  perform public.announcement_save(jsonb_build_object(
    'title', 'Purana paigham', 'body', 'Ye expire ho chuka hai.', 'level', 'warning',
    'expires_at', (now() - interval '1 day')::text
  ));
  v_json := public.announcement_list('{}'::jsonb);
  if exists (
    select 1 from jsonb_array_elements(v_json) e where e ->> 'title' = 'Purana paigham'
  ) then
    raise exception 'expired announcement list mein aa gayi';
  end if;

  -- ghalat level mana
  begin
    perform public.announcement_save(jsonb_build_object('title', 'X y', 'body', 'Zzz', 'level', 'panic'));
    raise exception 'ghalat level qabool ho gaya';
  exception
    when sqlstate '22023' then null;
  end;

  -- ---------- 4. growth metrics ----------
  v_json := public.platform_metrics();
  for v_int in 0..2 loop
    null;
  end loop;

  if (v_json ->> 'tenants_total')::int < 3 then
    raise exception 'tenants_total ghalat: %', v_json;
  end if;
  if not (v_json ? 'orders_30d') or not (v_json ? 'open_tickets') then
    raise exception 'metrics mein orders/tickets keys nahi';
  end if;
  if (v_json ->> 'staff_total')::int < 0 then
    raise exception 'staff_total negative';
  end if;

  raise notice 'platform_ops: OK';
end
$$;
