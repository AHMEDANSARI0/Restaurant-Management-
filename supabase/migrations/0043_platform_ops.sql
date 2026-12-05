-- ============================================================
--  0043_platform_ops.sql
--  Phase 47.3 — platform ops: ticket baat-cheet, announcements, growth numbers.
--
--  Jaan boojh kar **impersonation** (platform admin ka tenant ke andar ghusna)
--  is phase mein nahi hai: uske liye middleware mein tenant override + 2FA
--  chahiye (Phase 54 — quality gates). Bina uske "impersonation" sirf dikhawa hota.
-- ============================================================

-- ---------- 1. ticket messages: dono taraf se baat ----------
create or replace function public.ticket_reply(p jsonb)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_tenant uuid := (p ->> 'tenant_id')::uuid;
  v_ticket uuid := (p ->> 'ticket_id')::uuid;
  v_author text := coalesce(nullif(btrim(coalesce(p ->> 'author', '')), ''), 'tenant');
  v_body text := nullif(btrim(coalesce(p ->> 'body', '')), '');
  v_row record;
begin
  if v_author not in ('tenant', 'platform') then
    raise exception 'author tenant ya platform hona chahiye' using errcode = '22023';
  end if;

  if v_body is null or length(v_body) < 2 then
    raise exception 'jawab khaali nahi ho sakta' using errcode = '22023';
  end if;

  select * into v_row from public.support_tickets where id = v_ticket and tenant_id = v_tenant;
  if v_row.id is null then
    raise exception 'ticket not found' using errcode = 'P0002';
  end if;

  if v_row.status = 'closed' and v_author = 'tenant' then
    raise exception 'band ticket par jawab nahi — naya ticket banayein' using errcode = '22023';
  end if;

  insert into public.ticket_messages (tenant_id, ticket_id, author, body)
  values (v_tenant, v_ticket, v_author, v_body);

  update public.support_tickets
     set status = case when v_author = 'platform' then 'waiting' else 'open' end,
         updated_at = now()
   where id = v_ticket;

  return jsonb_build_object('ticket_id', v_ticket, 'author', v_author);
end
$$;

create or replace function public.ticket_list(p jsonb)
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_tenant uuid := nullif(btrim(coalesce(p ->> 'tenant_id', '')), '')::uuid;
  v_status text := nullif(btrim(coalesce(p ->> 'status', '')), '');
  v_limit int := least(greatest(coalesce((p ->> 'limit')::int, 50), 1), 200);
begin
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', t.id,
      'tenant_id', t.tenant_id,
      'tenant_name', tn.name,
      'subject', t.subject,
      'body', t.body,
      'status', t.status,
      'priority', t.priority,
      'source', t.source,
      'created_at', t.created_at,
      'messages', coalesce((
        select jsonb_agg(jsonb_build_object(
          'id', m.id, 'author', m.author, 'body', m.body, 'created_at', m.created_at
        ) order by m.created_at)
        from public.ticket_messages m where m.ticket_id = t.id
      ), '[]'::jsonb)
    ) order by t.created_at desc)
    from (
      select * from public.support_tickets
      where (v_tenant is null or tenant_id = v_tenant)
        and (v_status is null or status = v_status)
      order by created_at desc
      limit v_limit
    ) t
    join public.tenants tn on tn.id = t.tenant_id
  ), '[]'::jsonb);
end
$$;

-- ---------- 2. announcements ----------
create table if not exists public.announcements (
  id uuid primary key default gen_random_uuid(),
  title text not null check (length(btrim(title)) between 3 and 120),
  body text not null check (length(btrim(body)) between 3 and 1000),
  level text not null default 'info' check (level in ('info', 'warning', 'maintenance')),
  is_active boolean not null default true,
  published_at timestamptz not null default now(),
  expires_at timestamptz,
  created_by text,
  created_at timestamptz not null default now()
);

create index if not exists announcements_active_idx
  on public.announcements (published_at desc)
  where is_active;

alter table public.announcements enable row level security;

-- Har logged-in tenant apni announcements parh sakta hai (sab ke liye aik hi list).
drop policy if exists announcements_read on public.announcements;
create policy announcements_read on public.announcements for select
  using (is_active and (expires_at is null or expires_at > now()));

