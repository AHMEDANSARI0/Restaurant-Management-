-- Phase 10: purane POS se data import (CSV) + full tenant export.
--
-- Har import ek batch hai: pehle validate (kuch likha nahi jata), phir commit,
-- phir zaroorat pare to rollback. Row-level log rehta hai is liye "kaunsi row
-- kyun fail hui" hamesha pata chalta hai.

-- ---------- batches ----------
create table public.import_batches (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  entity text not null check (entity in (
    'categories', 'items', 'customers', 'suppliers', 'ingredients', 'opening_stock'
  )),
  file_name text,
  status text not null default 'preview' check (status in ('preview', 'committed', 'rolled_back')),
  row_count integer not null default 0 check (row_count >= 0),
  ok_count integer not null default 0 check (ok_count >= 0),
  error_count integer not null default 0 check (error_count >= 0),
  mapping jsonb not null default '{}'::jsonb,
  summary jsonb not null default '{}'::jsonb,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  committed_at timestamptz,
  rolled_back_at timestamptz,
  unique (tenant_id, id)
);

create index import_batches_recent_idx on public.import_batches (tenant_id, created_at desc);

-- ---------- row log ----------
create table public.import_rows (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  batch_id uuid not null,
  row_no integer not null check (row_no > 0),
  raw jsonb not null default '{}'::jsonb,
  status text not null default 'ok' check (status in ('ok', 'error', 'inserted', 'skipped')),
  message text,
  created_id uuid,
  created_at timestamptz not null default now(),
  unique (tenant_id, id),
  unique (batch_id, row_no),
  foreign key (tenant_id, batch_id)
    references public.import_batches (tenant_id, id) on delete cascade
);

create index import_rows_batch_idx on public.import_rows (batch_id, row_no);

create or replace rule import_rows_no_delete as
  on delete to public.import_rows do instead nothing;
create or replace rule import_batches_no_delete as
  on delete to public.import_batches do instead nothing;

-- ---------- parsing helpers ----------
create or replace function public.import_parse_money(p_value text) returns bigint
language plpgsql
immutable
as $$
declare
  v_clean text;
begin
  v_clean := regexp_replace(coalesce(p_value, ''), '[\s,rsRS]', '', 'g');
  if v_clean = '' then
    return null;
  end if;
  if v_clean !~ '^\d+(\.\d{1,2})?$' then
    return null;
  end if;
  return round(v_clean::numeric * 100)::bigint;
end;
$$;

create or replace function public.import_parse_number(p_value text) returns numeric
language plpgsql
immutable
as $$
declare
  v_clean text;
begin
  v_clean := regexp_replace(coalesce(p_value, ''), '[\s,]', '', 'g');
  if v_clean = '' then
    return null;
  end if;
  if v_clean !~ '^\d+(\.\d{1,3})?$' then
    return null;
  end if;
  return v_clean::numeric;
end;
$$;

-- User kg / L / pcs mein likhta hai; milli base units mein convert karte hain.
create or replace function public.import_quantity_to_milli(p_value text, p_unit text) returns bigint
language sql
immutable
as $$
  select case
    when public.import_parse_number(p_value) is null then null
    when coalesce(p_unit, 'g') = 'piece'
      then round(public.import_parse_number(p_value) * 1000)::bigint
    else round(public.import_parse_number(p_value) * 1000000)::bigint
  end;
$$;

-- ---------- begin (validate only) ----------
create or replace function public.import_begin(p_payload jsonb)
returns table (out_batch uuid, out_rows integer, out_ok integer, out_errors integer)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_tenant uuid := nullif(p_payload ->> 'tenant_id', '')::uuid;
  v_entity text := lower(coalesce(p_payload ->> 'entity', ''));
  v_rows jsonb := coalesce(p_payload -> 'rows', '[]'::jsonb);
  v_batch uuid;
  v_row jsonb;
  v_no integer := 0;
  v_ok integer := 0;
  v_err integer := 0;
  v_message text;
  v_price bigint;
  v_qty bigint;
  v_unit text;
  v_name text;
  v_phone text;
