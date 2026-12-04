-- 0016_notifications.sql
-- Phase 12: notifications (WhatsApp / SMS) — order alerts, low stock, refunds, daily summary.
--
-- Design:
--   * Rendering app layer mein hoti hai (lib/notifications/templates.ts) — DB mein
--     taiyar (rendered) body save hoti hai, taake outbox mein bilkul wahi text dikhe
--     jo bheja gaya (audit ke liye).
--   * Queue outbox pattern hai: pehle 'pending' row banti hai, dispatch route
--     (cron ya "Abhi bhejein" button) usay utha kar bhejta hai.
--   * Credentials na hon to provider 'log' chalta hai — message outbox mein
--     dikhta hai magar bahar nahi jata (dev/demo ke liye).
--   * dedupe_key (tenant + key) unique hai — same order par do dafa alert nahi jata.

-- ---------- 0. preflight ----------
do $$
begin
  if to_regclass('public.tenants') is null then
    raise exception '0001_foundation.sql pehle chalayein — tenants table mojood nahi'
      using hint = 'Migrations tarteeb se chalayein: supabase/migrations/0001_foundation.sql se shuru karein.';
  end if;
  if to_regclass('public.profiles') is null then
    raise exception '0001_foundation.sql adhoora hai — profiles table nahi mili';
  end if;
end
$$;

-- ---------- 1. notification_settings ----------
create table if not exists public.notification_settings (
  tenant_id uuid primary key references public.tenants (id) on delete cascade,
  whatsapp_enabled boolean not null default false,
  sms_enabled boolean not null default false,
  owner_whatsapp text,
  manager_whatsapp text,
  owner_sms text,
  alert_on_order boolean not null default false,
  alert_on_ready boolean not null default false,
  alert_on_low_stock boolean not null default true,
  alert_on_refund boolean not null default true,
  daily_summary boolean not null default true,
  daily_summary_time time not null default '23:00',
  locale text not null default 'en' check (locale in ('en', 'ur')),
  updated_at timestamptz not null default now(),
  constraint notification_settings_owner_whatsapp_check
    check (owner_whatsapp is null or length(btrim(owner_whatsapp)) between 7 and 200),
  constraint notification_settings_manager_whatsapp_check
    check (manager_whatsapp is null or length(btrim(manager_whatsapp)) between 7 and 200),
  constraint notification_settings_owner_sms_check
    check (owner_sms is null or length(btrim(owner_sms)) between 7 and 200)
);

alter table public.notification_settings enable row level security;

drop policy if exists notification_settings_select on public.notification_settings;
create policy notification_settings_select on public.notification_settings for select
  using (tenant_id = public.auth_tenant_id());

drop policy if exists notification_settings_write on public.notification_settings;
create policy notification_settings_write on public.notification_settings for all
  using (tenant_id = public.auth_tenant_id() and public.auth_role() in ('owner', 'manager'))
  with check (tenant_id = public.auth_tenant_id() and public.auth_role() in ('owner', 'manager'));

-- ---------- 2. notifications (outbox) ----------
create table if not exists public.notifications (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  branch_id uuid,
  event text not null check (event in (
    'order_created', 'order_ready', 'low_stock', 'daily_summary',
    'refund_created', 'shift_closed', 'test'
  )),
  channel text not null check (channel in ('whatsapp', 'sms')),
  recipients text[] not null default '{}'::text[],
  body text not null check (length(btrim(body)) between 1 and 2000),
  locale text not null default 'en' check (locale in ('en', 'ur')),
  status text not null default 'pending' check (status in (
    'pending', 'sending', 'sent', 'failed', 'skipped'
  )),
  attempts integer not null default 0 check (attempts >= 0),
  provider text,
  provider_ref text,
  last_error text,
  dedupe_key text,
  scheduled_for timestamptz not null default now(),
  sent_at timestamptz,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  unique (tenant_id, id),
  unique (tenant_id, dedupe_key)
);

create index if not exists notifications_pending_idx
  on public.notifications (scheduled_for)
  where status = 'pending';
create index if not exists notifications_tenant_created_idx
  on public.notifications (tenant_id, created_at desc);
create index if not exists notifications_branch_idx
  on public.notifications (tenant_id, branch_id, created_at desc);

alter table public.notifications enable row level security;

drop policy if exists notifications_select on public.notifications;
create policy notifications_select on public.notifications for select
  using (tenant_id = public.auth_tenant_id());

drop policy if exists notifications_update on public.notifications;
create policy notifications_update on public.notifications for update
  using (tenant_id = public.auth_tenant_id() and public.auth_role() in ('owner', 'manager'))
  with check (tenant_id = public.auth_tenant_id());

