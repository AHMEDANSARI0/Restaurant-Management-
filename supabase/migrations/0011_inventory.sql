-- Phase 8: inventory, recipes, stock ledger and cost control.
--
-- Quantities are integers: quantity_milli = base units x 1000 (1.5 kg = 1500000).
-- Costs are per 1000 base units in minor currency units (Rs 700/kg = 70000 paisa
-- per 1000 g). Money value of a movement = qty_milli * cost_per_1000_minor / 1e6.
--
-- The stock ledger is append-only: corrections are new rows, never edits.

-- ---------- ingredients ----------
create table public.ingredients (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  name text not null,
  name_ur text,
  unit text not null default 'g' check (unit in ('g', 'ml', 'piece')),
  cost_per_1000_minor bigint not null default 0 check (cost_per_1000_minor >= 0),
  reorder_level_milli bigint not null default 0 check (reorder_level_milli >= 0),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, id),
  unique (tenant_id, name)
);

-- ---------- suppliers ----------
create table public.suppliers (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  name text not null,
  phone text,
  address text,
  notes text,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, id),
  unique (tenant_id, name)
);

-- ---------- stock ledger (append only) ----------
create table public.stock_movements (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  branch_id uuid not null,
  ingredient_id uuid not null,
  kind text not null check (kind in (
    'opening', 'purchase', 'consumption', 'reversal', 'wastage', 'adjustment', 'count_adjustment'
  )),
  quantity_delta_milli bigint not null check (quantity_delta_milli <> 0),
  unit_cost_minor bigint not null default 0 check (unit_cost_minor >= 0),
  value_minor bigint not null default 0,
  supplier_id uuid,
  reference_type text check (reference_type in ('order_item', 'stock_count', 'manual')),
  reference_id uuid,
  note text,
  actor_profile_id uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  unique (tenant_id, id),
  foreign key (tenant_id, branch_id)
    references public.branches (tenant_id, id) on delete restrict,
  foreign key (tenant_id, ingredient_id)
    references public.ingredients (tenant_id, id) on delete restrict,
  foreign key (tenant_id, supplier_id)
    references public.suppliers (tenant_id, id) on delete set null
);

create index stock_movements_branch_idx
  on public.stock_movements (tenant_id, branch_id, created_at desc);
create index stock_movements_ingredient_idx
  on public.stock_movements (tenant_id, ingredient_id, created_at desc);
create index stock_movements_reference_idx
  on public.stock_movements (tenant_id, reference_type, reference_id);

-- ---------- live stock per branch ----------
create table public.ingredient_stock (
  tenant_id uuid not null,
  branch_id uuid not null,
  ingredient_id uuid not null,
  stock_milli bigint not null default 0,
  updated_at timestamptz not null default now(),
  primary key (tenant_id, branch_id, ingredient_id),
  foreign key (tenant_id, branch_id)
    references public.branches (tenant_id, id) on delete cascade,
  foreign key (tenant_id, ingredient_id)
    references public.ingredients (tenant_id, id) on delete cascade
);

-- ---------- recipes ----------
create table public.recipe_lines (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  menu_item_id uuid not null,
  ingredient_id uuid not null,
  quantity_milli integer not null check (quantity_milli > 0),
  note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, menu_item_id, ingredient_id),
  foreign key (tenant_id, menu_item_id)
    references public.menu_items (tenant_id, id) on delete cascade,
  foreign key (tenant_id, ingredient_id)
    references public.ingredients (tenant_id, id) on delete restrict
);

create index recipe_lines_item_idx on public.recipe_lines (tenant_id, menu_item_id);

-- ---------- stock counts ----------
create table public.stock_counts (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  branch_id uuid not null,
  counted_at timestamptz not null default now(),
  note text,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  unique (tenant_id, id),
  foreign key (tenant_id, branch_id)
    references public.branches (tenant_id, id) on delete restrict
);

create table public.stock_count_lines (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  stock_count_id uuid not null,
  ingredient_id uuid not null,
  theoretical_milli bigint not null default 0,
  counted_milli bigint not null default 0 check (counted_milli >= 0),
  variance_milli bigint not null default 0,
  created_at timestamptz not null default now(),
  unique (stock_count_id, ingredient_id),
  foreign key (tenant_id, stock_count_id)
    references public.stock_counts (tenant_id, id) on delete cascade,
  foreign key (tenant_id, ingredient_id)
    references public.ingredients (tenant_id, id) on delete restrict
);

-- ---------- updated_at triggers ----------
create trigger ingredients_updated_at before update on public.ingredients
  for each row execute function public.set_updated_at();
