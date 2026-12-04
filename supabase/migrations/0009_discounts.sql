-- 0009_discounts.sql
-- Phase 5: discount codes (coupons) aur manager-approved manual discounts.
-- Discount hamesha DB par recompute hota hai — client jo bheje wo trust nahi hota.

-- ---------- coupons ----------
create table if not exists public.discounts (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  code text not null check (code = upper(code) and length(code) between 2 and 32),
  name text not null check (length(btrim(name)) between 1 and 80),
  kind text not null check (kind in ('percent', 'amount')),
  value_bps integer check (value_bps is null or (value_bps between 1 and 10000)),
  value_minor bigint check (value_minor is null or value_minor > 0),
  max_discount_minor bigint check (max_discount_minor is null or max_discount_minor > 0),
  min_order_minor bigint not null default 0 check (min_order_minor >= 0),
  max_uses integer check (max_uses is null or max_uses > 0),
  uses_count integer not null default 0 check (uses_count >= 0),
  starts_at timestamptz,
  ends_at timestamptz,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint discounts_value_kind check (
    (kind = 'percent' and value_bps is not null and value_minor is null)
    or (kind = 'amount' and value_minor is not null and value_bps is null)
  ),
  constraint discounts_window check (ends_at is null or starts_at is null or ends_at > starts_at),
  unique (tenant_id, code)
);

create index if not exists discounts_tenant_idx on public.discounts (tenant_id, is_active);

create table if not exists public.coupon_redemptions (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  discount_id uuid not null references public.discounts (id) on delete restrict,
  order_id uuid not null,
  code text not null,
  amount_minor bigint not null check (amount_minor >= 0),
  created_at timestamptz not null default now(),
  unique (tenant_id, order_id),
  unique (tenant_id, id),
  foreign key (tenant_id, order_id) references public.orders (tenant_id, id) on delete cascade
);

create index if not exists coupon_redemptions_discount_idx
  on public.coupon_redemptions (tenant_id, discount_id);

-- ---------- order columns ----------
alter table public.orders
  add column if not exists discount_code text,
  add column if not exists discount_kind text,
  add column if not exists discount_reason text;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'orders_discount_kind_check'
  ) then
    alter table public.orders
      add constraint orders_discount_kind_check
      check (discount_kind is null or discount_kind in ('coupon', 'manual'));
  end if;
end $$;

-- ---------- RLS ----------
alter table public.discounts enable row level security;
alter table public.coupon_redemptions enable row level security;

drop policy if exists discounts_all on public.discounts;
create policy discounts_all on public.discounts for all
  using (tenant_id = public.auth_tenant_id())
  with check (tenant_id = public.auth_tenant_id());

drop policy if exists coupon_redemptions_select on public.coupon_redemptions;
create policy coupon_redemptions_select on public.coupon_redemptions for select
  using (tenant_id = public.auth_tenant_id());

drop rule if exists coupon_redemptions_no_delete on public.coupon_redemptions;
create rule coupon_redemptions_no_delete as
  on delete to public.coupon_redemptions do instead nothing;

-- ---------- helpers ----------
create or replace function public.discount_amount_for(
  p_kind text,
  p_value_bps integer,
  p_value_minor bigint,
  p_max_discount_minor bigint,
  p_subtotal_minor bigint
) returns bigint
language sql immutable
as $$
  select case
    when p_subtotal_minor <= 0 then 0::bigint
    when p_kind = 'percent' then least(
      (p_subtotal_minor * coalesce(p_value_bps, 0) + 5000) / 10000,
      coalesce(p_max_discount_minor, p_subtotal_minor)
    )
    when p_kind = 'amount' then least(coalesce(p_value_minor, 0), p_subtotal_minor)
    else 0::bigint
  end;
$$;

create or replace function public.preview_discount(
  p_tenant uuid,
  p_code text,
  p_subtotal_minor bigint
) returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare
  v_code text := upper(btrim(coalesce(p_code, '')));
  v_row public.discounts;
  v_amount bigint;
