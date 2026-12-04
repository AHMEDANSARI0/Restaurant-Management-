-- 0010_public_ordering.sql
-- Phase 7: public QR menu aur guest (online) ordering.
-- Guest order ka price server par recompute hota hai; public token se hi access milta hai.

-- ---------- branch public link ----------
alter table public.branches
  add column if not exists public_token uuid not null default gen_random_uuid(),
  add column if not exists online_ordering_enabled boolean not null default false,
  add column if not exists public_welcome text;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'branches_public_token_key'
  ) then
    alter table public.branches add constraint branches_public_token_key unique (public_token);
  end if;
end $$;

create index if not exists branches_public_token_idx on public.branches (public_token);

-- ---------- order public token (status page) ----------
alter table public.orders
  add column if not exists public_token uuid;

create index if not exists orders_public_token_idx
  on public.orders (public_token) where public_token is not null;

-- ---------- QR order log (abuse guard + analytics) ----------
create table if not exists public.public_order_attempts (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  branch_id uuid not null,
  ip_hash text,
  outcome text not null check (outcome in ('created', 'rejected')),
  reason text,
  created_at timestamptz not null default now()
);

create index if not exists public_order_attempts_idx
  on public.public_order_attempts (tenant_id, ip_hash, created_at desc);

alter table public.public_order_attempts enable row level security;

drop policy if exists public_order_attempts_select on public.public_order_attempts;
create policy public_order_attempts_select on public.public_order_attempts for select
  using (tenant_id = public.auth_tenant_id());

drop rule if exists public_order_attempts_no_delete on public.public_order_attempts;
create rule public_order_attempts_no_delete as
  on delete to public.public_order_attempts do instead nothing;

-- ---------- helpers ----------
create or replace function public.branch_by_public_token(p_token uuid)
returns table (
  tenant_id uuid,
  tenant_name text,
  branch_id uuid,
  branch_name text,
  currency text,
  online_ordering_enabled boolean,
  welcome text
)
language sql stable security definer set search_path = public
as $$
  select b.tenant_id, t.name, b.id, b.name,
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

create or replace function public.log_public_order_attempt(
  p_tenant uuid,
  p_branch uuid,
  p_ip_hash text,
  p_outcome text,
  p_reason text default null
) returns void
language sql security definer set search_path = public
as $$
  insert into public.public_order_attempts (tenant_id, branch_id, ip_hash, outcome, reason)
  values (p_tenant, p_branch, p_ip_hash, p_outcome, p_reason);
$$;

create or replace function public.public_order_count_recent(
  p_tenant uuid,
  p_ip_hash text,
  p_window interval default interval '1 hour'
) returns int
language sql stable security definer set search_path = public
as $$
  select count(*)::int
  from public.public_order_attempts
  where tenant_id = p_tenant
    and ip_hash = p_ip_hash
    and created_at > now() - p_window;
$$;

-- ---------- guest order ----------
create or replace function public.create_public_order(p_payload jsonb)
returns table (order_id uuid, order_number integer, public_token uuid, tenant_id uuid, branch_id uuid)
language plpgsql security definer set search_path = public
as $$
declare
  v_token uuid := nullif(p_payload ->> 'public_token', '')::uuid;
  v_branch record;
  v_payload jsonb;
  v_created record;
  v_public_token uuid := gen_random_uuid();
  v_name text := btrim(coalesce(p_payload ->> 'customer_name', ''));
  v_phone text := btrim(coalesce(p_payload ->> 'customer_phone', ''));
  v_type text := coalesce(p_payload ->> 'order_type', 'takeaway');
  v_table text := nullif(btrim(coalesce(p_payload ->> 'table_label', '')), '');
begin
  if v_token is null then
    raise exception 'public_token is required' using errcode = '22023';
  end if;

  select * into v_branch from public.branch_by_public_token(v_token);
  if not found then
    raise exception 'public link is invalid or inactive' using errcode = 'P0002';
  end if;

  if not v_branch.online_ordering_enabled then
    raise exception 'online ordering is turned off for this branch' using errcode = '23514';
  end if;

  if v_type not in ('dine_in', 'takeaway', 'pickup', 'delivery') then
    raise exception 'unknown order type %', v_type using errcode = '22023';
  end if;

  if length(v_phone) < 7 then
    raise exception 'a phone number is required for online orders' using errcode = '23514';
  end if;

  if v_name = '' then
    raise exception 'a name is required for online orders' using errcode = '23514';
  end if;

  v_payload := p_payload
    || jsonb_build_object(
      'tenant_id', v_branch.tenant_id,
      'branch_id', v_branch.branch_id,
      'source', 'qr',
      'status', coalesce(p_payload ->> 'status', 'sent_to_kitchen'),
      'customer_name', v_name,
      'customer_phone', v_phone,
      'order_type', v_type,
      'table_label', v_table
    );

  select c.* into v_created from public.create_order(v_payload) c;

  update public.orders
  set public_token = v_public_token
  where id = v_created.order_id;

  return query select v_created.order_id, v_created.order_number, v_public_token,
    v_branch.tenant_id, v_branch.branch_id;
end;
$$;

create or replace function public.public_order_status(p_token uuid)
returns jsonb
language sql stable security definer set search_path = public
as $$
  select jsonb_build_object(
    'order_number', o.order_number,
    'status', o.status,
    'order_type', o.order_type,
    'table_label', o.table_label,
    'currency', o.currency,
    'currency_exponent', o.currency_exponent,
    'total_minor', o.total_minor,
    'placed_at', o.created_at,
    'branch_name', b.name,
    'tenant_name', t.name,
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
        'name', i.name,
        'quantity_milli', i.quantity_milli,
        'total_minor', i.total_minor
      ) order by i.line_no)
      from public.order_items i
      where i.order_id = o.id
    ), '[]'::jsonb)
  )
  from public.orders o
  join public.branches b on b.id = o.branch_id
  join public.tenants t on t.id = o.tenant_id
  where o.public_token = p_token;
$$;

-- ---------- permissions ----------
revoke all on function public.branch_by_public_token(uuid) from public;
revoke all on function public.log_public_order_attempt(uuid, uuid, text, text, text) from public;
revoke all on function public.public_order_count_recent(uuid, text, interval) from public;
revoke all on function public.create_public_order(jsonb) from public;
revoke all on function public.public_order_status(uuid) from public;

grant execute on function public.branch_by_public_token(uuid) to service_role;
grant execute on function public.log_public_order_attempt(uuid, uuid, text, text, text) to service_role;
grant execute on function public.public_order_count_recent(uuid, text, interval) to service_role;
grant execute on function public.create_public_order(jsonb) to service_role;
grant execute on function public.public_order_status(uuid) to service_role;

-- demo branch ke liye online ordering on
update public.branches
set online_ordering_enabled = true,
    public_welcome = 'Table se order karein — khana tayyar hone par staff aap ko bata dega.'
where tenant_id = '11111111-1111-1111-1111-111111111111';
