-- Phase 1: orders, order lines, and gap-free order numbering.
-- Money columns are bigint minor units. Every order row is immutable once paid;
-- nothing here allows a hard delete.

-- ---------- orders ----------
create table public.orders (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  branch_id uuid not null,
  business_date date not null,
  order_number integer not null check (order_number > 0),
  number_block_id uuid references public.order_number_blocks (id) on delete restrict,
  device_id uuid,
  client_order_id uuid not null,
  idempotency_key text not null,
  order_type text not null check (order_type in ('dine_in', 'takeaway', 'delivery', 'pickup')),
  status text not null default 'open'
    check (status in ('open', 'sent_to_kitchen', 'ready', 'served', 'completed', 'voided')),
  source text not null default 'pos'
    check (source in ('pos', 'website', 'widget', 'api', 'qr', 'phone', 'aggregator')),
  table_label text,
  customer_name text,
  customer_phone text,
  notes text,
  currency text not null,
  currency_exponent smallint not null check (currency_exponent between 0 and 4),
  tax_mode text not null check (tax_mode in ('inclusive', 'exclusive')),
  subtotal_minor bigint not null check (subtotal_minor >= 0),
  discount_minor bigint not null default 0 check (discount_minor >= 0),
  service_charge_minor bigint not null default 0 check (service_charge_minor >= 0),
  tax_minor bigint not null default 0 check (tax_minor >= 0),
  tip_minor bigint not null default 0 check (tip_minor >= 0),
  rounding_minor bigint not null default 0,
  total_minor bigint not null check (total_minor >= 0),
  tax_breakdown jsonb not null default '[]'::jsonb,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, id),
  unique (tenant_id, idempotency_key),
  unique (tenant_id, client_order_id),
  unique (tenant_id, branch_id, business_date, order_number),
  foreign key (tenant_id, branch_id)
    references public.branches (tenant_id, id) on delete restrict
);

-- ---------- order lines (frozen snapshot) ----------
create table public.order_items (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  order_id uuid not null,
  menu_item_id uuid,
  line_no integer not null check (line_no > 0),
  name text not null,
  unit_price_minor bigint not null check (unit_price_minor >= 0),
  quantity_milli integer not null check (quantity_milli > 0),
  gross_minor bigint not null check (gross_minor >= 0),
  discount_minor bigint not null default 0 check (discount_minor >= 0),
  tax_rate_id uuid,
  tax_name text,
  tax_rate_bps integer check (tax_rate_bps between 0 and 10000),
  tax_inclusive boolean not null default false,
  tax_minor bigint not null default 0 check (tax_minor >= 0),
  total_minor bigint not null check (total_minor >= 0),
  notes text,
  created_at timestamptz not null default now(),
  unique (tenant_id, id),
  unique (order_id, line_no),
  foreign key (tenant_id, order_id)
    references public.orders (tenant_id, id) on delete cascade,
  foreign key (tenant_id, menu_item_id)
    references public.menu_items (tenant_id, id) on delete set null
);

create table public.order_item_modifiers (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  order_item_id uuid not null,
  modifier_option_id uuid,
  name text not null,
  price_delta_minor bigint not null default 0,
  quantity integer not null default 1 check (quantity > 0),
  created_at timestamptz not null default now(),
  foreign key (tenant_id, order_item_id)
    references public.order_items (tenant_id, id) on delete cascade,
  foreign key (tenant_id, modifier_option_id)
    references public.modifier_options (tenant_id, id) on delete set null
);

-- ---------- indexes ----------
create index orders_tenant_date_idx on public.orders (tenant_id, business_date, order_number);
create index orders_branch_status_idx on public.orders (tenant_id, branch_id, status);
create index orders_created_idx on public.orders (tenant_id, created_at desc);
create index order_items_order_idx on public.order_items (tenant_id, order_id, line_no);
create index order_item_modifiers_item_idx on public.order_item_modifiers (tenant_id, order_item_id);
create index order_number_blocks_scope_idx
  on public.order_number_blocks (tenant_id, branch_id, business_date, end_number desc);

