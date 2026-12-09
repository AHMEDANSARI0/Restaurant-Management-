-- Phase 60 — Stock v1 (final) + Urdu item-name snapshot.
--
-- Kya add/behtar hota hai (sab expand-only — koi column delete nahi):
--   1. `order_items.name_ur` — sale ke waqt ka Urdu naam **snapshot** (menu baad mein
--      badle to purana bill waisa hi rahe). Trigger + backfill.
--   2. `stock_movements.reason_code` — wastage ki wajah (spoiled/expired/dropped/...),
--      taake "kitna zaya hua" ke saath "kyun" bhi pata chale.
--   3. **Training orders stock nahi khate** (bug fix: `is_training` check trigger mein).
--   4. `inventory_wastage_view` — wastage ka din/ingredient wise hisaab (security_invoker).
--   5. `inventory_low_stock_view` — low-stock list severity ke saath (app ka lib isi par).
--   6. `inventory_auto86_items` view — auto 86 hue items (kis item par kya laga).
--   7. `menu_items.auto_86_at` — kis waqt auto 86 hua (audit).
--
-- Design note: ye phase **naya stock engine nahi** banata — Phase 8 ka append-only
-- ledger hi hai. Yahan sirf woh cheezein band hoti hain jo v1.0 ke liye chhoot gayi thin.

-- ---------- 1. Urdu naam snapshot ----------
alter table public.order_items add column if not exists name_ur text;

create or replace function public.snapshot_order_item_name_ur() returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  -- Client ne khud bheja ho to usi ko rehne dein (import/manual case).
  if new.name_ur is not null or new.menu_item_id is null then
    return new;
  end if;

  select mi.name_ur into new.name_ur
  from public.menu_items mi
  where mi.tenant_id = new.tenant_id and mi.id = new.menu_item_id;

  return new;
end;
$$;

drop trigger if exists order_items_snapshot_name_ur on public.order_items;
create trigger order_items_snapshot_name_ur before insert on public.order_items
  for each row execute function public.snapshot_order_item_name_ur();

-- Purane orders: jahan menu item abhi mojood hai wahan se backfill (jo mila).
update public.order_items oi
set name_ur = mi.name_ur
from public.menu_items mi
where oi.name_ur is null
  and mi.tenant_id = oi.tenant_id
  and mi.id = oi.menu_item_id
  and mi.name_ur is not null;

comment on column public.order_items.name_ur is
  'Phase 60 — sale ke waqt ka Urdu naam (snapshot). Menu badalne se purana bill nahi badalta.';

-- ---------- 2. wastage ki wajah ----------
alter table public.stock_movements add column if not exists reason_code text;

alter table public.stock_movements drop constraint if exists stock_movements_reason_check;
alter table public.stock_movements add constraint stock_movements_reason_check
  check (reason_code is null or reason_code in ('spoiled', 'expired', 'dropped', 'returned', 'test', 'other'));

comment on column public.stock_movements.reason_code is
  'Phase 60 — wastage/adjustment ki wajah. Wastage par app lazmi bhejta hai (SQL par NULL allowed, purane rows ke liye).';

-- ---------- 3. training order stock nahi khata ----------
-- Bug: Phase 52 ka training mode reports se bahar tha, magar order_items insert par
-- stock consume ho raha tha — yani training se asli maal kam ho jata. Ab check.
create or replace function public.consume_stock_for_order_item() returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_order public.orders;
begin
  if new.menu_item_id is null then
    return new;
  end if;

  select * into v_order from public.orders where id = new.order_id;
  if not found or v_order.status = 'voided' then
    return new;
  end if;

  -- Phase 60 — training order ka maal asli stock se nahi jata.
  if v_order.is_training then
    return new;
  end if;

  perform public.inventory_consume_order_line(
    new.id, new.tenant_id, v_order.branch_id, new.menu_item_id, new.quantity_milli, v_order.created_by
  );

  perform public.inventory_refresh_86(new.tenant_id, v_order.branch_id);

  return new;
end;
$$;

-- ---------- 4. auto 86 ka waqt ----------
alter table public.menu_items add column if not exists auto_86_at timestamptz;

comment on column public.menu_items.auto_86_at is
  'Phase 60 — kis waqt stock khatam hone par item khud 86 hua (NULL = manual 86 / available).';