begin
  if v_tenant is null then
    raise exception 'tenant_id is required' using errcode = '22023';
  end if;

  if v_entity not in ('categories', 'items', 'customers', 'suppliers', 'ingredients', 'opening_stock') then
    raise exception 'unsupported entity %', v_entity using errcode = '22023';
  end if;

  if jsonb_typeof(v_rows) <> 'array' or jsonb_array_length(v_rows) = 0 then
    raise exception 'import needs at least one row' using errcode = '22023';
  end if;

  if jsonb_array_length(v_rows) > 2000 then
    raise exception 'ek dafa mein 2000 rows tak import ho sakti hain' using errcode = '22023';
  end if;

  insert into public.import_batches (tenant_id, entity, file_name, mapping)
  values (v_tenant, v_entity, nullif(p_payload ->> 'file_name', ''), coalesce(p_payload -> 'mapping', '{}'::jsonb))
  returning id into v_batch;

  for v_row in select * from jsonb_array_elements(v_rows) loop
    v_no := v_no + 1;
    v_message := null;

    if v_entity = 'categories' then
      v_name := btrim(coalesce(v_row ->> 'name', ''));
      if v_name = '' then
        v_message := 'name khali hai';
      elsif exists (
        select 1 from public.menu_categories c where c.tenant_id = v_tenant and lower(c.name) = lower(v_name)
      ) then
        v_message := 'category pehle se mojood hai';
      end if;

    elsif v_entity = 'items' then
      v_name := btrim(coalesce(v_row ->> 'name', ''));
      v_price := public.import_parse_money(v_row ->> 'price');
      if v_name = '' then
        v_message := 'name khali hai';
      elsif v_price is null then
        v_message := 'price theek nahi (jaise 450 ya 450.50)';
      elsif not exists (
        select 1 from public.menu_categories c
        where c.tenant_id = v_tenant and lower(c.name) = lower(btrim(coalesce(v_row ->> 'category', '')))
      ) then
        v_message := 'category nahi mili: ' || coalesce(v_row ->> 'category', '(khali)');
      elsif exists (
        select 1 from public.menu_items i where i.tenant_id = v_tenant and lower(i.name) = lower(v_name)
      ) then
        v_message := 'item pehle se mojood hai';
      end if;

    elsif v_entity = 'customers' then
      v_phone := public.normalize_phone(v_row ->> 'phone');
      if v_phone is null or length(v_phone) < 7 then
        v_message := 'phone theek nahi';
      elsif exists (
        select 1 from public.customers c where c.tenant_id = v_tenant and c.phone = v_phone
      ) then
        v_message := 'ye phone pehle se mojood hai';
      end if;

    elsif v_entity = 'suppliers' then
      v_name := btrim(coalesce(v_row ->> 'name', ''));
      if v_name = '' then
        v_message := 'name khali hai';
      elsif exists (
        select 1 from public.suppliers s where s.tenant_id = v_tenant and lower(s.name) = lower(v_name)
      ) then
        v_message := 'supplier pehle se mojood hai';
      end if;

    elsif v_entity = 'ingredients' then
      v_name := btrim(coalesce(v_row ->> 'name', ''));
      v_unit := lower(btrim(coalesce(v_row ->> 'unit', 'g')));
      if v_name = '' then
        v_message := 'name khali hai';
      elsif v_unit not in ('g', 'ml', 'piece') then
        v_message := 'unit g / ml / piece mein se ho';
      elsif exists (
        select 1 from public.ingredients i where i.tenant_id = v_tenant and lower(i.name) = lower(v_name)
      ) then
        v_message := 'ingredient pehle se mojood hai';
      end if;

    else
      -- opening_stock
      v_name := btrim(coalesce(v_row ->> 'ingredient', ''));
      v_qty := public.import_quantity_to_milli(v_row ->> 'quantity', 'g');
      if not exists (
        select 1 from public.ingredients i where i.tenant_id = v_tenant and lower(i.name) = lower(v_name)
      ) then
        v_message := 'ingredient nahi mila: ' || coalesce(v_name, '(khali)');
      elsif v_qty is null or v_qty <= 0 then
        v_message := 'quantity theek nahi (jaise 2.5)';
      end if;
    end if;

    if v_message is null then
      v_ok := v_ok + 1;
    else
      v_err := v_err + 1;
    end if;

    insert into public.import_rows (tenant_id, batch_id, row_no, raw, status, message)
    values (v_tenant, v_batch, v_no, coalesce(v_row, '{}'::jsonb),
            case when v_message is null then 'ok' else 'error' end, v_message);
  end loop;

  update public.import_batches
  set row_count = v_no, ok_count = v_ok, error_count = v_err
  where id = v_batch;

  return query select v_batch, v_no, v_ok, v_err;