-- ---------- updated_at ----------
create trigger orders_updated_at before update on public.orders
  for each row execute function public.set_updated_at();

-- ---------- RLS ----------
alter table public.orders enable row level security;
alter table public.order_items enable row level security;
alter table public.order_item_modifiers enable row level security;

create policy orders_select on public.orders for select
  using (tenant_id = public.auth_tenant_id());

create policy orders_insert on public.orders for insert
  with check (tenant_id = public.auth_tenant_id());

create policy orders_update on public.orders for update
  using (tenant_id = public.auth_tenant_id())
  with check (tenant_id = public.auth_tenant_id());

create policy order_items_select on public.order_items for select
  using (tenant_id = public.auth_tenant_id());

create policy order_items_insert on public.order_items for insert
  with check (tenant_id = public.auth_tenant_id());

create policy order_item_modifiers_select on public.order_item_modifiers for select
  using (tenant_id = public.auth_tenant_id());

create policy order_item_modifiers_insert on public.order_item_modifiers for insert
  with check (tenant_id = public.auth_tenant_id());

-- Orders are never hard-deleted: voiding is a status change.
create or replace rule orders_no_delete as on delete to public.orders do instead nothing;

-- ---------- numbering: reserve a block ----------
-- Invariants:
--   * numbers are unique per (tenant, branch, business_date) — enforced by a unique constraint
--   * the series strictly increases; only an unreturned tail (device loss) can leave a gap
--   * the free tail of the newest block is reused before a new block is minted
create or replace function public.reserve_order_number_block(
  p_tenant uuid,
  p_branch uuid,
  p_business_date date,
  p_device uuid default null,
  p_size integer default 25
) returns table (block_id uuid, start_number integer, end_number integer)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_block uuid;
  v_start integer;
  v_end integer;
  v_last_id uuid;
  v_last_tail integer;
  v_last_end integer;
begin
  if p_size < 1 or p_size > 500 then
    raise exception 'block size must be between 1 and 500' using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(
    hashtext(p_tenant::text || ':' || p_branch::text || ':' || p_business_date::text)
  );

  select b.id, b.released_from, b.end_number
    into v_last_id, v_last_tail, v_last_end
  from public.order_number_blocks b
  where b.tenant_id = p_tenant
    and b.branch_id = p_branch
    and b.business_date = p_business_date
  order by b.end_number desc
  limit 1;

  if v_last_tail is not null and v_last_tail <= v_last_end then
    -- Take the whole remaining tail so the series stays strictly increasing and gap-free.
    v_start := v_last_tail;
    v_end := v_last_end;
    update public.order_number_blocks
      set released_from = v_last_end + 1
      where id = v_last_id;
  else
    v_start := coalesce(v_last_end, 0) + 1;
    v_end := v_start + p_size - 1;
  end if;

  insert into public.order_number_blocks
    (tenant_id, branch_id, business_date, device_id, start_number, end_number)
  values (p_tenant, p_branch, p_business_date, p_device, v_start, v_end)
  returning id into v_block;

  return query select v_block, v_start, v_end;
end;
$$;

-- ---------- numbering: return the unused tail ----------
create or replace function public.release_order_number_block(
  p_block uuid,
  p_last_used integer
) returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_block public.order_number_blocks;
  v_highest integer;
begin
  select * into v_block from public.order_number_blocks where id = p_block for update;
  if not found then
    raise exception 'number block % not found', p_block using errcode = 'P0002';
  end if;

  select coalesce(max(o.order_number), 0) into v_highest
  from public.orders o
  where o.number_block_id = p_block;

  if p_last_used < v_block.start_number - 1 then
    raise exception 'last used number % is below block start %', p_last_used, v_block.start_number
      using errcode = '22023';
  end if;

  if p_last_used < v_highest then
    raise exception 'block % already issued number %, cannot release below it', p_block, v_highest
      using errcode = '22023';
  end if;

  update public.order_number_blocks
    set released_from = case
      when p_last_used >= v_block.end_number then null
      else p_last_used + 1
    end
    where id = p_block;
end;
$$;

