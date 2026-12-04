-- 0022_delivery.sql
-- Phase 37: delivery — rider ko order dena aur customer ko live halat.
--
-- Design:
--   * Delivery order pehle se mojood hai (`orders.order_type = 'delivery'`), magar
--     uska pata kahin likha nahi jata tha. Yahan pata add hota hai.
--   * `delivery_runs` = "is order ko kaun le kar gaya". Aik order ka aik hi run
--     (`unique (tenant_id, order_id)`) — dobara assign karne par wahi row update
--     hoti hai, tareekh mein do entries nahi banti.
--   * `token` = rider ka link. Rider ko login/PIN nahi seekhna parta; uske phone
--     par jo link khulta hai usi se wo "picked / on the way / delivered" dabata hai.
--     Token random hai (32 hex), guess nahi ho sakta.
--   * Halat ka safar aik taraf: assigned → picked → on_way → delivered (ya failed).

-- ---------- 0. preflight ----------
do $$
begin
  if to_regclass('public.orders') is null then
    raise exception '0004_orders.sql pehle chalayein — orders table mojood nahi'
      using hint = 'Migrations tarteeb se chalayein (0001 → 0022).';
  end if;
  if to_regclass('public.profiles') is null then
    raise exception '0001_foundation.sql pehle chalayein — profiles table mojood nahi';
  end if;
end
$$;

-- ---------- 1. delivery ka pata ----------
alter table public.orders add column if not exists delivery_address text;
alter table public.orders add column if not exists delivery_landmark text;

comment on column public.orders.delivery_address is
  'Phase 37: delivery order ka poora pata (customer ne diya).';
comment on column public.orders.delivery_landmark is
  'Phase 37: rider ke liye nishan ("masjid ke samne, peeli building").';

-- ---------- 2. delivery_runs ----------
create table if not exists public.delivery_runs (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  branch_id uuid not null,
  order_id uuid not null,
  rider_profile_id uuid,
  status text not null default 'assigned'
    check (status in ('assigned', 'picked', 'on_way', 'delivered', 'failed')),
  token text not null,
  eta_minutes integer check (eta_minutes is null or eta_minutes between 1 and 240),
  note text,
  assigned_at timestamptz not null default now(),
  picked_at timestamptz,
  delivered_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, id),
  unique (tenant_id, order_id),
  unique (token),
  foreign key (tenant_id, branch_id)
    references public.branches (tenant_id, id) on delete restrict,
  foreign key (tenant_id, order_id)
    references public.orders (tenant_id, id) on delete cascade,
  foreign key (tenant_id, rider_profile_id)
    references public.profiles (tenant_id, id) on delete set null
);

create index if not exists delivery_runs_board_idx
  on public.delivery_runs (tenant_id, branch_id, status, assigned_at desc);

create index if not exists delivery_runs_rider_idx
  on public.delivery_runs (tenant_id, rider_profile_id, status)
  where rider_profile_id is not null;

create trigger delivery_runs_updated_at before update on public.delivery_runs
  for each row execute function public.set_updated_at();

comment on table public.delivery_runs is
  'Phase 37: delivery order ka rider + halat. Token se rider ka phone page khulta hai.';

-- ---------- 3. RLS ----------
alter table public.delivery_runs enable row level security;

drop policy if exists delivery_runs_select on public.delivery_runs;
create policy delivery_runs_select on public.delivery_runs for select
  using (
    tenant_id = public.auth_tenant_id()
    and (
      public.auth_role() in ('owner', 'manager', 'cashier', 'waiter')
      or rider_profile_id in (select id from public.profiles where auth_user_id = auth.uid())
    )
  );

drop policy if exists delivery_runs_write on public.delivery_runs;
create policy delivery_runs_write on public.delivery_runs for all
  using (tenant_id = public.auth_tenant_id() and public.auth_role() in ('owner', 'manager', 'cashier'))
  with check (tenant_id = public.auth_tenant_id() and public.auth_role() in ('owner', 'manager', 'cashier'));

-- Rider sirf apni run ki halat badal sakta hai (paisa/pata nahi chhed sakta).
drop policy if exists delivery_runs_rider_update on public.delivery_runs;
create policy delivery_runs_rider_update on public.delivery_runs for update
  using (
    tenant_id = public.auth_tenant_id()
    and rider_profile_id in (select id from public.profiles where auth_user_id = auth.uid())
  )
  with check (
    tenant_id = public.auth_tenant_id()
    and rider_profile_id in (select id from public.profiles where auth_user_id = auth.uid())
  );

-- ---------- 4. halat badalne ka function (aik jagah, qawaid ke saath) ----------
-- UI se seedha update nahi hota: sirf yeh function, taake ghalat safar na ho
-- (delivered se wapas on_way nahi).
create or replace function public.delivery_set_status(
  p_token text,
  p_status text,
  p_note text default null
) returns public.delivery_runs
language plpgsql
security definer
set search_path = public
as $$
declare
  run public.delivery_runs;
begin
  select * into run from public.delivery_runs where token = p_token for update;

  if run.id is null then
    raise exception 'delivery run not found' using errcode = 'P0002';
  end if;

  if p_status not in ('assigned', 'picked', 'on_way', 'delivered', 'failed') then
    raise exception 'invalid status: %', p_status using errcode = '22023';
  end if;

  -- delivered/failed ke baad kuch nahi badalta
  if run.status in ('delivered', 'failed') and p_status <> run.status then
    raise exception 'run already %', run.status using errcode = '22023';
  end if;

  update public.delivery_runs
  set status = p_status,
      note = coalesce(p_note, note),
      picked_at = case when p_status in ('picked', 'on_way') and picked_at is null then now() else picked_at end,
      delivered_at = case when p_status = 'delivered' then now() else delivered_at end,
      updated_at = now()
  where id = run.id
  returning * into run;

  -- delivery mukammal → order bhi band (agar khula hai)
  if p_status = 'delivered' then
    update public.orders
    set status = 'completed'
    where tenant_id = run.tenant_id and id = run.order_id and status not in ('completed', 'voided');
  end if;

  return run;
end
$$;

revoke all on function public.delivery_set_status(text, text, text) from public;
grant execute on function public.delivery_set_status(text, text, text) to authenticated, service_role;

comment on function public.delivery_set_status(text, text, text) is
  'Phase 37: rider token se halat badalta hai (delivered par order bhi completed).';
