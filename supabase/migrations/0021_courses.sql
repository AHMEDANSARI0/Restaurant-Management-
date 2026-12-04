-- 0021_courses.sql
-- Phase 30: course timing — starters pehle, mains baad mein.
--
-- Masla: order ek sath kitchen jata tha, is liye karahi aur kheer dono ek waqt
-- pakne lagte thay. Ab har line ka course hota hai (1 = pehla). Course 1 foran
-- chalta hai; course 2, 3 "hold" rehte hain jab tak kitchen "Fire" na dabaye.

alter table public.menu_items
  add column if not exists default_course smallint not null default 1
  check (default_course between 1 and 9);

alter table public.order_items
  add column if not exists course_no smallint not null default 1
  check (course_no between 1 and 9);

alter table public.order_items
  add column if not exists fired_at timestamptz;

alter table public.order_items
  add column if not exists fired_by uuid references public.profiles (id) on delete set null;

create index if not exists order_items_course_idx
  on public.order_items (tenant_id, order_id, course_no);

-- ---------- course fire karna ----------
-- Sirf wohi lines jinki course hai aur jo abhi tak fire nahi hui.
-- Wapas: kitni lines chalin.
create or replace function public.fire_course(p_payload jsonb)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_tenant uuid := (p_payload ->> 'tenant_id')::uuid;
  v_order uuid := (p_payload ->> 'order_id')::uuid;
  v_course smallint := coalesce((p_payload ->> 'course_no')::smallint, 1);
  v_actor uuid := nullif(p_payload ->> 'actor_id', '')::uuid;
  v_count integer := 0;
begin
  if v_course < 1 or v_course > 9 then
    raise exception 'course 1 se 9 ke darmiyan honi chahiye' using errcode = '22023';
  end if;

  if not exists (
    select 1 from public.orders where id = v_order and tenant_id = v_tenant
  ) then
    raise exception 'order % not found for this tenant', v_order using errcode = 'P0002';
  end if;

  update public.order_items
  set fired_at = now(), fired_by = v_actor
  where tenant_id = v_tenant
    and order_id = v_order
    and course_no = v_course
    and fired_at is null;

  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke all on function public.fire_course(jsonb) from public;
grant execute on function public.fire_course(jsonb) to service_role;

-- ---------- kitchen ko courses ki halat ----------
-- KDS ek hi query mein dekh le: kaunsi course chal rahi hai, kaunsi ruki hui.
create or replace view public.order_course_status as
select
  oi.tenant_id,
  oi.order_id,
  oi.course_no,
  count(*)::integer as lines,
  count(oi.fired_at)::integer as fired_lines,
  min(oi.created_at) as created_at,
  max(oi.fired_at) as fired_at
from public.order_items oi
group by oi.tenant_id, oi.order_id, oi.course_no;

grant select on public.order_course_status to authenticated;