create or replace function public.announcement_list(p jsonb default '{}'::jsonb)
returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', a.id,
    'title', a.title,
    'body', a.body,
    'level', a.level,
    'published_at', a.published_at,
    'expires_at', a.expires_at
  ) order by a.published_at desc), '[]'::jsonb)
  from public.announcements a
  where a.is_active
    and (a.expires_at is null or a.expires_at > now())
    and (coalesce((p ->> 'include_expired')::boolean, false) or true);
$$;

create or replace function public.announcement_save(p jsonb)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_id uuid := nullif(btrim(coalesce(p ->> 'id', '')), '')::uuid;
  v_title text := nullif(btrim(coalesce(p ->> 'title', '')), '');
  v_body text := nullif(btrim(coalesce(p ->> 'body', '')), '');
  v_level text := coalesce(nullif(btrim(coalesce(p ->> 'level', '')), ''), 'info');
  v_expires timestamptz := nullif(btrim(coalesce(p ->> 'expires_at', '')), '')::timestamptz;
  v_active boolean := coalesce((p ->> 'is_active')::boolean, true);
  v_row public.announcements;
begin
  if v_title is null or v_body is null then
    raise exception 'title aur body zaroori hain' using errcode = '22023';
  end if;

  if v_level not in ('info', 'warning', 'maintenance') then
    raise exception 'announcement level is not valid' using errcode = '22023';
  end if;

  if v_id is null then
    insert into public.announcements (title, body, level, is_active, expires_at)
    values (v_title, v_body, v_level, v_active, v_expires)
    returning * into v_row;
  else
    update public.announcements
       set title = v_title, body = v_body, level = v_level, is_active = v_active, expires_at = v_expires
     where id = v_id
     returning * into v_row;

    if v_row.id is null then
      raise exception 'announcement not found' using errcode = 'P0002';
    end if;
  end if;

  return jsonb_build_object('id', v_row.id, 'level', v_row.level, 'is_active', v_row.is_active);
end
$$;

-- ---------- 3. growth numbers ----------
create or replace function public.platform_metrics()
returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'tenants_total', (select count(*) from public.tenants),
    'tenants_new_30d', (
      select count(*) from public.tenants where created_at >= now() - interval '30 days'
    ),
    'tenants_active_7d', (
      select count(distinct o.tenant_id) from public.orders o
      where o.created_at >= now() - interval '7 days'
    ),
    'tenants_no_orders_7d', (
      select count(*) from public.tenants t
      where not exists (
        select 1 from public.orders o
        where o.tenant_id = t.id and o.created_at >= now() - interval '7 days'
      )
    ),
    'orders_30d', (select count(*) from public.orders where created_at >= now() - interval '30 days'),
    'staff_total', (
      select count(*) from public.profiles
      where role in ('owner', 'manager', 'cashier', 'waiter', 'kitchen', 'rider') and is_active
    ),
    'open_tickets', (select count(*) from public.support_tickets where status = 'open'),
    'waiting_tickets', (select count(*) from public.support_tickets where status = 'waiting'),
    'trials_ending_7d', (
      select count(*) from public.subscriptions s
      where s.id in (
        select id from (
          select distinct on (tenant_id) id, status, trial_ends_at
          from public.subscriptions order by tenant_id, created_at desc
        ) latest
      )
        and s.status = 'trial'
        and s.trial_ends_at is not null
        and s.trial_ends_at < now() + interval '7 days'
    )
  );
$$;

-- ---------- 4. grants ----------
revoke all on function public.ticket_reply(jsonb) from public;
revoke all on function public.ticket_list(jsonb) from public;
revoke all on function public.announcement_list(jsonb) from public;
revoke all on function public.announcement_save(jsonb) from public;
revoke all on function public.platform_metrics() from public;

grant execute on function public.ticket_reply(jsonb) to authenticated, service_role;
grant execute on function public.ticket_list(jsonb) to authenticated, service_role;
grant execute on function public.announcement_list(jsonb) to anon, authenticated, service_role;
grant execute on function public.announcement_save(jsonb) to service_role;
grant execute on function public.platform_metrics() to service_role;