begin
  if v_code = '' then
    return jsonb_build_object('ok', false, 'error', 'code_required');
  end if;

  select * into v_row from public.discounts
  where tenant_id = p_tenant and code = v_code;

  if not found then
    return jsonb_build_object('ok', false, 'error', 'unknown_code');
  end if;

  if not v_row.is_active then
    return jsonb_build_object('ok', false, 'error', 'inactive', 'name', v_row.name);
  end if;

  if v_row.starts_at is not null and now() < v_row.starts_at then
    return jsonb_build_object('ok', false, 'error', 'not_started', 'name', v_row.name);
  end if;

  if v_row.ends_at is not null and now() > v_row.ends_at then
    return jsonb_build_object('ok', false, 'error', 'expired', 'name', v_row.name);
  end if;

  if v_row.max_uses is not null and v_row.uses_count >= v_row.max_uses then
    return jsonb_build_object('ok', false, 'error', 'used_up', 'name', v_row.name);
  end if;

  if p_subtotal_minor < v_row.min_order_minor then
    return jsonb_build_object(
      'ok', false, 'error', 'minimum_order',
      'name', v_row.name, 'min_order_minor', v_row.min_order_minor
    );
  end if;

  v_amount := public.discount_amount_for(
    v_row.kind, v_row.value_bps, v_row.value_minor, v_row.max_discount_minor, p_subtotal_minor
  );

  if v_amount <= 0 then
    return jsonb_build_object('ok', false, 'error', 'no_discount', 'name', v_row.name);
  end if;

  return jsonb_build_object(
    'ok', true,
    'code', v_row.code,
    'name', v_row.name,
    'kind', v_row.kind,
    'discount_minor', v_amount,
    'label', case
      when v_row.kind = 'percent' then v_row.code || ' · ' || round(v_row.value_bps / 100.0, 2) || '% off'
      else v_row.code || ' · amount off'
    end
  );
end;
$$;

-- ---------- create order with discount ----------
create or replace function public.create_order_with_discount(p_payload jsonb)
returns table (
  created_order_id uuid,
  order_number bigint,
  idempotent boolean,
  discount_minor bigint,
  discount_kind text,
  discount_code text
)
language plpgsql security definer set search_path = public
as $$
declare
  v_tenant uuid := (p_payload ->> 'tenant_id')::uuid;
  v_subtotal bigint := coalesce((p_payload ->> 'subtotal_minor')::bigint, 0);
  v_discount bigint := coalesce((p_payload ->> 'discount_minor')::bigint, 0);
  v_code text := nullif(upper(btrim(coalesce(p_payload ->> 'discount_code', ''))), '');
  v_kind text := nullif(btrim(coalesce(p_payload ->> 'discount_kind', '')), '');
  v_reason text := btrim(coalesce(p_payload ->> 'discount_reason', ''));
  v_preview jsonb;
  v_expected bigint;
  v_discount_row public.discounts;
  v_created record;
  v_order uuid;
  v_number bigint;
  v_idempotent boolean;
  v_inserted boolean := false;