create trigger suppliers_updated_at before update on public.suppliers
  for each row execute function public.set_updated_at();
create trigger recipe_lines_updated_at before update on public.recipe_lines
  for each row execute function public.set_updated_at();

-- ---------- audit locks ----------
create or replace rule stock_movements_no_update as
  on update to public.stock_movements do instead nothing;
create or replace rule stock_movements_no_delete as
  on delete to public.stock_movements do instead nothing;
create or replace rule stock_counts_no_update as
  on update to public.stock_counts do instead nothing;
create or replace rule stock_counts_no_delete as
  on delete to public.stock_counts do instead nothing;
create or replace rule stock_count_lines_no_update as
  on update to public.stock_count_lines do instead nothing;
create or replace rule stock_count_lines_no_delete as
  on delete to public.stock_count_lines do instead nothing;

-- ---------- money helper ----------
create or replace function public.stock_value_minor(p_qty_milli bigint, p_cost_per_1000_minor bigint)
returns bigint
language sql
immutable
as $$
  select round(
    (coalesce(p_qty_milli, 0)::numeric * coalesce(p_cost_per_1000_minor, 0)::numeric) / 1000000
  )::bigint;
$$;

-- ---------- ledger -> live stock ----------
create or replace function public.apply_stock_movement() returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.ingredient_stock (tenant_id, branch_id, ingredient_id, stock_milli, updated_at)
  values (new.tenant_id, new.branch_id, new.ingredient_id, new.quantity_delta_milli, now())
  on conflict (tenant_id, branch_id, ingredient_id) do update
    set stock_milli = public.ingredient_stock.stock_milli + excluded.stock_milli,
        updated_at = now();

  return new;
end;
$$;

create trigger stock_movements_apply after insert on public.stock_movements
  for each row execute function public.apply_stock_movement();

-- ---------- auto 86 (stock khatam -> item band) ----------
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
  -- Sirf wahi items jin ki recipe hai aur jinke ingredients ka stock record mojood hai.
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

    -- Koi bhi ingredient track nahi ho raha to item par haath na lagayen.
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
            unavailable_reason = 'Auto 86 — stock khatam'
        where id = v_item.id;
      v_changed := v_changed + 1;
    elsif not v_out
      and v_item.is_available = false
      and v_item.unavailable_reason = 'Auto 86 — stock khatam' then
      update public.menu_items
        set is_available = true,
            unavailable_reason = null,
            unavailable_until = null
        where id = v_item.id;
      v_changed := v_changed + 1;
    end if;
  end loop;

  return v_changed;
end;
$$;

-- ---------- order -> stock consumption ----------
create or replace function public.inventory_consume_order_line(
  p_order_item uuid,
  p_tenant uuid,
  p_branch uuid,
  p_menu_item uuid,
  p_quantity_milli integer,
  p_actor uuid default null
) returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_line record;
  v_qty bigint;
  v_written integer := 0;
begin
  if p_menu_item is null or coalesce(p_quantity_milli, 0) <= 0 then
    return 0;
  end if;

  -- Dobara consumption na ho.
  if exists (
    select 1 from public.stock_movements
    where tenant_id = p_tenant
      and reference_type = 'order_item'
      and reference_id = p_order_item
      and kind = 'consumption'
  ) then
    return 0;
  end if;

  for v_line in
    select rl.ingredient_id, rl.quantity_milli, i.cost_per_1000_minor
    from public.recipe_lines rl
    join public.ingredients i
      on i.id = rl.ingredient_id and i.tenant_id = rl.tenant_id and i.is_active
    where rl.tenant_id = p_tenant and rl.menu_item_id = p_menu_item
  loop
    v_qty := (v_line.quantity_milli::bigint * p_quantity_milli) / 1000;
    if v_qty <= 0 then
      continue;
    end if;

    insert into public.stock_movements (
      tenant_id, branch_id, ingredient_id, kind,
      quantity_delta_milli, unit_cost_minor, value_minor,
      reference_type, reference_id, actor_profile_id
    ) values (
      p_tenant, p_branch, v_line.ingredient_id, 'consumption',
      -v_qty, v_line.cost_per_1000_minor,
      -public.stock_value_minor(v_qty, v_line.cost_per_1000_minor),
      'order_item', p_order_item, p_actor
    );

    v_written := v_written + 1;
  end loop;

  return v_written;
