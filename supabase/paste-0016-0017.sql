-- ============================================================
--  PHASE 12 + 15 — EK PASTE MEIN (0016 + 0017)
--
--  Kaise chalayein:
--     Supabase → SQL Editor → New query → ye poora file paste → Run
--     ("Success. No rows returned" aana chahiye)
--
--  Ye 0016_notifications.sql aur 0017_campaigns.sql ka wahi content hai,
--  bas ek hi file mein — taake "kaunsi file pehle" ka masla na rahe.
--  Dono files dobara chalane par bhi kuch kharab nahi hota (idempotent).
-- ============================================================

-- ############################################################
-- #  0016_notifications.sql  (Phase 12 — outbox)
-- ############################################################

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


-- ############################################################
-- #  0017_campaigns.sql  (Phase 15 — campaigns)
-- ############################################################

-- 0017_campaigns.sql
-- Phase 15: campaigns — customers ko bulk WhatsApp / SMS (marketing).
--
-- Design:
--   * Campaign ek "batch" hai: audience (segment) ka snapshot campaign_recipients
--     mein le liya jata hai — baad mein customer add/remove ho to campaign badalti nahi
--     (jo preview mein count dikha, wahi actual recipients hote hain).
--   * Sending Phase 12 ke outbox (notifications) se hoti hai: har recipient ke liye
--     ek notification row banti hai (event 'campaign', dedupe key campaign:<id>:<phone>).
--     Is liye retry / provider / log / cron — sab kuch pehle se mojood hai.
--   * Marketing consent: default sirf opted-in customers (customers.is_opted_in).
--     Ziddi case mein only_opted_in = false bhi ho sakta hai, magar UI warn karta hai.
--   * Rendered body DB mein save hoti hai (audit) — bilkul notifications ki tarah.
--   * Client direct insert nahi kar sakta: sab kuch security definer RPC se.

-- ---------- 0. preflight (saaf error message) ----------
-- 0017 Phase 12 ke outbox par khara hai. Agar 0016 nahi chali to Postgres ka
-- raw error ("relation public.notifications does not exist") confusing hota hai —
-- is liye pehle hi saaf hidayat dete hain.
do $$
begin
  if to_regclass('public.notifications') is null then
    raise exception '0016_notifications.sql pehle chalayein (Phase 12) — notifications table mojood nahi'
      using hint = 'Supabase SQL Editor: pehle supabase/migrations/0016_notifications.sql chalayein, phir 0017_campaigns.sql dobara.';
  end if;
  if to_regclass('public.customers') is null then
    raise exception '0012_crm.sql pehle chalayein (Phase 9) — customers table mojood nahi'
      using hint = 'Campaigns audience customers se banti hai. Migrations tarteeb se chalayein (0001 → 0017).';
  end if;
  if to_regclass('public.notification_settings') is null then
    raise exception '0016_notifications.sql adhoora hai — notification_settings table nahi mili'
      using hint = 'supabase/migrations/0016_notifications.sql poora chalayein (ek hi baar mein).';
  end if;
end
$$;

-- ---------- 1. notifications.event mein 'campaign' add ----------
alter table public.notifications drop constraint if exists notifications_event_check;
alter table public.notifications add constraint notifications_event_check check (event in (
  'order_created', 'order_ready', 'low_stock', 'daily_summary',
  'refund_created', 'shift_closed', 'test', 'campaign'
));

-- ---------- 2. campaigns ----------
create table if not exists public.campaigns (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  branch_id uuid,
  name text not null,
  channel text not null default 'whatsapp',
  locale text not null default 'en',
  audience text not null default 'all',
  only_opted_in boolean not null default true,
  message text not null,
  status text not null default 'draft',
  scheduled_for timestamptz,
  total_recipients integer not null default 0,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, id),
  constraint campaigns_name_check check (length(btrim(name)) between 2 and 120),
  constraint campaigns_message_check check (length(btrim(message)) between 1 and 1000),
  constraint campaigns_channel_check check (channel in ('whatsapp', 'sms')),
  constraint campaigns_locale_check check (locale in ('en', 'ur')),
  constraint campaigns_audience_check check (audience in ('all', 'new', 'repeat', 'lapsed', 'high_value')),
  constraint campaigns_status_check check (status in ('draft', 'queued', 'sending', 'sent', 'cancelled')),
  constraint campaigns_total_check check (total_recipients >= 0)
);

