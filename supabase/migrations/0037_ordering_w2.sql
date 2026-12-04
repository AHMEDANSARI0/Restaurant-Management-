-- 0037_ordering_w2.sql
-- Phase 46.4 — online ordering (pack W2).
--   * ordering settings (busy pause, slot interval, lead time, OTP threshold)
--   * pickup/delivery time slots (lead time + interval se bante hain)
--   * risk-based OTP (sirf shak wali order par — har order par nahi)
--   * guest ka apna data: export + anonymize (order history rehti hai, paisa bhi)

-- ---------- 0. notifications: OTP event ----------
alter table public.notifications drop constraint if exists notifications_event_check;
alter table public.notifications add constraint notifications_event_check check (event in (
  'order_created', 'order_ready', 'low_stock', 'daily_summary',
  'refund_created', 'shift_closed', 'test', 'campaign', 'order_otp'
));

-- ---------- 0b. scheduled pickup: orders.requested_for ----------
alter table public.orders add column if not exists requested_for timestamptz;

create index if not exists orders_requested_for_idx
  on public.orders (tenant_id, requested_for) where requested_for is not null;

-- create_public_order: requested_for (slot) qabool kare, magar maazi ka waqt nahi
create or replace function public.public_order_slot_check(p_requested_for timestamptz)
returns timestamptz
language plpgsql stable security definer set search_path = public as $$
begin
  if p_requested_for is null then
    return null;
  end if;
  if p_requested_for < now() - interval '1 minute' then
    raise exception 'requested time is in the past' using errcode = '22023';
  end if;
  if p_requested_for > now() + interval '14 days' then
    raise exception 'requested time is too far away' using errcode = '22023';
  end if;
  return p_requested_for;
end
$$;

create or replace function public.public_order_set_slot(p_order uuid, p_requested_for timestamptz)
returns void
language plpgsql security definer set search_path = public as $$
begin
  update public.orders
     set requested_for = public.public_order_slot_check(p_requested_for)
   where id = p_order;
end
$$;

-- ---------- 0c. branch_by_public_token: tenant slug bhi wapas ----------
drop function if exists public.branch_by_public_token(uuid);

create or replace function public.branch_by_public_token(p_token uuid)
returns table (
  tenant_id uuid,
  tenant_name text,
  tenant_slug text,
  branch_id uuid,
  branch_name text,
  currency text,
  online_ordering_enabled boolean,
  welcome text
)
language sql stable security definer set search_path = public
as $$
  select b.tenant_id, t.name, t.slug, b.id, b.name,
         coalesce(
           (select trim(both '"' from s.value::text)
            from public.settings s
            where s.tenant_id = b.tenant_id and s.scope = 'tenant' and s.key = 'currency'),
           'PKR'
         ),
         b.online_ordering_enabled, b.public_welcome
  from public.branches b
  join public.tenants t on t.id = b.tenant_id
  where b.public_token = p_token and b.is_active;
$$;

-- ---------- 1. settings ----------
create table if not exists public.ordering_settings (
  tenant_id uuid primary key references public.tenants (id) on delete cascade,
  busy_paused boolean not null default false,
  busy_note text check (busy_note is null or length(btrim(busy_note)) between 1 and 200),
  slot_interval_minutes smallint not null default 15 check (slot_interval_minutes between 5 and 120),
  lead_time_minutes smallint not null default 20 check (lead_time_minutes between 0 and 180),
  slot_horizon_days smallint not null default 2 check (slot_horizon_days between 1 and 14),
  otp_threshold_minor bigint not null default 500000 check (otp_threshold_minor >= 0),
  otp_attempts_limit smallint not null default 3 check (otp_attempts_limit between 1 and 20),
  tracking_whatsapp boolean not null default true,
  updated_at timestamptz not null default now()
);

alter table public.ordering_settings enable row level security;

drop policy if exists ordering_settings_select on public.ordering_settings;
create policy ordering_settings_select on public.ordering_settings for select
  using (tenant_id = public.auth_tenant_id());

-- ---------- 2. OTP challenges (code kabhi wapas nahi jata) ----------
create table if not exists public.order_otp (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  phone_hash text not null check (length(phone_hash) between 8 and 128),
  code_hash text not null check (length(code_hash) between 8 and 128),
  purpose text not null default 'order' check (purpose in ('order')),
  attempts smallint not null default 0 check (attempts >= 0),
  expires_at timestamptz not null,
  consumed_at timestamptz,
  created_at timestamptz not null default now(),
  unique (tenant_id, id)
);

create index if not exists order_otp_phone_idx on public.order_otp (tenant_id, phone_hash, created_at desc);

alter table public.order_otp enable row level security;