end;
$$;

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

  perform public.inventory_consume_order_line(
    new.id, new.tenant_id, v_order.branch_id, new.menu_item_id, new.quantity_milli, v_order.created_by
  );

  perform public.inventory_refresh_86(new.tenant_id, v_order.branch_id);

  return new;
end;
$$;

create trigger order_items_consume_stock after insert on public.order_items
  for each row execute function public.consume_stock_for_order_item();

-- ---------- void -> stock reversal ----------
create or replace function public.reverse_stock_for_voided_order() returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.status <> 'voided' or old.status = 'voided' then
    return new;
  end if;

  insert into public.stock_movements (
    tenant_id, branch_id, ingredient_id, kind,
    quantity_delta_milli, unit_cost_minor, value_minor,
    reference_type, reference_id, note
  )
  select
    sm.tenant_id, sm.branch_id, sm.ingredient_id, 'reversal',
    -sm.quantity_delta_milli, sm.unit_cost_minor, -sm.value_minor,
    'order_item', sm.reference_id, 'order void reversal'
  from public.stock_movements sm
  join public.order_items oi
    on oi.id = sm.reference_id and oi.tenant_id = sm.tenant_id
  where sm.tenant_id = new.tenant_id
    and sm.reference_type = 'order_item'
    and sm.kind = 'consumption'
    and oi.order_id = new.id
    and not exists (
      select 1 from public.stock_movements rev
      where rev.tenant_id = sm.tenant_id
        and rev.kind = 'reversal'
        and rev.reference_type = 'order_item'
        and rev.reference_id = sm.reference_id
        and rev.ingredient_id = sm.ingredient_id
    );

  perform public.inventory_refresh_86(new.tenant_id, new.branch_id);

  return new;
end;
$$;

create trigger orders_reverse_stock after update of status on public.orders
  for each row execute function public.reverse_stock_for_voided_order();

-- ---------- manual movements (purchase / wastage / adjustment) ----------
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

  v_cost := coalesce(nullif(p_payload ->> 'unit_cost_minor', '')::bigint, v_ing.cost_per_1000_minor);
  if v_cost < 0 then
    raise exception 'unit cost cannot be negative' using errcode = '22023';
  end if;

  -- Purchase par nayi cost ingredient master mein bhi update ho jati hai.
  if v_kind = 'purchase' and v_cost > 0 and v_cost <> v_ing.cost_per_1000_minor then
    update public.ingredients set cost_per_1000_minor = v_cost where id = v_ing.id;
  end if;

  v_value := public.stock_value_minor(v_delta, v_cost);

  insert into public.stock_movements (
    tenant_id, branch_id, ingredient_id, kind,
    quantity_delta_milli, unit_cost_minor, value_minor,
    supplier_id, reference_type, reference_id, note, actor_profile_id
  ) values (
    v_ing.tenant_id, v_branch, v_ing.id, v_kind,
    v_delta, v_cost, v_value,
    case when v_kind = 'purchase' then v_supplier else null end,
    'manual', null, v_note, v_actor
  )
  returning id into v_movement;

  select st.stock_milli into v_stock
  from public.ingredient_stock st
  where st.tenant_id = v_ing.tenant_id and st.branch_id = v_branch and st.ingredient_id = v_ing.id;

  perform public.inventory_refresh_86(v_ing.tenant_id, v_branch);

  return query select v_movement, v_ing.id, coalesce(v_stock, 0), v_value;
end;
$$;

-- ---------- recipe save ----------
create or replace function public.inventory_save_recipe(p_payload jsonb)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_item public.menu_items;
  v_lines jsonb := coalesce(p_payload -> 'lines', '[]'::jsonb);
  v_line jsonb;
  v_ing uuid;
  v_qty integer;
  v_count integer := 0;
begin
  select * into v_item from public.menu_items
  where id = nullif(p_payload ->> 'menu_item_id', '')::uuid;
  if not found then
    raise exception 'menu item not found' using errcode = 'P0002';
  end if;

  if jsonb_typeof(v_lines) <> 'array' then
    raise exception 'lines must be an array' using errcode = '22023';
  end if;

  delete from public.recipe_lines
  where tenant_id = v_item.tenant_id and menu_item_id = v_item.id;

  for v_line in select * from jsonb_array_elements(v_lines) loop
    v_ing := nullif(v_line ->> 'ingredient_id', '')::uuid;
    v_qty := nullif(v_line ->> 'quantity_milli', '')::integer;

    if v_ing is null or v_qty is null or v_qty <= 0 then
      raise exception 'every recipe line needs ingredient_id and positive quantity_milli'
        using errcode = '22023';
    end if;

    if not exists (
      select 1 from public.ingredients i
      where i.id = v_ing and i.tenant_id = v_item.tenant_id and i.is_active
    ) then
      raise exception 'ingredient % does not belong to this tenant', v_ing using errcode = '22023';
    end if;

    insert into public.recipe_lines (tenant_id, menu_item_id, ingredient_id, quantity_milli, note)
    values (v_item.tenant_id, v_item.id, v_ing, v_qty, nullif(v_line ->> 'note', ''))
    on conflict (tenant_id, menu_item_id, ingredient_id) do update
      set quantity_milli = excluded.quantity_milli,
          note = excluded.note,
          updated_at = now();

    v_count := v_count + 1;
  end loop;

  return v_count;