end;
$$;

-- ---------- commit ----------
create or replace function public.import_commit(p_batch uuid)
returns table (out_batch uuid, out_inserted integer, out_failed integer, out_status text)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_batch public.import_batches;
  v_row public.import_rows;
  v_inserted integer := 0;
  v_failed integer := 0;
  v_new_id uuid;
  v_price bigint;
  v_qty bigint;
  v_cat uuid;
  v_tax uuid;
  v_ing public.ingredients;
begin
  select * into v_batch from public.import_batches where id = p_batch;
  if not found then
    raise exception 'import batch not found' using errcode = 'P0002';
  end if;

  if v_batch.status <> 'preview' then
    raise exception 'batch is already %', v_batch.status using errcode = '22023';
  end if;

  for v_row in
    select * from public.import_rows
    where batch_id = p_batch and status = 'ok'
    order by row_no
  loop
    v_new_id := null;

    begin
      if v_batch.entity = 'categories' then
        insert into public.menu_categories (tenant_id, name, name_ur, sort_order)
        values (
          v_batch.tenant_id,
          btrim(v_row.raw ->> 'name'),
          nullif(btrim(coalesce(v_row.raw ->> 'name_ur', '')), ''),
          coalesce(public.import_parse_number(v_row.raw ->> 'sort_order'), 0)::integer
        )
        returning id into v_new_id;

      elsif v_batch.entity = 'items' then
        select c.id into v_cat from public.menu_categories c
        where c.tenant_id = v_batch.tenant_id
          and lower(c.name) = lower(btrim(coalesce(v_row.raw ->> 'category', '')))
        limit 1;

        select t.id into v_tax from public.tax_rates t
        where t.tenant_id = v_batch.tenant_id and t.is_active
        order by t.rate_bps desc
        limit 1;

        v_price := public.import_parse_money(v_row.raw ->> 'price');

        insert into public.menu_items (
          tenant_id, category_id, tax_rate_id, name, name_ur, sku,
          base_price_minor, is_weighed, sort_order
        ) values (
          v_batch.tenant_id, v_cat, v_tax,
          btrim(v_row.raw ->> 'name'),
          nullif(btrim(coalesce(v_row.raw ->> 'name_ur', '')), ''),
          nullif(btrim(coalesce(v_row.raw ->> 'sku', '')), ''),
          v_price,
          lower(coalesce(v_row.raw ->> 'is_weighed', 'no')) in ('yes', 'true', '1', 'haan'),
          coalesce(public.import_parse_number(v_row.raw ->> 'sort_order'), 0)::integer
        )
        returning id into v_new_id;

      elsif v_batch.entity = 'customers' then
        insert into public.customers (tenant_id, phone, name, email, is_opted_in, consent_at, consent_source)
        values (
          v_batch.tenant_id,
          public.normalize_phone(v_row.raw ->> 'phone'),
          nullif(btrim(coalesce(v_row.raw ->> 'name', '')), ''),
          nullif(btrim(coalesce(v_row.raw ->> 'email', '')), ''),
          lower(coalesce(v_row.raw ->> 'opted_in', 'no')) in ('yes', 'true', '1', 'haan'),
          case when lower(coalesce(v_row.raw ->> 'opted_in', 'no')) in ('yes', 'true', '1', 'haan')
               then now() else null end,
          'import'
        )
        returning id into v_new_id;

      elsif v_batch.entity = 'suppliers' then
        insert into public.suppliers (tenant_id, name, phone, address)
        values (
          v_batch.tenant_id,
          btrim(v_row.raw ->> 'name'),
          nullif(btrim(coalesce(v_row.raw ->> 'phone', '')), ''),
          nullif(btrim(coalesce(v_row.raw ->> 'address', '')), '')
        )
        returning id into v_new_id;

      elsif v_batch.entity = 'ingredients' then
        insert into public.ingredients (tenant_id, name, unit, cost_per_1000_minor, reorder_level_milli)
        values (
          v_batch.tenant_id,
          btrim(v_row.raw ->> 'name'),
          lower(btrim(coalesce(v_row.raw ->> 'unit', 'g'))),
          coalesce(public.import_parse_money(v_row.raw ->> 'cost_per_unit'), 0),
          coalesce(
            public.import_quantity_to_milli(
              v_row.raw ->> 'reorder_level',
              lower(btrim(coalesce(v_row.raw ->> 'unit', 'g')))
            ),
            0
          )
        )
        returning id into v_new_id;

      else
        select * into v_ing from public.ingredients i
        where i.tenant_id = v_batch.tenant_id
          and lower(i.name) = lower(btrim(coalesce(v_row.raw ->> 'ingredient', '')))
        limit 1;

        v_qty := public.import_quantity_to_milli(v_row.raw ->> 'quantity', v_ing.unit);

        insert into public.stock_movements (
          tenant_id, branch_id, ingredient_id, kind,
          quantity_delta_milli, unit_cost_minor, value_minor, reference_type, note
        ) values (
          v_batch.tenant_id,
          coalesce(
            nullif(v_row.raw ->> 'branch_id', '')::uuid,
            (select b.id from public.branches b where b.tenant_id = v_batch.tenant_id and b.is_active
             order by b.created_at limit 1)
          ),
          v_ing.id, 'opening', v_qty, v_ing.cost_per_1000_minor,
          public.stock_value_minor(v_qty, v_ing.cost_per_1000_minor),
          'manual', 'imported opening stock'
        )
        returning id into v_new_id;

        perform public.inventory_refresh_86(
          v_batch.tenant_id,
          (select branch_id from public.stock_movements where id = v_new_id)
        );
      end if;

      update public.import_rows
      set status = 'inserted', created_id = v_new_id, message = null
      where id = v_row.id;

      v_inserted := v_inserted + 1;
    exception when others then
      v_failed := v_failed + 1;
      update public.import_rows
      set status = 'error', message = sqlerrm
      where id = v_row.id;
    end;
  end loop;

  update public.import_batches
  set status = 'committed',
      committed_at = now(),
      ok_count = v_inserted,
      error_count = (select count(*) from public.import_rows where batch_id = p_batch and status = 'error'),
      summary = jsonb_build_object('inserted', v_inserted, 'failed', v_failed)
  where id = p_batch;

  return query select p_batch, v_inserted, v_failed, 'committed'::text;