-- OTP rows audit hain: delete nahi hotin
drop rule if exists order_otp_no_delete on public.order_otp;
create rule order_otp_no_delete as on delete to public.order_otp do instead nothing;

-- ---------- 3. settings get / save ----------
create or replace function public.ordering_settings_get(p jsonb)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_tenant uuid := (p ->> 'tenant_id')::uuid;
  v_row public.ordering_settings;
begin
  select * into v_row from public.ordering_settings where tenant_id = v_tenant;

  return jsonb_build_object(
    'busy_paused', coalesce(v_row.busy_paused, false),
    'busy_note', v_row.busy_note,
    'slot_interval_minutes', coalesce(v_row.slot_interval_minutes, 15),
    'lead_time_minutes', coalesce(v_row.lead_time_minutes, 20),
    'slot_horizon_days', coalesce(v_row.slot_horizon_days, 2),
    'otp_threshold_minor', coalesce(v_row.otp_threshold_minor, 500000),
    'otp_attempts_limit', coalesce(v_row.otp_attempts_limit, 3),
    'tracking_whatsapp', coalesce(v_row.tracking_whatsapp, true)
  );
end
$$;

create or replace function public.ordering_settings_save(p jsonb)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_tenant uuid := (p ->> 'tenant_id')::uuid;
  v_note text := nullif(btrim(coalesce(p ->> 'busy_note', '')), '');
  v_interval smallint := coalesce((p ->> 'slot_interval_minutes')::smallint, 15);
  v_lead smallint := coalesce((p ->> 'lead_time_minutes')::smallint, 20);
  v_horizon smallint := coalesce((p ->> 'slot_horizon_days')::smallint, 2);
  v_threshold bigint := coalesce((p ->> 'otp_threshold_minor')::bigint, 500000);
  v_limit smallint := coalesce((p ->> 'otp_attempts_limit')::smallint, 3);
begin
  if not exists (select 1 from public.tenants where id = v_tenant) then
    raise exception 'tenant not found' using errcode = 'P0002';
  end if;
  if v_note is not null and length(v_note) > 200 then
    raise exception 'busy note is too long' using errcode = '22023';
  end if;
  if v_interval < 5 or v_interval > 120 then
    raise exception 'slot interval must be 5-120 minutes' using errcode = '22023';
  end if;
  if v_lead < 0 or v_lead > 180 then
    raise exception 'lead time must be 0-180 minutes' using errcode = '22023';
  end if;
  if v_horizon < 1 or v_horizon > 14 then
    raise exception 'slot horizon must be 1-14 days' using errcode = '22023';
  end if;
  if v_threshold < 0 then
    raise exception 'otp threshold cannot be negative' using errcode = '22023';
  end if;
  if v_limit < 1 or v_limit > 20 then
    raise exception 'otp attempts limit must be 1-20' using errcode = '22023';
  end if;

  insert into public.ordering_settings (
    tenant_id, busy_paused, busy_note, slot_interval_minutes, lead_time_minutes,
    slot_horizon_days, otp_threshold_minor, otp_attempts_limit, tracking_whatsapp, updated_at
  ) values (
    v_tenant,
    coalesce((p ->> 'busy_paused')::boolean, false),
    v_note, v_interval, v_lead, v_horizon, v_threshold, v_limit,
    coalesce((p ->> 'tracking_whatsapp')::boolean, true),
    now()
  )
  on conflict (tenant_id) do update set
    busy_paused = excluded.busy_paused,
    busy_note = excluded.busy_note,
    slot_interval_minutes = excluded.slot_interval_minutes,
    lead_time_minutes = excluded.lead_time_minutes,
    slot_horizon_days = excluded.slot_horizon_days,
    otp_threshold_minor = excluded.otp_threshold_minor,
    otp_attempts_limit = excluded.otp_attempts_limit,
    tracking_whatsapp = excluded.tracking_whatsapp,
    updated_at = now();

  return public.ordering_settings_get(jsonb_build_object('tenant_id', v_tenant));
end
$$;

-- ---------- 4. slots + live status (public) ----------
create or replace function public.site_ordering_status(p_tenant_slug text)
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_tenant public.tenants;
  v_settings public.ordering_settings;
begin
  select * into v_tenant from public.tenants where slug = lower(btrim(coalesce(p_tenant_slug, '')));
  if v_tenant.id is null or v_tenant.status in ('suspended', 'cancelled') then
    raise exception 'restaurant not found' using errcode = 'P0002';
  end if;

  select * into v_settings from public.ordering_settings where tenant_id = v_tenant.id;

  return jsonb_build_object(
    'busy', coalesce(v_settings.busy_paused, false),
    'note', v_settings.busy_note,
    'lead_time_minutes', coalesce(v_settings.lead_time_minutes, 20),
    'slot_interval_minutes', coalesce(v_settings.slot_interval_minutes, 15),
    'otp_threshold_minor', coalesce(v_settings.otp_threshold_minor, 500000)
  );