end;
$$;

-- ---------- stock count ----------
create or replace function public.inventory_finalize_count(p_payload jsonb)
returns table (count_id uuid, line_count integer, variance_value_minor bigint)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_tenant uuid := nullif(p_payload ->> 'tenant_id', '')::uuid;
  v_branch uuid := nullif(p_payload ->> 'branch_id', '')::uuid;
  v_actor uuid := nullif(p_payload ->> 'actor_profile_id', '')::uuid;
  v_lines jsonb := coalesce(p_payload -> 'lines', '[]'::jsonb);
  v_line jsonb;
  v_count_id uuid;
  v_count integer := 0;
  v_variance_value bigint := 0;
  v_ing public.ingredients;
  v_theo bigint;
  v_counted bigint;
  v_variance bigint;
begin
  if v_tenant is null or v_branch is null then
    raise exception 'tenant_id and branch_id are required' using errcode = '22023';
  end if;

  if not exists (select 1 from public.branches b where b.id = v_branch and b.tenant_id = v_tenant) then
    raise exception 'branch does not belong to this tenant' using errcode = '22023';
  end if;

  if jsonb_typeof(v_lines) <> 'array' or jsonb_array_length(v_lines) = 0 then
    raise exception 'count needs at least one line' using errcode = '22023';
  end if;

  insert into public.stock_counts (tenant_id, branch_id, note, created_by)
  values (v_tenant, v_branch, nullif(p_payload ->> 'note', ''), v_actor)
  returning id into v_count_id;

  for v_line in select * from jsonb_array_elements(v_lines) loop
    select * into v_ing from public.ingredients
    where id = nullif(v_line ->> 'ingredient_id', '')::uuid and tenant_id = v_tenant;
    if not found then
      raise exception 'ingredient not in this tenant' using errcode = '22023';
    end if;

    v_counted := coalesce((v_line ->> 'counted_milli')::bigint, 0);
    if v_counted < 0 then
      raise exception 'counted quantity cannot be negative' using errcode = '22023';
    end if;

    select coalesce(st.stock_milli, 0) into v_theo
    from (select 1) one
    left join public.ingredient_stock st
      on st.tenant_id = v_tenant and st.branch_id = v_branch and st.ingredient_id = v_ing.id;

    v_variance := v_counted - v_theo;

    insert into public.stock_count_lines (
      tenant_id, stock_count_id, ingredient_id, theoretical_milli, counted_milli, variance_milli
    ) values (v_tenant, v_count_id, v_ing.id, v_theo, v_counted, v_variance);

    if v_variance <> 0 then
      insert into public.stock_movements (
        tenant_id, branch_id, ingredient_id, kind,
        quantity_delta_milli, unit_cost_minor, value_minor,
        reference_type, reference_id, note, actor_profile_id
      ) values (
        v_tenant, v_branch, v_ing.id, 'count_adjustment',
        v_variance, v_ing.cost_per_1000_minor,
        public.stock_value_minor(v_variance, v_ing.cost_per_1000_minor),
        'stock_count', v_count_id, 'stock count variance', v_actor
      );

      v_variance_value := v_variance_value + public.stock_value_minor(v_variance, v_ing.cost_per_1000_minor);
    end if;

    v_count := v_count + 1;
  end loop;

  perform public.inventory_refresh_86(v_tenant, v_branch);

  return query select v_count_id, v_count, v_variance_value;
end;
$$;