-- `inventory_refresh_86` mein waqt bhi likhein (warna audit nahi rehta).
create or replace function public.inventory_refresh_86(p_tenant uuid, p_branch uuid) returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_changed integer := 0;
  v_item record;
  v_out boolean;
begin
  for v_item in
    select i.id,
           i.is_available,
           i.unavailable_reason
    from public.menu_items i
    where i.tenant_id = p_tenant
      and i.is_active
      and exists (
        select 1 from public.recipe_lines rl
        where rl.tenant_id = i.tenant_id and rl.menu_item_id = i.id
      )
  loop
    select exists (
      select 1
      from public.recipe_lines rl
      left join public.ingredient_stock st
        on st.tenant_id = rl.tenant_id
       and st.branch_id = p_branch
       and st.ingredient_id = rl.ingredient_id
      where rl.tenant_id = p_tenant
        and rl.menu_item_id = v_item.id
        and st.ingredient_id is not null
        and st.stock_milli <= 0
    ) into v_out;

    if not v_out and not exists (
      select 1
      from public.recipe_lines rl
      join public.ingredient_stock st
        on st.tenant_id = rl.tenant_id
       and st.branch_id = p_branch
       and st.ingredient_id = rl.ingredient_id
      where rl.tenant_id = p_tenant and rl.menu_item_id = v_item.id
    ) then
      continue;
    end if;

    if v_out and v_item.is_available then
      update public.menu_items
        set is_available = false,
            unavailable_reason = 'Auto 86 — stock khatam',
            auto_86_at = now()
        where id = v_item.id;
      v_changed := v_changed + 1;
    elsif not v_out
      and v_item.is_available = false
      and v_item.unavailable_reason = 'Auto 86 — stock khatam' then
      update public.menu_items
        set is_available = true,
            unavailable_reason = null,
            unavailable_until = null,
            auto_86_at = null
        where id = v_item.id;
      v_changed := v_changed + 1;
    end if;
  end loop;

  return v_changed;
end;
$$;

-- ---------- 5. views ----------
create or replace view public.inventory_wastage_view
with (security_invoker = true) as
select
  sm.tenant_id,
  sm.branch_id,
  sm.ingredient_id,
  ing.name as ingredient_name,
  ing.name_ur as ingredient_name_ur,
  ing.unit,
  date_trunc('day', sm.created_at)::date as day,
  coalesce(sm.reason_code, 'other') as reason_code,
  sum(-sm.quantity_delta_milli) as wastage_milli,
  sum(-sm.value_minor) as wastage_value_minor,
  count(*) as entries
from public.stock_movements sm
join public.ingredients ing
  on ing.tenant_id = sm.tenant_id and ing.id = sm.ingredient_id
where sm.kind = 'wastage'
group by sm.tenant_id, sm.branch_id, sm.ingredient_id, ing.name, ing.name_ur, ing.unit,
         date_trunc('day', sm.created_at)::date, coalesce(sm.reason_code, 'other');

comment on view public.inventory_wastage_view is
  'Phase 60 — wastage din/ingredient/wajah wise (append-only ledger se banti hai).';

create or replace view public.inventory_low_stock_view
with (security_invoker = true) as
select
  v.tenant_id,
  v.branch_id,
  v.ingredient_id,
  v.name,
  v.name_ur,
  v.unit,
  v.stock_milli,
  v.reorder_level_milli,
  v.cost_per_1000_minor,
  v.stock_value_minor,
  v.is_low,
  case
    when v.stock_milli <= 0 then 'out'
    when v.reorder_level_milli > 0 and v.stock_milli <= (v.reorder_level_milli / 2) then 'critical'
    else 'low'
  end as severity
from public.inventory_stock_view v
where v.reorder_level_milli > 0
  and v.stock_milli <= v.reorder_level_milli;

comment on view public.inventory_low_stock_view is
  'Phase 60 — low stock list severity (out/critical/low) ke saath. App ka lib isi par chalta hai.';

create or replace view public.inventory_auto86_view
with (security_invoker = true) as
select
  mi.tenant_id,
  mi.id as menu_item_id,
  mi.name,
  mi.name_ur,
  mi.auto_86_at,
  mi.unavailable_reason
from public.menu_items mi
where mi.is_available = false
  and mi.unavailable_reason = 'Auto 86 — stock khatam';

