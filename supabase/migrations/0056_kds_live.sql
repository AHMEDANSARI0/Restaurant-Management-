-- Phase 53 (M4) — live kitchen: station routing, rush flag, KDS state per ticket.
--
-- Kya jodta hai:
--   * menu_items.station — har dish kis station par banti hai (kitchen/grill/fry/drinks/dessert),
--     is liye ticket usi station ki screen par jata hai (spec §6.3).
--   * orders.kds_priority — rush/priority flag, KDS par sab se pehle.
--   * kds_set_priority() — audited flag change.
--
-- KDS ka stage machine (received → accepted → preparing → ready → served/out_for_delivery →
-- completed, plus cancelled) TypeScript mein hai aur orders.status ke saath map hota hai;
-- har tabdeeli pehle se mojood append-only `order_status_events` mein likhi jati hai.
-- Is liye yahan koi naya status column nahi — do sach ki jagah nahi banai.

-- ---------- 1. dish → station ----------
alter table public.menu_items
  add column if not exists station text not null default 'kitchen';

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'menu_items_station_check'
  ) then
    alter table public.menu_items
      add constraint menu_items_station_check
      check (station in ('kitchen', 'grill', 'fry', 'drinks', 'dessert'));
  end if;
end $$;

create index if not exists menu_items_station_idx
  on public.menu_items (tenant_id, station);

comment on column public.menu_items.station is
  'Phase 53 — kitchen station; KDS ticket sirf usi station par dikhta hai.';

-- ---------- 2. rush / priority ----------
alter table public.orders
  add column if not exists kds_priority boolean not null default false;

create index if not exists orders_kds_priority_idx
  on public.orders (tenant_id, branch_id, created_at)
  where kds_priority = true;

create or replace function public.kds_set_priority(
  p_order uuid,
  p_priority boolean,
  p_actor uuid default null
) returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_tenant uuid;
  v_status text;
begin
  select tenant_id, status into v_tenant, v_status
    from public.orders where id = p_order for update;

  if v_tenant is null then
    raise exception 'kds_set_priority: order % nahi mila', p_order using errcode = 'P0002';
  end if;

  if v_status in ('completed', 'voided') then
    raise exception 'kds_set_priority: band order (%) par flag nahi lagta', v_status using errcode = '23514';
  end if;

  update public.orders
     set kds_priority = p_priority, updated_at = now()
   where id = p_order;

  insert into public.order_status_events (tenant_id, order_id, from_status, to_status, reason, changed_by)
  values (
    v_tenant, p_order, v_status, v_status,
    case when p_priority then 'kds_priority_on' else 'kds_priority_off' end,
    p_actor
  );

  return p_priority;
end;
$$;

revoke all on function public.kds_set_priority(uuid, boolean, uuid) from public;
grant execute on function public.kds_set_priority(uuid, boolean, uuid) to service_role;

-- ---------- 3. station-wise kitchen load (owner ke liye ek chhota view) ----------
create or replace view public.kds_station_load
  with (security_invoker = true) as
  select o.tenant_id,
         o.branch_id,
         coalesce(mi.station, 'kitchen') as station,
         count(*) filter (where o.status in ('open', 'sent_to_kitchen')) as open_lines
    from public.orders o
    join public.order_items i on i.order_id = o.id and i.tenant_id = o.tenant_id
    left join public.menu_items mi on mi.id = i.menu_item_id and mi.tenant_id = o.tenant_id
   where o.is_training = false
   group by 1, 2, 3;

comment on view public.kds_station_load is
  'Phase 53 — kis station par kitna kaam khara hai (dashboard/owner ke liye).';

grant select on public.kds_station_load to service_role, authenticated;
