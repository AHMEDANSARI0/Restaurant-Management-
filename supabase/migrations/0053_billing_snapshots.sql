-- 0053_billing_snapshots.sql
-- Phase 50 (M1) — billingVersion ke sath snapshot + idempotency.
--
-- Design:
--   * `order_billing_snapshots`: har naye order ka poora billing result (version + settings snapshot + totals)
--     JSONB mein. Purane orders ke paas yeh row nahi hoti — unka hisaab `orders` ke apne columns mein hai
--     aur woh **kabhi dobara compute nahi hote** (spec §5).
--   * Snapshot **immutable** hai: update/delete par trigger error deta hai. Correction ka raasta naya
--     version/refund hai, purana record chhedna nahi.
--   * `billing_idempotency`: replay (same key) dobara order/payment/refund nahi banata — unique key.
--   * RLS: tenant apna snapshot dekhta hai; likhna sirf service role se (server route), client se nahi.

-- ---------- 0. preflight ----------
do $$
begin
  if to_regclass('public.orders') is null then
    raise exception '0004_orders.sql pehle chalayein — orders table mojood nahi';
  end if;
end
$$;

-- ---------- 1. snapshots ----------
create table if not exists public.order_billing_snapshots (
  order_id uuid primary key references public.orders (id) on delete cascade,
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  branch_id uuid not null references public.branches (id) on delete cascade,
  billing_version smallint not null check (billing_version >= 1),
  totals jsonb not null,
  settings jsonb not null default '{}'::jsonb,
  lines jsonb not null default '[]'::jsonb,
  computed_at timestamptz not null default now()
);

create index if not exists order_billing_snapshots_tenant_idx
  on public.order_billing_snapshots (tenant_id, computed_at desc);

-- ---------- 2. immutability ----------
create or replace function public.billing_snapshot_immutable()
returns trigger
language plpgsql
as $$
begin
  raise exception 'billing snapshot immutable hai (order %, version %) — naya version/refund banayein',
    coalesce(old.order_id, new.order_id), coalesce(old.billing_version, new.billing_version)
    using errcode = '23514';
end;
$$;

drop trigger if exists order_billing_snapshots_no_update on public.order_billing_snapshots;
create trigger order_billing_snapshots_no_update
  before update or delete on public.order_billing_snapshots
  for each row execute function public.billing_snapshot_immutable();

-- ---------- 3. idempotency ----------
create table if not exists public.billing_idempotency (
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  idempotency_key text not null check (length(idempotency_key) between 8 and 200),
  kind text not null check (kind in ('order', 'payment', 'refund', 'credit_note')),
  entity_id uuid not null,
  created_at timestamptz not null default now(),
  primary key (tenant_id, idempotency_key, kind)
);

-- ---------- 4. RLS ----------
alter table public.order_billing_snapshots enable row level security;
alter table public.billing_idempotency enable row level security;

drop policy if exists order_billing_snapshots_select on public.order_billing_snapshots;
create policy order_billing_snapshots_select on public.order_billing_snapshots for select
  using (tenant_id = public.auth_tenant_id() or public.is_platform_admin());

drop policy if exists billing_idempotency_select on public.billing_idempotency;
create policy billing_idempotency_select on public.billing_idempotency for select
  using (tenant_id = public.auth_tenant_id() or public.is_platform_admin());

-- ---------- 5. verification ----------
do $$
declare
  v_has_trigger boolean;
begin
  select exists (
    select 1 from pg_trigger
     where tgname = 'order_billing_snapshots_no_update'
       and tgrelid = 'public.order_billing_snapshots'::regclass
  ) into v_has_trigger;

  if not v_has_trigger then
    raise exception '0053: immutability trigger nahi bana';
  end if;
end
$$;