-- client se direct insert nahi — sirf RPC (validation + dedupe)
drop policy if exists notifications_insert on public.notifications;

-- ---------- 3. settings save ----------
create or replace function public.notification_settings_save(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_tenant uuid := (p ->> 'tenant_id')::uuid;
  v_locale text := coalesce(nullif(btrim(coalesce(p ->> 'locale', '')), ''), 'en');
  v_time time := coalesce(nullif(btrim(coalesce(p ->> 'daily_summary_time', '')), '')::time, '23:00');
  v_row public.notification_settings;
begin
  if v_tenant is null then raise exception 'tenant_id chahiye'; end if;
  if not exists (select 1 from public.tenants where id = v_tenant) then
    raise exception 'tenant mojood nahi';
  end if;
  if v_locale not in ('en', 'ur') then raise exception 'locale en ya ur honi chahiye'; end if;

  insert into public.notification_settings (
    tenant_id, whatsapp_enabled, sms_enabled, owner_whatsapp, manager_whatsapp, owner_sms,
    alert_on_order, alert_on_ready, alert_on_low_stock, alert_on_refund, daily_summary,
    daily_summary_time, locale
  ) values (
    v_tenant,
    coalesce((p ->> 'whatsapp_enabled')::boolean, false),
    coalesce((p ->> 'sms_enabled')::boolean, false),
    nullif(btrim(coalesce(p ->> 'owner_whatsapp', '')), ''),
    nullif(btrim(coalesce(p ->> 'manager_whatsapp', '')), ''),
    nullif(btrim(coalesce(p ->> 'owner_sms', '')), ''),
    coalesce((p ->> 'alert_on_order')::boolean, false),
    coalesce((p ->> 'alert_on_ready')::boolean, false),
    coalesce((p ->> 'alert_on_low_stock')::boolean, true),
    coalesce((p ->> 'alert_on_refund')::boolean, true),
    coalesce((p ->> 'daily_summary')::boolean, true),
    v_time,
    v_locale
  )
  on conflict (tenant_id) do update set
    whatsapp_enabled = excluded.whatsapp_enabled,
    sms_enabled = excluded.sms_enabled,
    owner_whatsapp = excluded.owner_whatsapp,
    manager_whatsapp = excluded.manager_whatsapp,
    owner_sms = excluded.owner_sms,
    alert_on_order = excluded.alert_on_order,
    alert_on_ready = excluded.alert_on_ready,
    alert_on_low_stock = excluded.alert_on_low_stock,
    alert_on_refund = excluded.alert_on_refund,
    daily_summary = excluded.daily_summary,
    daily_summary_time = excluded.daily_summary_time,
    locale = excluded.locale,
    updated_at = now()
  returning * into v_row;

  return jsonb_build_object(
    'out_tenant_id', v_row.tenant_id,
    'out_whatsapp_enabled', v_row.whatsapp_enabled,
    'out_sms_enabled', v_row.sms_enabled,
    'out_locale', v_row.locale,
    'out_daily_summary_time', to_char(v_row.daily_summary_time, 'HH24:MI')
  );
end
$$;

-- ---------- 4. enqueue ----------
create or replace function public.notification_enqueue(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_tenant uuid := (p ->> 'tenant_id')::uuid;
  v_branch uuid := nullif(p ->> 'branch_id', '')::uuid;
  v_event text := p ->> 'event';
  v_channel text := coalesce(nullif(p ->> 'channel', ''), 'whatsapp');
  v_body text := btrim(coalesce(p ->> 'body', ''));
  v_locale text := coalesce(nullif(p ->> 'locale', ''), 'en');
  v_dedupe text := nullif(btrim(coalesce(p ->> 'dedupe_key', '')), '');
  v_recipients text[] := coalesce(
    (select array_agg(value) from jsonb_array_elements_text(coalesce(p -> 'recipients', '[]'::jsonb)) value),
    '{}'::text[]
  );
  v_id uuid;
  v_existing uuid;
begin
  if v_tenant is null then raise exception 'tenant_id chahiye'; end if;
  if v_event is null then raise exception 'event chahiye'; end if;
  if v_channel not in ('whatsapp', 'sms') then raise exception 'channel whatsapp ya sms ho sakta hai'; end if;
  if v_locale not in ('en', 'ur') then raise exception 'locale en ya ur honi chahiye'; end if;
  if length(v_body) < 1 then raise exception 'body khali hai'; end if;
  if length(v_body) > 2000 then raise exception 'body 2000 characters se zyada hai'; end if;

  if v_branch is not null and not exists (
    select 1 from public.branches where id = v_branch and tenant_id = v_tenant
  ) then
    raise exception 'branch is tenant ka nahi hai';
  end if;

  if v_dedupe is not null then
    select id into v_existing from public.notifications
    where tenant_id = v_tenant and dedupe_key = v_dedupe;
    if v_existing is not null then
      return jsonb_build_object(
        'out_notification_id', v_existing,
        'out_duplicate', true
      );
    end if;
  end if;

  insert into public.notifications (
    tenant_id, branch_id, event, channel, recipients, body, locale, dedupe_key,
    scheduled_for, created_by
  ) values (
    v_tenant, v_branch, v_event, v_channel, v_recipients, v_body, v_locale, v_dedupe,
    coalesce(nullif(p ->> 'scheduled_for', '')::timestamptz, now()),
    nullif(p ->> 'created_by', '')::uuid
  )
  returning id into v_id;

  return jsonb_build_object('out_notification_id', v_id, 'out_duplicate', false);
end
$$;

-- ---------- 5. dispatch helpers ----------
create or replace function public.notification_pending(p_limit integer default 25)
returns table (
  out_id uuid,
  out_tenant_id uuid,
  out_branch_id uuid,
  out_event text,
  out_channel text,
  out_recipients text[],
  out_body text,
  out_locale text,
  out_attempts integer
)
language sql
stable
security definer
set search_path = public
as $$
  select n.id, n.tenant_id, n.branch_id, n.event, n.channel, n.recipients,
         n.body, n.locale, n.attempts
  from public.notifications n
  where n.status = 'pending' and n.scheduled_for <= now()
  order by n.scheduled_for, n.created_at
  limit greatest(1, least(coalesce(p_limit, 25), 100));
$$;

create or replace function public.notification_mark(
  p_id uuid,
  p_status text,
  p_provider text default null,
  p_provider_ref text default null,
  p_error text default null
) returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_updated integer;
begin
  if p_status not in ('sent', 'failed', 'skipped', 'sending') then
    raise exception 'status sent/failed/skipped/sending ho sakta hai';
  end if;

  update public.notifications
  set status = p_status,
      provider = coalesce(p_provider, provider),
      provider_ref = coalesce(p_provider_ref, provider_ref),
      last_error = case when p_status in ('failed', 'skipped') then left(coalesce(p_error, ''), 500) else null end,
      attempts = attempts + case when p_status = 'sending' then 0 else 1 end,
      sent_at = case when p_status = 'sent' then now() else sent_at end
  where id = p_id;

  get diagnostics v_updated = row_count;
  return v_updated > 0;
end
$$;

create or replace function public.notification_retry(p_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_updated integer;
begin
  update public.notifications
  set status = 'pending',
      last_error = null,
      scheduled_for = now()
  where id = p_id and status in ('failed', 'skipped', 'sent');

  get diagnostics v_updated = row_count;
  return v_updated > 0;
end
$$;

-- ---------- 6. stats ----------
create or replace function public.notification_stats(p_tenant uuid, p_from date, p_to date)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'total', count(*),
    'sent', count(*) filter (where status = 'sent'),
    'failed', count(*) filter (where status = 'failed'),
    'pending', count(*) filter (where status in ('pending', 'sending')),
    'skipped', count(*) filter (where status = 'skipped'),
    'whatsapp', count(*) filter (where channel = 'whatsapp'),
    'sms', count(*) filter (where channel = 'sms'),
    'last_sent_at', max(sent_at)
  )
  from public.notifications
  where tenant_id = p_tenant
    and created_at >= p_from::timestamptz
    and created_at < (p_to + 1)::timestamptz;
$$;

-- ---------- 7. grants ----------
revoke all on function public.notification_settings_save(jsonb) from public;
revoke all on function public.notification_enqueue(jsonb) from public;
revoke all on function public.notification_pending(integer) from public;
revoke all on function public.notification_mark(uuid, text, text, text, text) from public;
revoke all on function public.notification_retry(uuid) from public;
revoke all on function public.notification_stats(uuid, date, date) from public;

grant execute on function public.notification_settings_save(jsonb) to service_role;
grant execute on function public.notification_enqueue(jsonb) to service_role;
grant execute on function public.notification_pending(integer) to service_role;
grant execute on function public.notification_mark(uuid, text, text, text, text) to service_role;
grant execute on function public.notification_retry(uuid) to service_role;
grant execute on function public.notification_stats(uuid, date, date) to service_role;