end;
$$;

-- ---------- rollback ----------
create or replace function public.import_rollback(p_batch uuid)
returns table (out_batch uuid, out_removed integer, out_skipped integer, out_status text)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_batch public.import_batches;
  v_row public.import_rows;
  v_removed integer := 0;
  v_skipped integer := 0;
  v_movement public.stock_movements;
begin
  select * into v_batch from public.import_batches where id = p_batch;
  if not found then
    raise exception 'import batch not found' using errcode = 'P0002';
  end if;

  if v_batch.status <> 'committed' then
    raise exception 'only committed batches can be rolled back' using errcode = '22023';
  end if;

  for v_row in
    select * from public.import_rows
    where batch_id = p_batch and status = 'inserted' and created_id is not null
    order by row_no desc
  loop
    begin
      if v_batch.entity = 'categories' then
        delete from public.menu_categories where id = v_row.created_id and tenant_id = v_batch.tenant_id;
      elsif v_batch.entity = 'items' then
        delete from public.menu_items where id = v_row.created_id and tenant_id = v_batch.tenant_id;
      elsif v_batch.entity = 'customers' then
        delete from public.customers where id = v_row.created_id and tenant_id = v_batch.tenant_id;
      elsif v_batch.entity = 'suppliers' then
        delete from public.suppliers where id = v_row.created_id and tenant_id = v_batch.tenant_id;
      elsif v_batch.entity = 'ingredients' then
        delete from public.ingredients where id = v_row.created_id and tenant_id = v_batch.tenant_id;
      else
        -- opening stock: ledger immutable hai, is liye ulti entry likhte hain
        select * into v_movement from public.stock_movements
        where id = v_row.created_id and tenant_id = v_batch.tenant_id;
        if found then
          insert into public.stock_movements (
            tenant_id, branch_id, ingredient_id, kind,
            quantity_delta_milli, unit_cost_minor, value_minor, reference_type, note
          ) values (
            v_movement.tenant_id, v_movement.branch_id, v_movement.ingredient_id, 'adjustment',
            -v_movement.quantity_delta_milli, v_movement.unit_cost_minor, -v_movement.value_minor,
            'manual', 'import rollback'
          );
        end if;
      end if;

      update public.import_rows set status = 'skipped', message = 'rolled back' where id = v_row.id;
      v_removed := v_removed + 1;
    exception when others then
      v_skipped := v_skipped + 1;
      update public.import_rows set message = 'rollback: ' || sqlerrm where id = v_row.id;
    end;
  end loop;

  update public.import_batches
  set status = 'rolled_back', rolled_back_at = now(),
      summary = jsonb_build_object('removed', v_removed, 'skipped', v_skipped)
  where id = p_batch;

  return query select p_batch, v_removed, v_skipped, 'rolled_back'::text;