-- ---------- reports ----------
create or replace function public.item_costing(p_tenant uuid default null)
returns table (
  menu_item_id uuid,
  item_name text,
  category_name text,
  price_minor bigint,
  cost_minor bigint,
  margin_minor bigint,
  food_cost_bps integer,
  has_recipe boolean
)
language sql
stable
security definer
set search_path = public
as $$
  select
    i.id,
    i.name,
    c.name,
    i.base_price_minor,
    coalesce(r.cost_minor, 0),
    i.base_price_minor - coalesce(r.cost_minor, 0),
    case
      when i.base_price_minor > 0
        then round(coalesce(r.cost_minor, 0)::numeric * 10000 / i.base_price_minor::numeric)::integer
      else 0
    end,
    coalesce(r.line_count, 0) > 0
  from public.menu_items i
  join public.menu_categories c on c.id = i.category_id and c.tenant_id = i.tenant_id
  left join lateral (
    select
      sum(public.stock_value_minor(rl.quantity_milli, ing.cost_per_1000_minor)) as cost_minor,
      count(*) as line_count
    from public.recipe_lines rl
    join public.ingredients ing on ing.id = rl.ingredient_id and ing.tenant_id = rl.tenant_id
    where rl.tenant_id = i.tenant_id and rl.menu_item_id = i.id
  ) r on true
  where i.is_active and (p_tenant is null or i.tenant_id = p_tenant)
  order by c.name, i.name;
$$;

create or replace function public.inventory_suggestions(p_branch uuid)
returns table (
  ingredient_id uuid,
  ingredient_name text,
  unit text,
  stock_milli bigint,
  reorder_level_milli bigint,
  suggested_qty_milli bigint,
  cost_per_1000_minor bigint,
  suggested_value_minor bigint
)
language sql
stable
security definer
set search_path = public
as $$
  select
    ing.id,
    ing.name,
    ing.unit,
    coalesce(st.stock_milli, 0),
    ing.reorder_level_milli,
    greatest(ing.reorder_level_milli * 2 - coalesce(st.stock_milli, 0), 0),
    ing.cost_per_1000_minor,
    public.stock_value_minor(
      greatest(ing.reorder_level_milli * 2 - coalesce(st.stock_milli, 0), 0),
      ing.cost_per_1000_minor
    )
  from public.ingredients ing
  join public.branches b on b.tenant_id = ing.tenant_id
  left join public.ingredient_stock st
    on st.tenant_id = ing.tenant_id and st.branch_id = b.id and st.ingredient_id = ing.id
  where b.id = p_branch
    and ing.is_active
    and ing.reorder_level_milli > 0
    and coalesce(st.stock_milli, 0) <= ing.reorder_level_milli
  order by (ing.reorder_level_milli - coalesce(st.stock_milli, 0)) desc, ing.name;
$$;

create or replace function public.stock_variance_report(p_branch uuid, p_from date, p_to date)
returns table (
  ingredient_id uuid,
  ingredient_name text,
  unit text,
  consumed_milli bigint,
  wastage_milli bigint,
  count_adjustment_milli bigint,
  variance_milli bigint,
  variance_value_minor bigint
)
language sql
stable
security definer
set search_path = public
as $$
  with scoped as (
    select sm.*
    from public.stock_movements sm
    where sm.branch_id = p_branch
      and sm.created_at >= p_from::timestamptz
      and sm.created_at < (p_to::date + 1)::timestamptz
  )
  select
    ing.id,
    ing.name,
    ing.unit,
    coalesce(sum(case when s.kind = 'consumption' then -s.quantity_delta_milli end), 0)::bigint,
    coalesce(sum(case when s.kind = 'wastage' then -s.quantity_delta_milli end), 0)::bigint,
    coalesce(sum(case when s.kind = 'count_adjustment' then s.quantity_delta_milli end), 0)::bigint,
    -- Theoretical usage (recipe x sold) vs jo actually nikla. Positive = zyada nikla.
    (
      coalesce(sum(case when s.kind = 'consumption' then -s.quantity_delta_milli end), 0)
      - coalesce(sum(case when s.kind = 'count_adjustment' then s.quantity_delta_milli end), 0)
    )::bigint,
    coalesce(sum(case when s.kind in ('consumption', 'wastage', 'count_adjustment') then -s.value_minor end), 0)::bigint
  from public.ingredients ing
  left join scoped s on s.ingredient_id = ing.id and s.tenant_id = ing.tenant_id
  where ing.tenant_id = (select tenant_id from public.branches where id = p_branch)
  group by ing.id, ing.name, ing.unit
  order by ing.name;
$$;