end
$$;

create or replace function public.site_order_slots(p jsonb)
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_tenant public.tenants;
  v_settings public.ordering_settings;
  v_days smallint;
  v_interval integer;
  v_lead integer;
  v_slots jsonb := '[]'::jsonb;
  v_at timestamptz;
  v_start timestamptz;
begin
  select * into v_tenant from public.tenants
  where slug = lower(btrim(coalesce(p ->> 'tenant_slug', '')));
  if v_tenant.id is null or v_tenant.status in ('suspended', 'cancelled') then
    raise exception 'restaurant not found' using errcode = 'P0002';
  end if;

  select * into v_settings from public.ordering_settings where tenant_id = v_tenant.id;
  if coalesce(v_settings.busy_paused, false) then
    return jsonb_build_object('slots', '[]'::jsonb, 'busy', true, 'note', v_settings.busy_note);
  end if;

  v_days := coalesce((p ->> 'days')::smallint, coalesce(v_settings.slot_horizon_days, 2));
  if v_days < 1 then v_days := 1; end if;
  if v_days > 14 then v_days := 14; end if;

  v_interval := coalesce(v_settings.slot_interval_minutes, 15)::integer;
  v_lead := coalesce(v_settings.lead_time_minutes, 20)::integer;

  v_start := now() + make_interval(mins => v_lead);
  -- agli interval boundary par round up
  v_start := date_trunc('hour', v_start)
    + make_interval(mins => v_interval * ceil(extract(minute from v_start)::numeric / v_interval)::integer);

  v_at := v_start;
  while v_at < now() + make_interval(days => v_days) loop
    v_slots := v_slots || jsonb_build_object(
      'at', v_at,
      'label', to_char(v_at, 'Dy HH24:MI')
    );
    v_at := v_at + make_interval(mins => v_interval);
  end loop;

  return jsonb_build_object('slots', v_slots, 'busy', false, 'note', null);
end
$$;

-- ---------- 5. risk-based OTP ----------
create or replace function public.site_otp_need(p jsonb)
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_tenant public.tenants;
  v_settings public.ordering_settings;
  v_total bigint := coalesce((p ->> 'total_minor')::bigint, 0);
  v_attempts integer := coalesce((p ->> 'recent_attempts')::integer, 0);
  v_threshold bigint;
  v_limit integer;
begin
  select * into v_tenant from public.tenants where slug = lower(btrim(coalesce(p ->> 'tenant_slug', '')));
  if v_tenant.id is null then
    raise exception 'restaurant not found' using errcode = 'P0002';
  end if;

  select * into v_settings from public.ordering_settings where tenant_id = v_tenant.id;
  v_threshold := coalesce(v_settings.otp_threshold_minor, 500000);
  v_limit := coalesce(v_settings.otp_attempts_limit, 3);

  return jsonb_build_object(
    'otp_required', (v_total >= v_threshold and v_threshold > 0) or v_attempts >= v_limit,
    'reason', case
      when v_attempts >= v_limit then 'attempts'

      when v_total >= v_threshold and v_threshold > 0 then 'amount'
      else null
    end,
    'threshold_minor', v_threshold
  );
end
$$;

create or replace function public.site_otp_issue(p jsonb)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_tenant public.tenants;
  v_phone_hash text := btrim(coalesce(p ->> 'phone_hash', ''));
  v_code text := btrim(coalesce(p ->> 'code', ''));
  v_id uuid;
begin
  select * into v_tenant from public.tenants where slug = lower(btrim(coalesce(p ->> 'tenant_slug', '')));
  if v_tenant.id is null then
    raise exception 'restaurant not found' using errcode = 'P0002';
  end if;
  if length(v_phone_hash) < 8 or length(v_code) < 4 then
    raise exception 'otp payload is not valid' using errcode = '22023';
  end if;

  insert into public.order_otp (tenant_id, phone_hash, code_hash, expires_at)
  values (v_tenant.id, v_phone_hash, md5(v_code), now() + interval '10 minutes')
  returning id into v_id;

  return jsonb_build_object('challenge_id', v_id, 'expires_in_seconds', 600);
end
$$;

create or replace function public.site_otp_verify(p jsonb)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_tenant uuid := (p ->> 'tenant_id')::uuid;
  v_id uuid := (p ->> 'challenge_id')::uuid;
  v_code text := btrim(coalesce(p ->> 'code', ''));
  v_row public.order_otp;