create index if not exists campaigns_tenant_created_idx
  on public.campaigns (tenant_id, created_at desc);
create index if not exists campaigns_due_idx
  on public.campaigns (scheduled_for)
  where status = 'queued';

drop trigger if exists campaigns_updated_at on public.campaigns;
create trigger campaigns_updated_at before update on public.campaigns
  for each row execute function public.set_updated_at();

-- ---------- 3. campaign_recipients (audience snapshot) ----------
create table if not exists public.campaign_recipients (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  campaign_id uuid not null references public.campaigns (id) on delete cascade,
  customer_id uuid,
  phone text not null,
  name text,
  status text not null default 'pending',
  notification_id uuid references public.notifications (id) on delete set null,
  error text,
  sent_at timestamptz,
  created_at timestamptz not null default now(),
  unique (campaign_id, phone),
  constraint campaign_recipients_phone_check check (length(btrim(phone)) between 7 and 20),
  constraint campaign_recipients_status_check check (status in ('pending', 'sent', 'failed', 'skipped'))
);

create index if not exists campaign_recipients_campaign_idx
  on public.campaign_recipients (campaign_id, status);
create index if not exists campaign_recipients_tenant_idx
  on public.campaign_recipients (tenant_id, created_at desc);

-- ---------- 4. RLS ----------
alter table public.campaigns enable row level security;
alter table public.campaign_recipients enable row level security;

drop policy if exists campaigns_select on public.campaigns;
create policy campaigns_select on public.campaigns for select
  using (tenant_id = public.auth_tenant_id());

drop policy if exists campaigns_write on public.campaigns;
create policy campaigns_write on public.campaigns for all
  using (tenant_id = public.auth_tenant_id() and public.auth_role() in ('owner', 'manager'))
  with check (tenant_id = public.auth_tenant_id() and public.auth_role() in ('owner', 'manager'));

drop policy if exists campaign_recipients_select on public.campaign_recipients;
create policy campaign_recipients_select on public.campaign_recipients for select
  using (tenant_id = public.auth_tenant_id());

drop policy if exists campaign_recipients_write on public.campaign_recipients;
create policy campaign_recipients_write on public.campaign_recipients for all
  using (tenant_id = public.auth_tenant_id() and public.auth_role() in ('owner', 'manager'))
  with check (tenant_id = public.auth_tenant_id() and public.auth_role() in ('owner', 'manager'));

-- client se direct insert nahi — sirf RPC (segment snapshot + consent rules)

-- ---------- 5. helper: segment + consent filter ----------
-- crm_customers() ka segment logic yahan ek jagah — preview, snapshot aur counts,
-- teeno isi se chalte hain taake numbers kabhi mismatch na hon.
create or replace function public.campaign_audience_counts(p_tenant uuid)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  with config as (
    select * from public.loyalty_configs where tenant_id = p_tenant
  ),
  segmented as (
    select
      c.id,
      c.is_opted_in,
      case
        when c.last_order_at is not null and c.last_order_at < now() - interval '30 days' then 'lapsed'
        when c.orders_count <= 1 then 'new'
        when c.lifetime_spend_minor >= coalesce((select tier_gold_spend_minor from config), 2000000) then 'high_value'
        else 'repeat'
      end as segment
    from public.customers c
    where c.tenant_id = p_tenant
  )
  select jsonb_build_object(
    'all', jsonb_build_object(
      'total', count(*),
      'opted_in', count(*) filter (where is_opted_in)
    ),
    'new', jsonb_build_object(
      'total', count(*) filter (where segment = 'new'),
      'opted_in', count(*) filter (where segment = 'new' and is_opted_in)
    ),
    'repeat', jsonb_build_object(
      'total', count(*) filter (where segment = 'repeat'),
      'opted_in', count(*) filter (where segment = 'repeat' and is_opted_in)
    ),
    'lapsed', jsonb_build_object(
      'total', count(*) filter (where segment = 'lapsed'),
      'opted_in', count(*) filter (where segment = 'lapsed' and is_opted_in)
    ),
    'high_value', jsonb_build_object(
      'total', count(*) filter (where segment = 'high_value'),
      'opted_in', count(*) filter (where segment = 'high_value' and is_opted_in)
    )
  )
  from segmented;