create or replace function public.suspicious_activity_report(p_tenant uuid, p_from date, p_to date)
returns table (
  actor_profile_id uuid,
  actor_name text,
  voided_orders integer,
  voided_value_minor bigint,
  stock_adjustments integer,
  stock_adjustment_value_minor bigint,
  flagged boolean
)
language sql
stable
security definer
set search_path = public
as $$
  with voids as (
    select o.created_by as actor, count(*)::integer as cnt, coalesce(sum(o.total_minor), 0)::bigint as value
    from public.orders o
    where o.tenant_id = p_tenant
      and o.status = 'voided'
      and o.business_date between p_from and p_to
    group by o.created_by
  ),
  stock as (
    select sm.actor_profile_id as actor,
           count(*)::integer as cnt,
           coalesce(sum(abs(sm.value_minor)), 0)::bigint as value
    from public.stock_movements sm
    where sm.tenant_id = p_tenant
      and sm.kind in ('adjustment', 'count_adjustment', 'wastage')
      and sm.created_at >= p_from::timestamptz
      and sm.created_at < (p_to::date + 1)::timestamptz
    group by sm.actor_profile_id
  ),
  actors as (
    select actor from voids
    union
    select actor from stock
  )
  select
    a.actor,
    coalesce(p.full_name, 'System'),
    coalesce(v.cnt, 0),
    coalesce(v.value, 0),
    coalesce(s.cnt, 0),
    coalesce(s.value, 0),
    coalesce(v.cnt, 0) >= 3 or coalesce(s.cnt, 0) >= 5
  from actors a
  left join voids v on v.actor is not distinct from a.actor
  left join stock s on s.actor is not distinct from a.actor
  left join public.profiles p on p.id = a.actor
  order by coalesce(v.value, 0) + coalesce(s.value, 0) desc;
$$;

-- ---------- read views ----------
create or replace view public.inventory_stock_view as
select
  b.tenant_id,
  b.id as branch_id,
  ing.id as ingredient_id,
  ing.name,
  ing.name_ur,
  ing.unit,
  coalesce(st.stock_milli, 0) as stock_milli,
  ing.reorder_level_milli,
  ing.cost_per_1000_minor,
  public.stock_value_minor(coalesce(st.stock_milli, 0), ing.cost_per_1000_minor) as stock_value_minor,
  coalesce(st.stock_milli, 0) <= ing.reorder_level_milli and ing.reorder_level_milli > 0 as is_low
from public.branches b
join public.ingredients ing on ing.tenant_id = b.tenant_id and ing.is_active
left join public.ingredient_stock st
  on st.tenant_id = b.tenant_id and st.branch_id = b.id and st.ingredient_id = ing.id;

comment on view public.inventory_stock_view is
  'Live stock per branch. Service role reads with an explicit branch filter.';

-- ---------- RLS ----------
alter table public.ingredients enable row level security;
alter table public.suppliers enable row level security;
alter table public.stock_movements enable row level security;
alter table public.ingredient_stock enable row level security;
alter table public.recipe_lines enable row level security;
alter table public.stock_counts enable row level security;
alter table public.stock_count_lines enable row level security;

create policy ingredients_all on public.ingredients for all
  using (tenant_id = public.auth_tenant_id())
  with check (tenant_id = public.auth_tenant_id());

create policy suppliers_all on public.suppliers for all
  using (tenant_id = public.auth_tenant_id())
  with check (tenant_id = public.auth_tenant_id());

create policy recipe_lines_all on public.recipe_lines for all
  using (tenant_id = public.auth_tenant_id())
  with check (tenant_id = public.auth_tenant_id());

create policy stock_movements_select on public.stock_movements for select
  using (tenant_id = public.auth_tenant_id());

create policy ingredient_stock_select on public.ingredient_stock for select
  using (tenant_id = public.auth_tenant_id());

create policy stock_counts_select on public.stock_counts for select
  using (tenant_id = public.auth_tenant_id());

create policy stock_count_lines_select on public.stock_count_lines for select
  using (tenant_id = public.auth_tenant_id());

-- ---------- permissions ----------
revoke all on function public.inventory_record_movement(jsonb) from public;
revoke all on function public.inventory_save_recipe(jsonb) from public;
revoke all on function public.inventory_finalize_count(jsonb) from public;
revoke all on function public.inventory_refresh_86(uuid, uuid) from public;
revoke all on function public.inventory_consume_order_line(uuid, uuid, uuid, uuid, integer, uuid) from public;
revoke all on function public.item_costing(uuid) from public;
revoke all on function public.inventory_suggestions(uuid) from public;
revoke all on function public.stock_variance_report(uuid, date, date) from public;
revoke all on function public.suspicious_activity_report(uuid, date, date) from public;