end;
$$;

-- ---------- export (full tenant data, JSON) ----------
create or replace function public.export_tenant_data(p_tenant uuid)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'exported_at', now(),
    'tenant', (select to_jsonb(t) from public.tenants t where t.id = p_tenant),
    'branches', coalesce((select jsonb_agg(to_jsonb(b) - 'tenant_id') from public.branches b where b.tenant_id = p_tenant), '[]'::jsonb),
    'categories', coalesce((select jsonb_agg(to_jsonb(c) - 'tenant_id') from public.menu_categories c where c.tenant_id = p_tenant), '[]'::jsonb),
    'items', coalesce((select jsonb_agg(to_jsonb(i) - 'tenant_id') from public.menu_items i where i.tenant_id = p_tenant), '[]'::jsonb),
    'tax_rates', coalesce((select jsonb_agg(to_jsonb(r) - 'tenant_id') from public.tax_rates r where r.tenant_id = p_tenant), '[]'::jsonb),
    'customers', coalesce((select jsonb_agg(to_jsonb(c) - 'tenant_id') from public.customers c where c.tenant_id = p_tenant), '[]'::jsonb),
    'suppliers', coalesce((select jsonb_agg(to_jsonb(s) - 'tenant_id') from public.suppliers s where s.tenant_id = p_tenant), '[]'::jsonb),
    'ingredients', coalesce((select jsonb_agg(to_jsonb(i) - 'tenant_id') from public.ingredients i where i.tenant_id = p_tenant), '[]'::jsonb),
    'recipes', coalesce((select jsonb_agg(to_jsonb(r) - 'tenant_id') from public.recipe_lines r where r.tenant_id = p_tenant), '[]'::jsonb),
    'orders', coalesce((select jsonb_agg(to_jsonb(o) - 'tenant_id') from public.orders o where o.tenant_id = p_tenant), '[]'::jsonb),
    'order_items', coalesce((select jsonb_agg(to_jsonb(i) - 'tenant_id') from public.order_items i where i.tenant_id = p_tenant), '[]'::jsonb),
    'payments', coalesce((select jsonb_agg(to_jsonb(p) - 'tenant_id') from public.order_payments p where p.tenant_id = p_tenant), '[]'::jsonb),
    'discounts', coalesce((select jsonb_agg(to_jsonb(d) - 'tenant_id') from public.discounts d where d.tenant_id = p_tenant), '[]'::jsonb),
    'loyalty_ledger', coalesce((select jsonb_agg(to_jsonb(l) - 'tenant_id') from public.loyalty_ledger l where l.tenant_id = p_tenant), '[]'::jsonb)
  );
$$;

-- ---------- RLS ----------
alter table public.import_batches enable row level security;
alter table public.import_rows enable row level security;

create policy import_batches_select on public.import_batches for select
  using (tenant_id = public.auth_tenant_id());
create policy import_rows_select on public.import_rows for select
  using (tenant_id = public.auth_tenant_id());

-- ---------- permissions ----------
revoke all on function public.import_begin(jsonb) from public;
revoke all on function public.import_commit(uuid) from public;
revoke all on function public.import_rollback(uuid) from public;
revoke all on function public.export_tenant_data(uuid) from public;

grant execute on function public.import_begin(jsonb) to service_role;
grant execute on function public.import_commit(uuid) to service_role;
grant execute on function public.import_rollback(uuid) to service_role;
grant execute on function public.export_tenant_data(uuid) to service_role;