comment on view public.inventory_auto86_view is
  'Phase 60 — stock khatam hone par khud 86 hue items (kis waqt hua, saath).';

-- ---------- 6. index ----------
create index if not exists stock_movements_reason_idx
  on public.stock_movements (tenant_id, branch_id, kind, created_at desc);

-- ---------- 7. movement RPC: wastage ki wajah bhi save ho ----------
-- Phase 8 ka function `reason_code` nahi janta tha, is liye wajah gum ho jati.
-- Signature wahi hai (jsonb) — sirf payload mein naya optional key.
create or replace function public.inventory_record_movement(p_payload jsonb)
returns table (
  movement_id uuid,
  ingredient_id uuid,
  stock_milli bigint,
  value_minor bigint
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ing public.ingredients;
  v_branch uuid := nullif(p_payload ->> 'branch_id', '')::uuid;
  v_kind text := lower(coalesce(p_payload ->> 'kind', ''));
  v_qty bigint := coalesce((p_payload ->> 'quantity_milli')::bigint, 0);
  v_reason text := nullif(p_payload ->> 'reason_code', '');
  v_delta bigint;
  v_cost bigint;
  v_supplier uuid := nullif(p_payload ->> 'supplier_id', '')::uuid;
  v_actor uuid := nullif(p_payload ->> 'actor_profile_id', '')::uuid;
  v_note text := nullif(p_payload ->> 'note', '');
  v_movement uuid;
  v_value bigint;
  v_stock bigint;
begin
  v_ing := null;
  select * into v_ing from public.ingredients
  where id = nullif(p_payload ->> 'ingredient_id', '')::uuid and is_active;
  if not found then
    raise exception 'ingredient not found' using errcode = 'P0002';
  end if;

  if v_branch is null then
    raise exception 'branch is required' using errcode = '22023';
  end if;

  if not exists (select 1 from public.branches b where b.id = v_branch and b.tenant_id = v_ing.tenant_id) then
    raise exception 'branch does not belong to this tenant' using errcode = '22023';
  end if;

  if v_kind not in ('opening', 'purchase', 'wastage', 'adjustment') then
    raise exception 'unsupported movement kind %', v_kind using errcode = '22023';
  end if;

  if v_kind = 'adjustment' then
    if v_qty = 0 then
      raise exception 'adjustment quantity cannot be zero' using errcode = '22023';
    end if;
    v_delta := v_qty;
  else
    if v_qty <= 0 then
      raise exception 'quantity must be positive' using errcode = '22023';
    end if;
    v_delta := case when v_kind = 'wastage' then -v_qty else v_qty end;
  end if;

  -- Phase 60 — wajah sirf wastage/adjustment par; baqi kinds par bhool kar bheji ho to hata dein.
  if v_kind not in ('wastage', 'adjustment') then
    v_reason := null;
  end if;

  v_cost := coalesce(nullif(p_payload ->> 'unit_cost_minor', '')::bigint, v_ing.cost_per_1000_minor);
  if v_cost < 0 then
    raise exception 'unit cost cannot be negative' using errcode = '22023';
  end if;

  if v_kind = 'purchase' and v_cost > 0 and v_cost <> v_ing.cost_per_1000_minor then
    update public.ingredients set cost_per_1000_minor = v_cost where id = v_ing.id;
  end if;

  v_value := public.stock_value_minor(v_delta, v_cost);

  insert into public.stock_movements (
    tenant_id, branch_id, ingredient_id, kind,
    quantity_delta_milli, unit_cost_minor, value_minor,
    supplier_id, reference_type, reference_id, note, actor_profile_id, reason_code
  ) values (
    v_ing.tenant_id, v_branch, v_ing.id, v_kind,
    v_delta, v_cost, v_value,
    case when v_kind = 'purchase' then v_supplier else null end,
    'manual', null, v_note, v_actor, v_reason
  )
  returning id into v_movement;

  select st.stock_milli into v_stock
  from public.ingredient_stock st
  where st.tenant_id = v_ing.tenant_id and st.branch_id = v_branch and st.ingredient_id = v_ing.id;

  perform public.inventory_refresh_86(v_ing.tenant_id, v_branch);

  return query select v_movement, v_ing.id, coalesce(v_stock, 0), v_value;
end;
$$;

grant execute on function public.inventory_record_movement(jsonb) to service_role;