-- ---------- order validation trigger ----------
-- A stored order must sit inside the block it claims and its totals must reconcile.
create or replace function public.validate_order_row() returns trigger
language plpgsql
as $$
declare
  v_block public.order_number_blocks;
begin
  if new.number_block_id is not null then
    select * into v_block from public.order_number_blocks where id = new.number_block_id;
    if not found then
      raise exception 'number block % not found', new.number_block_id using errcode = 'P0002';
    end if;
    if v_block.tenant_id <> new.tenant_id then
      raise exception 'number block belongs to another tenant' using errcode = '42501';
    end if;
    if v_block.branch_id <> new.branch_id then
      raise exception 'number block belongs to another branch' using errcode = '42501';
    end if;
    if v_block.business_date <> new.business_date then
      raise exception 'number block belongs to another business day' using errcode = '42501';
    end if;
    if new.order_number < v_block.start_number or new.order_number > v_block.end_number then
      raise exception 'order number % is outside block range %-%',
        new.order_number, v_block.start_number, v_block.end_number using errcode = '22023';
    end if;
  end if;

  if round(new.discount_minor) > new.subtotal_minor then
    raise exception 'discount exceeds subtotal' using errcode = '22023';
  end if;

  return new;
end;
$$;

create trigger orders_validate before insert or update on public.orders
  for each row execute function public.validate_order_row();

-- ---------- atomic order creation ----------
-- Called with a server-recomputed payload. Handles idempotency, numbering and
-- line inserts inside one transaction. Returns the order id and its official number.
create or replace function public.create_order(
  p_payload jsonb
) returns table (order_id uuid, order_number integer, idempotent boolean)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_existing public.orders;
  v_tenant uuid := (p_payload ->> 'tenant_id')::uuid;
  v_branch uuid := (p_payload ->> 'branch_id')::uuid;
  v_business_date date := (p_payload ->> 'business_date')::date;
  v_device uuid := nullif(p_payload ->> 'device_id', '')::uuid;
  v_idempotency text := p_payload ->> 'idempotency_key';
  v_client_order uuid := (p_payload ->> 'client_order_id')::uuid;
  v_block uuid;
  v_start integer;
  v_end integer;
  v_number integer;
  v_order_id uuid;
  v_line jsonb;
  v_line_no integer := 0;
  v_line_id uuid;
  v_mod jsonb;