grant execute on function public.inventory_record_movement(jsonb) to service_role;
grant execute on function public.inventory_save_recipe(jsonb) to service_role;
grant execute on function public.inventory_finalize_count(jsonb) to service_role;
grant execute on function public.inventory_refresh_86(uuid, uuid) to service_role;
grant execute on function public.inventory_consume_order_line(uuid, uuid, uuid, uuid, integer, uuid) to service_role;
grant execute on function public.item_costing(uuid) to service_role;
grant execute on function public.inventory_suggestions(uuid) to service_role;
grant execute on function public.stock_variance_report(uuid, date, date) to service_role;
grant execute on function public.suspicious_activity_report(uuid, date, date) to service_role;

-- ---------- demo seed (tenant 1) ----------
insert into public.ingredients (id, tenant_id, name, name_ur, unit, cost_per_1000_minor, reorder_level_milli) values
  ('d1000000-0000-0000-0000-000000000001', '11111111-1111-1111-1111-111111111111', 'Chicken', 'چکن', 'g', 70000, 5000000),
  ('d1000000-0000-0000-0000-000000000002', '11111111-1111-1111-1111-111111111111', 'Mutton', 'مٹن', 'g', 180000, 3000000),
  ('d1000000-0000-0000-0000-000000000003', '11111111-1111-1111-1111-111111111111', 'Basmati Rice', 'باسمتی چاول', 'g', 32000, 10000000),
  ('d1000000-0000-0000-0000-000000000004', '11111111-1111-1111-1111-111111111111', 'Cooking Oil', 'کھانا پکانے کا تیل', 'ml', 55000, 5000000),
  ('d1000000-0000-0000-0000-000000000005', '11111111-1111-1111-1111-111111111111', 'Onion', 'پیاز', 'g', 12000, 4000000),
  ('d1000000-0000-0000-0000-000000000006', '11111111-1111-1111-1111-111111111111', 'Biryani Masala', 'بریانی مصالحہ', 'g', 120000, 500000),
  ('d1000000-0000-0000-0000-000000000007', '11111111-1111-1111-1111-111111111111', 'Flour', 'آٹا', 'g', 11000, 10000000),
  ('d1000000-0000-0000-0000-000000000008', '11111111-1111-1111-1111-111111111111', 'Yogurt', 'دہی', 'g', 25000, 2000000)
on conflict (tenant_id, name) do nothing;

insert into public.suppliers (id, tenant_id, name, phone, address, notes) values
  ('d2000000-0000-0000-0000-000000000001', '11111111-1111-1111-1111-111111111111', 'Al-Madina Wholesale', '+922112345670', 'Jodia Bazaar, Karachi', 'Chicken, mutton'),
  ('d2000000-0000-0000-0000-000000000002', '11111111-1111-1111-1111-111111111111', 'Sabzi Mandi Fresh', '+922112345671', 'Sabzi Mandi, Karachi', 'Onion, sabziyan'),
  ('d2000000-0000-0000-0000-000000000003', '11111111-1111-1111-1111-111111111111', 'Metro Cash & Carry', '+922112345672', 'Rashid Minhas Road', 'Rice, oil, flour, dairy')
on conflict (tenant_id, name) do nothing;

-- opening stock (branch 1) — sirf ek dafa
insert into public.stock_movements (
  tenant_id, branch_id, ingredient_id, kind, quantity_delta_milli, unit_cost_minor, value_minor,
  reference_type, note
)
select
  '11111111-1111-1111-1111-111111111111',
  'a1111111-1111-1111-1111-111111111111',
  v.id,
  'opening',
  v.qty,
  v.cost,
  public.stock_value_minor(v.qty, v.cost),
  'manual',
  'opening stock (demo)'
from (values
  ('d1000000-0000-0000-0000-000000000001'::uuid, 30000000::bigint, 70000::bigint),
  ('d1000000-0000-0000-0000-000000000002'::uuid, 10000000::bigint, 180000::bigint),
  ('d1000000-0000-0000-0000-000000000003'::uuid, 50000000::bigint, 32000::bigint),
  ('d1000000-0000-0000-0000-000000000004'::uuid, 20000000::bigint, 55000::bigint),
  ('d1000000-0000-0000-0000-000000000005'::uuid, 15000000::bigint, 12000::bigint),
  ('d1000000-0000-0000-0000-000000000006'::uuid, 3000000::bigint, 120000::bigint),
  ('d1000000-0000-0000-0000-000000000007'::uuid, 40000000::bigint, 11000::bigint),
  ('d1000000-0000-0000-0000-000000000008'::uuid, 1500000::bigint, 25000::bigint)
) as v (id, qty, cost)
where not exists (
  select 1 from public.stock_movements m
  where m.tenant_id = '11111111-1111-1111-1111-111111111111'
    and m.branch_id = 'a1111111-1111-1111-1111-111111111111'
    and m.kind = 'opening'
);