begin
  if v_discount < 0 then
    raise exception 'discount cannot be negative' using errcode = '23514';
  end if;

  if v_discount > v_subtotal then
    raise exception 'discount exceeds the order subtotal' using errcode = '23514';
  end if;

  if v_code is not null and v_kind = 'manual' then
    raise exception 'choose either a coupon code or a manual discount' using errcode = '23514';
  end if;

  if v_code is not null then
    v_preview := public.preview_discount(v_tenant, v_code, v_subtotal);

    if not coalesce((v_preview ->> 'ok')::boolean, false) then
      raise exception 'discount rejected: %', v_preview ->> 'error' using errcode = '23514';
    end if;

    v_expected := (v_preview ->> 'discount_minor')::bigint;

    if v_expected <> v_discount then
      raise exception 'discount amount mismatch: expected % but got %', v_expected, v_discount
        using errcode = '23514';
    end if;

    lock table public.discounts in row exclusive mode;

    select * into v_discount_row from public.discounts
    where tenant_id = v_tenant and code = v_code
    for update;

    if v_discount_row.max_uses is not null and v_discount_row.uses_count >= v_discount_row.max_uses then
      raise exception 'discount rejected: used_up' using errcode = '23514';
    end if;
  elsif v_kind = 'manual' then
    if v_discount <= 0 then
      raise exception 'manual discount must be greater than zero' using errcode = '23514';
    end if;
    if length(v_reason) < 3 then
      raise exception 'manual discount needs a reason' using errcode = '23514';
    end if;
  elsif v_discount > 0 then
    raise exception 'a discount needs a coupon code or a reason' using errcode = '23514';
  else
    v_kind := null;
  end if;

  select c.* into v_created from public.create_order(p_payload) c;
  v_order := v_created.order_id;
  v_number := v_created.order_number;
  v_idempotent := v_created.idempotent;

  update public.orders
  set discount_code = v_code,
      discount_kind = coalesce(v_kind, case when v_code is not null then 'coupon' end),
      discount_reason = nullif(v_reason, '')
  where id = v_order and tenant_id = v_tenant;

  if v_code is not null then
    insert into public.coupon_redemptions (tenant_id, discount_id, order_id, code, amount_minor)
    values (v_tenant, v_discount_row.id, v_order, v_code, v_discount)
    on conflict (tenant_id, order_id) do nothing
    returning true into v_inserted;

    if coalesce(v_inserted, false) then
      update public.discounts
      set uses_count = uses_count + 1, updated_at = now()
      where id = v_discount_row.id;
    end if;
  end if;

  return query select v_order, v_number, v_idempotent, v_discount,
    coalesce(v_kind, case when v_code is not null then 'coupon' end), v_code;
end;
$$;

-- ---------- coupon usage report ----------
create or replace function public.discount_usage(p_tenant uuid, p_limit integer default 20)
returns jsonb
language sql stable security definer set search_path = public
as $$
  with used as (
    select r.discount_id, count(*)::int as redemptions, coalesce(sum(r.amount_minor), 0)::bigint as amount_minor
    from public.coupon_redemptions r
    where r.tenant_id = p_tenant
    group by r.discount_id
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'discount_id', d.id,
    'code', d.code,
    'name', d.name,
    'is_active', d.is_active,
    'max_uses', d.max_uses,
    'uses_count', d.uses_count,
    'redemptions', coalesce(u.redemptions, 0),
    'amount_minor', coalesce(u.amount_minor, 0)
  ) order by coalesce(u.redemptions, 0) desc, d.code), '[]'::jsonb)
  from public.discounts d
  left join used u on u.discount_id = d.id
  where d.tenant_id = p_tenant
  limit greatest(1, least(p_limit, 100));
$$;

-- ---------- permissions ----------
revoke all on function public.preview_discount(uuid, text, bigint) from public;
revoke all on function public.create_order_with_discount(jsonb) from public;
revoke all on function public.discount_usage(uuid, integer) from public;

grant execute on function public.preview_discount(uuid, text, bigint) to service_role;
grant execute on function public.create_order_with_discount(jsonb) to service_role;
grant execute on function public.discount_usage(uuid, integer) to service_role;

-- ---------- seed demo coupons ----------
insert into public.discounts (
  tenant_id, code, name, kind, value_bps, value_minor, min_order_minor, max_uses
)
values
  ('11111111-1111-1111-1111-111111111111', 'EID10', 'Eid special 10%', 'percent', 1000, null, 0, null),
  ('11111111-1111-1111-1111-111111111111', 'FLAT100', 'Rs 100 off (Rs 500+)', 'amount', null, 10000, 50000, 100)
on conflict (tenant_id, code) do nothing;
