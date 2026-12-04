-- 0038_table_qr_w3.sql
-- Phase 46.5 — QR table (pack W3), signed `/t/<token>`.
--   * token ka payload (tenant + branch + table) TS mein verify hota hai (jose/HS256);
--     DB sirf data deta hai — is liye yahan ek hi entry point hai.
--   * rounds: table session ke orders (mojooda orders/session schema par)
--   * order-again: pichle order ki lines (refill policy ke mutabiq)
--   * staff approval setting
--   * abuse limits: per table per interval

-- ---------- 1. staff approval setting ----------
alter table public.ordering_settings
  add column if not exists qr_staff_approval boolean not null default false;

alter table public.ordering_settings
  add column if not exists qr_max_rounds_per_hour smallint not null default 6;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'ordering_settings_qr_rounds_chk') then
    alter table public.ordering_settings
      add constraint ordering_settings_qr_rounds_chk check (qr_max_rounds_per_hour between 1 and 40);
  end if;
end
$$;

-- ---------- 1b. settings RPCs mein QR fields ----------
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
    'tracking_whatsapp', coalesce(v_row.tracking_whatsapp, true),
    'qr_staff_approval', coalesce(v_row.qr_staff_approval, false),
    'qr_max_rounds_per_hour', coalesce(v_row.qr_max_rounds_per_hour, 6)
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
  v_rounds smallint := coalesce((p ->> 'qr_max_rounds_per_hour')::smallint, 6);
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
  if v_rounds < 1 or v_rounds > 40 then
    raise exception 'qr rounds limit must be 1-40' using errcode = '22023';
  end if;

  insert into public.ordering_settings (
    tenant_id, busy_paused, busy_note, slot_interval_minutes, lead_time_minutes,
    slot_horizon_days, otp_threshold_minor, otp_attempts_limit, tracking_whatsapp,
    qr_staff_approval, qr_max_rounds_per_hour, updated_at
  ) values (
    v_tenant,
    coalesce((p ->> 'busy_paused')::boolean, false),
    v_note, v_interval, v_lead, v_horizon, v_threshold, v_limit,
    coalesce((p ->> 'tracking_whatsapp')::boolean, true),
    coalesce((p ->> 'qr_staff_approval')::boolean, false),
    v_rounds,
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
    qr_staff_approval = excluded.qr_staff_approval,
    qr_max_rounds_per_hour = excluded.qr_max_rounds_per_hour,
    updated_at = now();

  return public.ordering_settings_get(jsonb_build_object('tenant_id', v_tenant));
end
$$;

revoke all on function public.ordering_settings_get(jsonb) from public;
revoke all on function public.ordering_settings_save(jsonb) from public;
grant execute on function public.ordering_settings_get(jsonb) to authenticated, service_role;
grant execute on function public.ordering_settings_save(jsonb) to authenticated, service_role;

-- ---------- 2. QR abuse log ----------
create table if not exists public.qr_attempts (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  branch_id uuid,
  table_id uuid,
  outcome text not null check (outcome in ('opened', 'rejected', 'rate_limited')),
  reason text,
  ip_hash text,
  created_at timestamptz not null default now()
);

create index if not exists qr_attempts_table_idx
  on public.qr_attempts (tenant_id, table_id, created_at desc);

alter table public.qr_attempts enable row level security;

drop policy if exists qr_attempts_select on public.qr_attempts;
create policy qr_attempts_select on public.qr_attempts for select
  using (tenant_id = public.auth_tenant_id());

drop rule if exists qr_attempts_no_delete on public.qr_attempts;
create rule qr_attempts_no_delete as
  on delete to public.qr_attempts do instead nothing;

-- ---------- 3. token context (sirf verified ids se) ----------
create or replace function public.table_qr_context(p jsonb)
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_tenant uuid := nullif(btrim(coalesce(p ->> 'tenant_id', '')), '')::uuid;
  v_branch uuid := nullif(btrim(coalesce(p ->> 'branch_id', '')), '')::uuid;
  v_table uuid := nullif(btrim(coalesce(p ->> 'table_id', '')), '')::uuid;
  v_t public.tenants;
  v_b public.branches;
  v_dt public.dining_tables;
  v_settings public.ordering_settings;
  v_session public.table_sessions;
begin
  if v_tenant is null or v_branch is null or v_table is null then
    raise exception 'token is not complete' using errcode = '22023';
  end if;

  select * into v_t from public.tenants where id = v_tenant;
  if v_t.id is null or v_t.status in ('suspended', 'cancelled') then
    raise exception 'restaurant not found' using errcode = 'P0002';
  end if;

  select * into v_b from public.branches
  where id = v_branch and tenant_id = v_tenant and is_active;
  if v_b.id is null then
    raise exception 'branch not found' using errcode = 'P0002';
  end if;

  select * into v_dt from public.dining_tables
  where id = v_table and tenant_id = v_tenant and branch_id = v_branch and is_active;
  if v_dt.id is null then
    raise exception 'table not found' using errcode = 'P0002';
  end if;

  select * into v_settings from public.ordering_settings where tenant_id = v_tenant;

  select * into v_session from public.table_sessions
  where tenant_id = v_tenant and table_id = v_table and status = 'open'
  order by opened_at desc limit 1;

  return jsonb_build_object(
    'tenant_id', v_t.id,
    'tenant_name', v_t.name,
    'tenant_slug', v_t.slug,
    'branch_id', v_b.id,
    'branch_name', v_b.name,
    'branch_public_token', v_b.public_token,
    'online_ordering', v_b.online_ordering_enabled,
    'table_id', v_dt.id,
    'table_code', v_dt.code,
    'table_name', v_dt.name,
    'seats', v_dt.seats,
    'session_id', v_session.id,
    'session_opened_at', v_session.opened_at,
    'session_expires_at', v_session.expires_at,
    'guest_count', v_session.guest_count,
    'staff_approval', coalesce(v_settings.qr_staff_approval, false),
    'max_rounds_per_hour', coalesce(v_settings.qr_max_rounds_per_hour, 6)
  );
end
$$;

-- ---------- 4. rounds + abuse limit ----------
create or replace function public.table_qr_rounds(p jsonb)
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_tenant uuid := nullif(btrim(coalesce(p ->> 'tenant_id', '')), '')::uuid;
  v_table uuid := nullif(btrim(coalesce(p ->> 'table_id', '')), '')::uuid;
  v_settings public.ordering_settings;
  v_rounds jsonb;
  v_recent integer;
  v_limit integer;
begin
  select * into v_settings from public.ordering_settings where tenant_id = v_tenant;
  v_limit := coalesce(v_settings.qr_max_rounds_per_hour, 6);

  select coalesce(jsonb_agg(jsonb_build_object(
    'order_id', o.id,
    'order_number', o.order_number,
    'status', o.status,
    'total_minor', o.total_minor,
    'created_at', o.created_at,
    'public_token', o.public_token,
    'paid_minor', coalesce((
      select sum(p.amount_minor) from public.order_payments p
      where p.tenant_id = o.tenant_id and p.order_id = o.id and p.status = 'captured'
    ), 0)
  ) order by o.created_at desc), '[]'::jsonb) into v_rounds
  from public.orders o
  where o.tenant_id = v_tenant
    and o.table_id = v_table
    and o.created_at > now() - interval '12 hours'
    and o.status <> 'voided';

  select count(*) into v_recent
  from public.orders o
  where o.tenant_id = v_tenant
    and o.table_id = v_table
    and o.created_at > now() - interval '1 hour'
    and o.status <> 'voided';

  return jsonb_build_object(
    'rounds', v_rounds,
    'rounds_last_hour', v_recent,
    'rounds_limit', v_limit,
    'can_order', v_recent < v_limit
  );
end
$$;

-- ---------- 5. order again (refill policy ke saath) ----------
create or replace function public.table_last_order(p jsonb)
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_tenant uuid := nullif(btrim(coalesce(p ->> 'tenant_id', '')), '')::uuid;
  v_table uuid := nullif(btrim(coalesce(p ->> 'table_id', '')), '')::uuid;
  v_order public.orders;
  v_items jsonb;
begin
  select * into v_order from public.orders
  where tenant_id = v_tenant and table_id = v_table and status not in ('voided')
  order by created_at desc limit 1;

  if v_order.id is null then
    return jsonb_build_object('order_id', null, 'items', '[]'::jsonb);
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'item_id', oi.menu_item_id,
    'name', oi.name,
    'quantity_milli', oi.quantity_milli,
    'price_minor', oi.unit_price_minor,
    'refill_policy', mi.refill_policy,
    'refill_limit', mi.refill_limit,
    'refill_discount_percent', mi.refill_discount_percent,
    -- free_limited: poora refill sirf limit tak; uske baad qeemat lagti hai
    'refill_allowed_qty_milli', case
      when mi.refill_policy = 'none' then 0
      when mi.refill_policy = 'free_unlimited' then oi.quantity_milli
      when mi.refill_policy = 'free_limited' then least(oi.quantity_milli, coalesce(mi.refill_limit, 1) * 1000)
      when mi.refill_policy = 'discounted' then oi.quantity_milli
      else 0
    end
  ) order by oi.line_no), '[]'::jsonb) into v_items
  from public.order_items oi
  left join public.menu_items mi on mi.id = oi.menu_item_id and mi.tenant_id = oi.tenant_id
  where oi.order_id = v_order.id and oi.menu_item_id is not null;

  return jsonb_build_object(
    'order_id', v_order.id,
    'order_number', v_order.order_number,
    'items', v_items
  );