-- recipes (per portion)
insert into public.recipe_lines (tenant_id, menu_item_id, ingredient_id, quantity_milli) values
  -- Chicken Biryani
  ('11111111-1111-1111-1111-111111111111', 'cc000000-0000-0000-0000-000000000001', 'd1000000-0000-0000-0000-000000000003', 200000),
  ('11111111-1111-1111-1111-111111111111', 'cc000000-0000-0000-0000-000000000001', 'd1000000-0000-0000-0000-000000000001', 150000),
  ('11111111-1111-1111-1111-111111111111', 'cc000000-0000-0000-0000-000000000001', 'd1000000-0000-0000-0000-000000000004', 30000),
  ('11111111-1111-1111-1111-111111111111', 'cc000000-0000-0000-0000-000000000001', 'd1000000-0000-0000-0000-000000000005', 60000),
  ('11111111-1111-1111-1111-111111111111', 'cc000000-0000-0000-0000-000000000001', 'd1000000-0000-0000-0000-000000000006', 8000),
  -- Mutton Biryani
  ('11111111-1111-1111-1111-111111111111', 'cc000000-0000-0000-0000-000000000002', 'd1000000-0000-0000-0000-000000000003', 220000),
  ('11111111-1111-1111-1111-111111111111', 'cc000000-0000-0000-0000-000000000002', 'd1000000-0000-0000-0000-000000000002', 120000),
  ('11111111-1111-1111-1111-111111111111', 'cc000000-0000-0000-0000-000000000002', 'd1000000-0000-0000-0000-000000000004', 35000),
  ('11111111-1111-1111-1111-111111111111', 'cc000000-0000-0000-0000-000000000002', 'd1000000-0000-0000-0000-000000000005', 70000),
  ('11111111-1111-1111-1111-111111111111', 'cc000000-0000-0000-0000-000000000002', 'd1000000-0000-0000-0000-000000000006', 10000),
  -- Plain Rice
  ('11111111-1111-1111-1111-111111111111', 'cc000000-0000-0000-0000-000000000003', 'd1000000-0000-0000-0000-000000000003', 300000),
  ('11111111-1111-1111-1111-111111111111', 'cc000000-0000-0000-0000-000000000003', 'd1000000-0000-0000-0000-000000000004', 10000),
  -- Chicken Karahi (Half)
  ('11111111-1111-1111-1111-111111111111', 'cc000000-0000-0000-0000-000000000004', 'd1000000-0000-0000-0000-000000000001', 400000),
  ('11111111-1111-1111-1111-111111111111', 'cc000000-0000-0000-0000-000000000004', 'd1000000-0000-0000-0000-000000000004', 60000),
  ('11111111-1111-1111-1111-111111111111', 'cc000000-0000-0000-0000-000000000004', 'd1000000-0000-0000-0000-000000000005', 100000),
  ('11111111-1111-1111-1111-111111111111', 'cc000000-0000-0000-0000-000000000004', 'd1000000-0000-0000-0000-000000000008', 80000),
  -- Chicken Tikka
  ('11111111-1111-1111-1111-111111111111', 'cc000000-0000-0000-0000-000000000006', 'd1000000-0000-0000-0000-000000000001', 250000),
  ('11111111-1111-1111-1111-111111111111', 'cc000000-0000-0000-0000-000000000006', 'd1000000-0000-0000-0000-000000000008', 30000),
  ('11111111-1111-1111-1111-111111111111', 'cc000000-0000-0000-0000-000000000006', 'd1000000-0000-0000-0000-000000000006', 5000),
  -- Tandoori Naan
  ('11111111-1111-1111-1111-111111111111', 'cc000000-0000-0000-0000-000000000007', 'd1000000-0000-0000-0000-000000000007', 120000),
  ('11111111-1111-1111-1111-111111111111', 'cc000000-0000-0000-0000-000000000007', 'd1000000-0000-0000-0000-000000000004', 5000),
  -- Raita
  ('11111111-1111-1111-1111-111111111111', 'cc000000-0000-0000-0000-000000000008', 'd1000000-0000-0000-0000-000000000008', 60000),
  ('11111111-1111-1111-1111-111111111111', 'cc000000-0000-0000-0000-000000000008', 'd1000000-0000-0000-0000-000000000005', 10000)
on conflict (tenant_id, menu_item_id, ingredient_id) do nothing;