begin
  if v_idempotency is null or length(v_idempotency) < 8 then
    raise exception 'idempotency_key is required' using errcode = '22023';
  end if;

  select * into v_existing from public.orders o
  where o.tenant_id = v_tenant and o.idempotency_key = v_idempotency;

  if found then
    return query select v_existing.id, v_existing.order_number, true;
    return;
  end if;

  select * into v_existing from public.orders o
  where o.tenant_id = v_tenant and o.client_order_id = v_client_order;

  if found then
    return query select v_existing.id, v_existing.order_number, true;
    return;
  end if;

  perform pg_advisory_xact_lock(
    hashtext(v_tenant::text || ':' || v_branch::text || ':' || v_business_date::text)
  );

  select b.id, b.start_number, b.end_number into v_block, v_start, v_end
  from public.order_number_blocks b
  where b.tenant_id = v_tenant
    and b.branch_id = v_branch
    and b.business_date = v_business_date
    and b.device_id is not distinct from v_device
    and b.released_from is null
    and not exists (
      select 1 from public.orders o
      where o.number_block_id = b.id
        and o.order_number >= b.end_number
    )
  order by b.start_number
  limit 1;

  if v_block is null then
    select r.block_id, r.start_number, r.end_number into v_block, v_start, v_end
    from public.reserve_order_number_block(v_tenant, v_branch, v_business_date, v_device, 25) r;
  end if;

  select coalesce(max(o.order_number), v_start - 1) + 1 into v_number
  from public.orders o
  where o.number_block_id = v_block;

  if v_number > v_end then
    select r.block_id, r.start_number, r.end_number into v_block, v_start, v_end
    from public.reserve_order_number_block(v_tenant, v_branch, v_business_date, v_device, 25) r;
    v_number := v_start;
  end if;

  insert into public.orders (
    tenant_id, branch_id, business_date, order_number, number_block_id, device_id,
    client_order_id, idempotency_key, order_type, status, source, table_label,
    customer_name, customer_phone, notes, currency, currency_exponent, tax_mode,
    subtotal_minor, discount_minor, service_charge_minor, tax_minor, tip_minor,
    rounding_minor, total_minor, tax_breakdown, created_by
  ) values (
    v_tenant, v_branch, v_business_date, v_number, v_block, v_device,
    v_client_order, v_idempotency,
    p_payload ->> 'order_type',
    coalesce(p_payload ->> 'status', 'open'),
    coalesce(p_payload ->> 'source', 'pos'),
    p_payload ->> 'table_label',
    p_payload ->> 'customer_name',
    p_payload ->> 'customer_phone',
    p_payload ->> 'notes',
    p_payload ->> 'currency',
    (p_payload ->> 'currency_exponent')::smallint,
    p_payload ->> 'tax_mode',
    (p_payload ->> 'subtotal_minor')::bigint,
    coalesce((p_payload ->> 'discount_minor')::bigint, 0),
    coalesce((p_payload ->> 'service_charge_minor')::bigint, 0),
    coalesce((p_payload ->> 'tax_minor')::bigint, 0),
    coalesce((p_payload ->> 'tip_minor')::bigint, 0),
    coalesce((p_payload ->> 'rounding_minor')::bigint, 0),
    (p_payload ->> 'total_minor')::bigint,
    coalesce(p_payload -> 'tax_breakdown', '[]'::jsonb),
    nullif(p_payload ->> 'created_by', '')::uuid
  )
  returning id into v_order_id;

  for v_line in select * from jsonb_array_elements(p_payload -> 'lines')
  loop
    v_line_no := v_line_no + 1;
    insert into public.order_items (
      tenant_id, order_id, menu_item_id, line_no, name, unit_price_minor,
      quantity_milli, gross_minor, discount_minor, tax_rate_id, tax_name,
      tax_rate_bps, tax_inclusive, tax_minor, total_minor, notes
    ) values (
      v_tenant,
      v_order_id,
      nullif(v_line ->> 'menu_item_id', '')::uuid,
      v_line_no,
      v_line ->> 'name',
      (v_line ->> 'unit_price_minor')::bigint,
      (v_line ->> 'quantity_milli')::integer,
      (v_line ->> 'gross_minor')::bigint,
      coalesce((v_line ->> 'discount_minor')::bigint, 0),
      nullif(v_line ->> 'tax_rate_id', '')::uuid,
      v_line ->> 'tax_name',
      nullif(v_line ->> 'tax_rate_bps', '')::integer,
      coalesce((v_line ->> 'tax_inclusive')::boolean, false),
      coalesce((v_line ->> 'tax_minor')::bigint, 0),
      (v_line ->> 'total_minor')::bigint,
      v_line ->> 'notes'
    )
    returning id into v_line_id;

    for v_mod in select * from jsonb_array_elements(coalesce(v_line -> 'modifiers', '[]'::jsonb))
    loop
      insert into public.order_item_modifiers (
        tenant_id, order_item_id, modifier_option_id, name, price_delta_minor, quantity
      ) values (
        v_tenant,
        v_line_id,
        nullif(v_mod ->> 'modifier_option_id', '')::uuid,
        v_mod ->> 'name',
        coalesce((v_mod ->> 'price_delta_minor')::bigint, 0),
        coalesce((v_mod ->> 'quantity')::integer, 1)
      );
    end loop;
  end loop;

  return query select v_order_id, v_number, false;
end;
$$;

revoke all on function public.reserve_order_number_block(uuid, uuid, date, uuid, integer) from public;
revoke all on function public.release_order_number_block(uuid, integer) from public;
revoke all on function public.create_order(jsonb) from public;
grant execute on function public.reserve_order_number_block(uuid, uuid, date, uuid, integer) to service_role;
grant execute on function public.release_order_number_block(uuid, integer) to service_role;
grant execute on function public.create_order(jsonb) to service_role;