end
$$;

-- ---------- 6. abuse log ----------
create or replace function public.qr_log_attempt(p jsonb)
returns void
language plpgsql security definer set search_path = public as $$
begin
  insert into public.qr_attempts (tenant_id, branch_id, table_id, outcome, reason, ip_hash)
  values (
    (p ->> 'tenant_id')::uuid,
    nullif(btrim(coalesce(p ->> 'branch_id', '')), '')::uuid,
    nullif(btrim(coalesce(p ->> 'table_id', '')), '')::uuid,
    coalesce(nullif(btrim(coalesce(p ->> 'outcome', '')), ''), 'opened'),
    nullif(btrim(coalesce(p ->> 'reason', '')), ''),
    nullif(btrim(coalesce(p ->> 'ip_hash', '')), '')
  );
end
$$;

-- ---------- 7. grants ----------
revoke all on function public.table_qr_context(jsonb) from public;
revoke all on function public.table_qr_rounds(jsonb) from public;
revoke all on function public.table_last_order(jsonb) from public;
revoke all on function public.qr_log_attempt(jsonb) from public;

grant execute on function public.table_qr_context(jsonb) to anon, authenticated, service_role;
grant execute on function public.table_qr_rounds(jsonb) to anon, authenticated, service_role;
grant execute on function public.table_last_order(jsonb) to anon, authenticated, service_role;
grant execute on function public.qr_log_attempt(jsonb) to service_role;