$$;

-- ---------- 6. preview (kuch likhta nahi) ----------
create or replace function public.campaign_preview(p jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_tenant uuid := (p ->> 'tenant_id')::uuid;
  v_audience text := coalesce(nullif(btrim(coalesce(p ->> 'audience', '')), ''), 'all');
  v_only_opted_in boolean := coalesce((p ->> 'only_opted_in')::boolean, true);
  v_total integer;
  v_sample jsonb;
begin
  if v_tenant is null then raise exception 'tenant_id chahiye'; end if;
  if v_audience not in ('all', 'new', 'repeat', 'lapsed', 'high_value') then
    raise exception 'audience all/new/repeat/lapsed/high_value ho sakti hai';
  end if;

  with config as (
    select * from public.loyalty_configs where tenant_id = v_tenant
  ),
  segmented as (
    select
      c.id,
      c.phone,
      c.name,
      c.is_opted_in,
      case
        when c.last_order_at is not null and c.last_order_at < now() - interval '30 days' then 'lapsed'
        when c.orders_count <= 1 then 'new'
        when c.lifetime_spend_minor >= coalesce((select tier_gold_spend_minor from config), 2000000) then 'high_value'
        else 'repeat'
      end as segment
    from public.customers c
    where c.tenant_id = v_tenant
  )
  select
    count(*),
    coalesce(
      jsonb_agg(jsonb_build_object('name', coalesce(s.name, 'Guest'), 'phone', s.phone, 'segment', s.segment)
        order by s.name nulls last, s.phone) filter (where true),
      '[]'::jsonb
    )
  into v_total, v_sample
  from segmented s
  where (v_audience = 'all' or s.segment = v_audience)
    and (not v_only_opted_in or s.is_opted_in);

  if v_total > 5 then
    v_sample := (
      select jsonb_agg(value) from (
        select value from jsonb_array_elements(v_sample) limit 5
      ) t
    );
  end if;

  return jsonb_build_object('out_total', v_total, 'out_sample', coalesce(v_sample, '[]'::jsonb));
end
$$;

-- ---------- 7. create (audience ka snapshot) ----------
create or replace function public.campaign_create(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_tenant uuid := (p ->> 'tenant_id')::uuid;
  v_branch uuid := nullif(btrim(coalesce(p ->> 'branch_id', '')), '')::uuid;
  v_name text := btrim(coalesce(p ->> 'name', ''));
  v_message text := btrim(coalesce(p ->> 'message', ''));
  v_channel text := coalesce(nullif(btrim(coalesce(p ->> 'channel', '')), ''), 'whatsapp');
  v_locale text := coalesce(nullif(btrim(coalesce(p ->> 'locale', '')), ''), 'en');
  v_audience text := coalesce(nullif(btrim(coalesce(p ->> 'audience', '')), ''), 'all');
  v_only_opted_in boolean := coalesce((p ->> 'only_opted_in')::boolean, true);
  v_scheduled timestamptz := nullif(btrim(coalesce(p ->> 'scheduled_for', '')), '')::timestamptz;
  v_campaign uuid;
  v_total integer;
  v_inserted integer;
  v_skipped integer := 0;
begin
  if v_tenant is null then raise exception 'tenant_id chahiye'; end if;
  if not exists (select 1 from public.tenants where id = v_tenant) then
    raise exception 'tenant mojood nahi';
  end if;
  if length(v_name) < 2 or length(v_name) > 120 then
    raise exception 'campaign ka naam 2 se 120 characters ke darmiyan hona chahiye';
  end if;
  if length(v_message) < 1 or length(v_message) > 1000 then
    raise exception 'message 1 se 1000 characters ke darmiyan hona chahiye';
  end if;
  if v_channel not in ('whatsapp', 'sms') then raise exception 'channel whatsapp ya sms ho sakta hai'; end if;
  if v_locale not in ('en', 'ur') then raise exception 'locale en ya ur honi chahiye'; end if;
  if v_audience not in ('all', 'new', 'repeat', 'lapsed', 'high_value') then
    raise exception 'audience all/new/repeat/lapsed/high_value ho sakti hai';
  end if;

  if v_branch is not null and not exists (
    select 1 from public.branches where id = v_branch and tenant_id = v_tenant
  ) then
    raise exception 'branch is tenant ka nahi hai';
  end if;

  insert into public.campaigns (
    tenant_id, branch_id, name, channel, locale, audience, only_opted_in,
    message, status, scheduled_for, created_by
  ) values (
    v_tenant, v_branch, v_name, v_channel, v_locale, v_audience, v_only_opted_in,
    v_message,
    case when v_scheduled is not null and v_scheduled > now() then 'queued' else 'draft' end,
    v_scheduled,
    nullif(btrim(coalesce(p ->> 'created_by', '')), '')::uuid
  )
  returning id into v_campaign;

  -- audience ka snapshot
  with config as (
    select * from public.loyalty_configs where tenant_id = v_tenant
  ),
  segmented as (
    select
      c.id,
      c.phone,
      c.name,
      c.is_opted_in,
      case
        when c.last_order_at is not null and c.last_order_at < now() - interval '30 days' then 'lapsed'
        when c.orders_count <= 1 then 'new'
        when c.lifetime_spend_minor >= coalesce((select tier_gold_spend_minor from config), 2000000) then 'high_value'
        else 'repeat'
      end as segment
    from public.customers c
    where c.tenant_id = v_tenant
  ),
  chosen as (
    select * from segmented s
    where (v_audience = 'all' or s.segment = v_audience)
  )
  insert into public.campaign_recipients (tenant_id, campaign_id, customer_id, phone, name)
  select v_tenant, v_campaign, c.id, c.phone, c.name
  from chosen c
  where (not v_only_opted_in or c.is_opted_in)
  on conflict (campaign_id, phone) do nothing;

  get diagnostics v_inserted = row_count;

  select count(*) into v_skipped
  from public.customers c
  where c.tenant_id = v_tenant
    and v_only_opted_in
    and not c.is_opted_in;

  update public.campaigns
  set total_recipients = v_inserted
  where id = v_campaign;

  return jsonb_build_object(
    'out_campaign_id', v_campaign,
    'out_total_recipients', v_inserted,
    'out_skipped_no_consent', v_skipped
  );
end
$$;

-- ---------- 8. status change ----------
create or replace function public.campaign_set_status(p_campaign uuid, p_status text)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_current text;
  v_updated integer;
begin
  if p_status not in ('draft', 'queued', 'sending', 'sent', 'cancelled') then
    raise exception 'status draft/queued/sending/sent/cancelled ho sakta hai';
  end if;

  select status into v_current from public.campaigns where id = p_campaign;
  if v_current is null then raise exception 'campaign mojood nahi'; end if;
  if v_current = p_status then return true; end if;

  if v_current = 'cancelled' then
    raise exception 'cancelled campaign badli nahi ja sakti';
  end if;
  if v_current = 'sent' and p_status <> 'sent' then
    raise exception 'sent campaign ka status nahi badalta';
  end if;

  update public.campaigns
  set status = p_status,
      scheduled_for = case when p_status = 'queued' then coalesce(scheduled_for, now() + interval '1 minute') else scheduled_for end
  where id = p_campaign;

  get diagnostics v_updated = row_count;
  return v_updated > 0;
end
$$;

-- ---------- 9. recipient mark ----------
create or replace function public.campaign_mark_recipient(
  p_recipient uuid,
  p_status text,
  p_notification uuid default null,
  p_error text default null
) returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_updated integer;
begin
  if p_status not in ('pending', 'sent', 'failed', 'skipped') then
    raise exception 'status pending/sent/failed/skipped ho sakta hai';
  end if;

  update public.campaign_recipients
  set status = p_status,
      notification_id = coalesce(p_notification, notification_id),
      error = case when p_status in ('failed', 'skipped') then left(coalesce(p_error, ''), 500) else null end,
      sent_at = case when p_status = 'sent' then now() else sent_at end
  where id = p_recipient;

  get diagnostics v_updated = row_count;
  return v_updated > 0;
end
$$;

-- ---------- 10. cancel ----------
create or replace function public.campaign_cancel(p_campaign uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_tenant uuid;
  v_status text;
  v_recipients integer := 0;
  v_notifications integer := 0;
  v_pattern text;
begin
  select tenant_id, status into v_tenant, v_status
  from public.campaigns where id = p_campaign;

  if v_tenant is null then raise exception 'campaign mojood nahi'; end if;
  if v_status = 'cancelled' then
    return jsonb_build_object('out_skipped_recipients', 0, 'out_cancelled_notifications', 0);
  end if;

  v_pattern := 'campaign:' || p_campaign::text || ':%';

  update public.campaign_recipients
  set status = 'skipped', error = 'campaign cancelled'
  where campaign_id = p_campaign and status = 'pending';
  get diagnostics v_recipients = row_count;

  update public.notifications
  set status = 'skipped', last_error = 'campaign cancelled'
  where tenant_id = v_tenant
    and event = 'campaign'
    and status = 'pending'
    and dedupe_key like v_pattern;
  get diagnostics v_notifications = row_count;

  update public.campaigns set status = 'cancelled' where id = p_campaign;

  return jsonb_build_object(
    'out_skipped_recipients', v_recipients,
    'out_cancelled_notifications', v_notifications
  );
end
$$;

-- ---------- 11. stats ----------
create or replace function public.campaign_stats(p_campaign uuid)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'total', count(*),
    'pending', count(*) filter (where status = 'pending'),
    'sent', count(*) filter (where status = 'sent'),
    'failed', count(*) filter (where status = 'failed'),
    'skipped', count(*) filter (where status = 'skipped'),
    'queued_messages', count(*) filter (where notification_id is not null),
    'last_sent_at', max(sent_at)
  )
  from public.campaign_recipients
  where campaign_id = p_campaign;
$$;

-- ---------- 12. cron ke liye due campaigns ----------
create or replace function public.campaign_due(p_limit integer default 5)
returns table (out_campaign_id uuid, out_tenant_id uuid, out_name text)
language sql
stable
security definer
set search_path = public
as $$
  select c.id, c.tenant_id, c.name
  from public.campaigns c
  where c.status = 'queued'
    and c.scheduled_for is not null
    and c.scheduled_for <= now()
  order by c.scheduled_for
  limit greatest(1, least(coalesce(p_limit, 5), 25));
$$;

-- ---------- 13. grants ----------
revoke all on function public.campaign_audience_counts(uuid) from public;
revoke all on function public.campaign_preview(jsonb) from public;
revoke all on function public.campaign_create(jsonb) from public;
revoke all on function public.campaign_set_status(uuid, text) from public;
revoke all on function public.campaign_mark_recipient(uuid, text, uuid, text) from public;
revoke all on function public.campaign_cancel(uuid) from public;
revoke all on function public.campaign_stats(uuid) from public;
revoke all on function public.campaign_due(integer) from public;

grant execute on function public.campaign_audience_counts(uuid) to service_role;
grant execute on function public.campaign_preview(jsonb) to service_role;
grant execute on function public.campaign_create(jsonb) to service_role;
grant execute on function public.campaign_set_status(uuid, text) to service_role;
grant execute on function public.campaign_mark_recipient(uuid, text, uuid, text) to service_role;
grant execute on function public.campaign_cancel(uuid) to service_role;
grant execute on function public.campaign_stats(uuid) to service_role;
grant execute on function public.campaign_due(integer) to service_role;