begin
  select * into v_row from public.order_otp
  where id = v_id and tenant_id = v_tenant;

  if v_row.id is null then
    raise exception 'challenge not found' using errcode = 'P0002';
  end if;
  if v_row.consumed_at is not null then
    raise exception 'code already used' using errcode = '22023';
  end if;
  if v_row.expires_at < now() then
    raise exception 'code expired' using errcode = '22023';
  end if;
  if v_row.attempts >= 5 then
    raise exception 'too many attempts' using errcode = '22023';
  end if;

  -- ghalat code par exception nahi (warna attempt count rollback ho jata hai):
  -- count barha kar jawab wapas jata hai, taake brute force ruk sake
  if v_row.code_hash <> md5(v_code) then
    update public.order_otp set attempts = attempts + 1 where id = v_id;
    return jsonb_build_object('ok', false, 'reason', 'wrong_code', 'attempts_left', greatest(4 - v_row.attempts, 0));
  end if;

  update public.order_otp set consumed_at = now(), attempts = attempts + 1 where id = v_id;

  return jsonb_build_object('ok', true);
end
$$;

-- ---------- 6. guest data: export + anonymize ----------
create or replace function public.site_data_export(p jsonb)
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_order public.orders;
  v_items jsonb;
begin
  select * into v_order from public.orders
  where public_token = nullif(btrim(coalesce(p ->> 'order_token', '')), '')::uuid;

  if v_order.id is null then
    raise exception 'order not found' using errcode = 'P0002';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'name', oi.name,
    'quantity_milli', oi.quantity_milli,
    'total_minor', oi.total_minor
  ) order by oi.line_no), '[]'::jsonb) into v_items
  from public.order_items oi where oi.order_id = v_order.id;

  return jsonb_build_object(
    'order_number', v_order.order_number,
    'created_at', v_order.created_at,
    'status', v_order.status,
    'customer_name', v_order.customer_name,
    'customer_phone', v_order.customer_phone,
    'notes', v_order.notes,
    'total_minor', v_order.total_minor,
    'currency', v_order.currency,
    'items', v_items
  );
end
$$;

create or replace function public.site_data_anonymize(p jsonb)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_order public.orders;
begin
  select * into v_order from public.orders
  where public_token = nullif(btrim(coalesce(p ->> 'order_token', '')), '')::uuid;

  if v_order.id is null then
    raise exception 'order not found' using errcode = 'P0002';
  end if;
  if v_order.status not in ('served', 'completed', 'voided') then
    raise exception 'order still open' using errcode = '22023';
  end if;

  -- naam/phone/notes hata dete hain; raqam aur order history waisi hi rehti hai (hisaab nahi bigadta)
  update public.orders
     set customer_name = null,
         customer_phone = null,
         notes = null
   where id = v_order.id;

  -- OTP rows audit ke liye rehti hain; sirf guest ka naam/phone/notes jata hai
  return jsonb_build_object('ok', true, 'order_id', v_order.id);
end
$$;

-- ---------- 7. grants ----------
revoke all on function public.branch_by_public_token(uuid) from public;
grant execute on function public.branch_by_public_token(uuid) to service_role;

revoke all on function public.public_order_slot_check(timestamptz) from public;
revoke all on function public.public_order_set_slot(uuid, timestamptz) from public;
revoke all on function public.ordering_settings_get(jsonb) from public;
revoke all on function public.ordering_settings_save(jsonb) from public;
revoke all on function public.site_ordering_status(text) from public;
revoke all on function public.site_order_slots(jsonb) from public;
revoke all on function public.site_otp_need(jsonb) from public;
revoke all on function public.site_otp_issue(jsonb) from public;
revoke all on function public.site_otp_verify(jsonb) from public;
revoke all on function public.site_data_export(jsonb) from public;
revoke all on function public.site_data_anonymize(jsonb) from public;

grant execute on function public.public_order_slot_check(timestamptz) to service_role;
grant execute on function public.public_order_set_slot(uuid, timestamptz) to service_role;
grant execute on function public.ordering_settings_get(jsonb) to authenticated, service_role;
grant execute on function public.ordering_settings_save(jsonb) to authenticated, service_role;
grant execute on function public.site_ordering_status(text) to anon, authenticated, service_role;
grant execute on function public.site_order_slots(jsonb) to anon, authenticated, service_role;
grant execute on function public.site_otp_need(jsonb) to anon, authenticated, service_role;
grant execute on function public.site_otp_issue(jsonb) to anon, authenticated, service_role;
grant execute on function public.site_otp_verify(jsonb) to anon, authenticated, service_role;
grant execute on function public.site_data_export(jsonb) to anon, authenticated, service_role;
grant execute on function public.site_data_anonymize(jsonb) to anon, authenticated, service_role;
