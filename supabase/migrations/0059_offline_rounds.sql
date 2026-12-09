-- 0059_offline_rounds.sql
-- Phase 56 — offline day + round grouping.
--
-- Kyun: POS par round hote hain (pehle khana, phir chai, phir mithai). Draft par
-- `sent_round` pehle se tha, magar order ban jane ke baad wo round gum ho jata tha —
-- is liye KDS ek hi ticket par sab kuch ek sath dikhata tha.
--
-- Yahan:
--   1. `order_items.sent_round` — line kis round mein kitchen gayi (default 1).
--   2. `order_set_line_round(tenant, order, line_ids, round)` — POS/online order
--      banane ke baad rounds stamp karta hai (service_role only).
--   3. `order_rounds(tenant, order)` — ek order ke rounds (KDS grouping ke liye).
--
-- Koi purana data nahi badalta: purani lines apne aap round 1 ho jati hain.

alter table public.order_items
  add column if not exists sent_round smallint not null default 1;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'order_items_sent_round_check'
  ) then
    alter table public.order_items
      add constraint order_items_sent_round_check check (sent_round between 1 and 99);
  end if;
end $$;

create index if not exists order_items_round_idx
  on public.order_items (tenant_id, order_id, sent_round);

-- ---------- 1. rounds stamp karna ----------
create or replace function public.order_set_line_round(
  p_tenant uuid,
  p_order uuid,
  p_line_ids uuid[],
  p_round integer
) returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_count integer;
  v_round integer := coalesce(p_round, 1);
begin
  if p_tenant is null or p_order is null then
    raise exception 'tenant aur order chahiye' using errcode = '22023';
  end if;
  if v_round < 1 or v_round > 99 then
    raise exception 'round 1 se 99 ke darmiyan hona chahiye' using errcode = '22023';
  end if;
  if p_line_ids is null or array_length(p_line_ids, 1) is null then
    raise exception 'koi line nahi di gayi' using errcode = '22023';
  end if;

  if not exists (
    select 1 from public.orders where id = p_order and tenant_id = p_tenant
  ) then
    raise exception 'order % is tenant ka nahi', p_order using errcode = 'P0002';
  end if;

  with chosen as (
    select id from public.order_items
     where tenant_id = p_tenant and order_id = p_order and id = any (p_line_ids)
  )
  select count(*) into v_count from chosen;

  if v_count <> array_length(p_line_ids, 1) then
    raise exception 'kuch lines is order ki nahi hain' using errcode = '23514';
  end if;

  update public.order_items
     set sent_round = v_round
   where tenant_id = p_tenant and order_id = p_order and id = any (p_line_ids);

  return v_round;
end;
$$;

-- ---------- 2. order ke rounds ----------
create or replace function public.order_rounds(
  p_tenant uuid,
  p_order uuid
) returns table (
  round_no smallint,
  lines integer,
  quantity_milli bigint,
  net_minor bigint
)
language sql
stable
security definer
set search_path = public
as $$
  select i.sent_round,
         count(*)::integer,
         coalesce(sum(i.quantity_milli), 0)::bigint,
         coalesce(sum(i.total_minor), 0)::bigint
  from public.order_items i
  where i.tenant_id = p_tenant and i.order_id = p_order
  group by i.sent_round
  order by i.sent_round;
$$;

revoke all on function public.order_set_line_round(uuid, uuid, uuid[], integer) from public;
revoke all on function public.order_rounds(uuid, uuid) from public;

grant execute on function public.order_set_line_round(uuid, uuid, uuid[], integer) to service_role;
grant execute on function public.order_rounds(uuid, uuid) to service_role;
