-- ============================================================
--  0033_petty_cash_fiscal.sql
--  Phase 45.3 — hisaab ka aakhri hissa:
--    1) Petty cash — chhota cash box (chai, rickshaw, sabzi)
--    2) Fiscal invoice numbering — INV-2026-000001 (gapless) + FBR stub
--  Run order: setup.sql -> 0001 .. 0033 -> this file.
-- ============================================================

-- ---------- 1. petty cash ----------
create table if not exists public.petty_cash_boxes (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  branch_id uuid not null,
  name text not null check (length(btrim(name)) between 1 and 60),
  float_minor bigint not null default 0 check (float_minor >= 0),
  is_active boolean not null default true,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, id),
  constraint petty_cash_boxes_branch_fk foreign key (tenant_id, branch_id)
    references public.branches (tenant_id, id) on delete restrict
);

create table if not exists public.petty_cash_entries (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  box_id uuid not null,
  kind text not null check (kind in ('in', 'out')),
  amount_minor bigint not null check (amount_minor > 0),
  category text check (category in (
    'rent', 'utilities', 'salaries', 'gas', 'packaging',
    'maintenance', 'marketing', 'transport', 'supplies', 'other'
  )),
  reason text not null check (length(btrim(reason)) between 3 and 200),
  expense_id uuid,
  occurred_on date not null default current_date,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  unique (tenant_id, id),
  constraint petty_cash_entries_box_fk foreign key (tenant_id, box_id)
    references public.petty_cash_boxes (tenant_id, id) on delete restrict,
  constraint petty_cash_entries_expense_fk foreign key (tenant_id, expense_id)
    references public.expenses (tenant_id, id) on delete set null,
  constraint petty_cash_entries_out_category check (kind = 'in' or category is not null)
);

create index if not exists petty_cash_entries_box_idx
  on public.petty_cash_entries (tenant_id, box_id, occurred_on desc);

drop trigger if exists petty_cash_boxes_updated_at on public.petty_cash_boxes;
create trigger petty_cash_boxes_updated_at before update on public.petty_cash_boxes
  for each row execute function public.set_updated_at();

create or replace function public.petty_cash_balance(p_box uuid) returns bigint
language sql stable security definer set search_path = public as $$
  select coalesce(b.float_minor, 0)
       + coalesce(sum(case when e.kind = 'in' then e.amount_minor else -e.amount_minor end), 0)
  from public.petty_cash_boxes b
  left join public.petty_cash_entries e on e.box_id = b.id and e.tenant_id = b.tenant_id
  where b.id = p_box
  group by b.float_minor;
$$;

create or replace function public.petty_cash_box_save(p jsonb)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_tenant uuid := (p ->> 'tenant_id')::uuid;
  v_branch uuid := (p ->> 'branch_id')::uuid;
  v_id uuid := nullif(btrim(coalesce(p ->> 'id', '')), '')::uuid;
  v_name text := btrim(coalesce(p ->> 'name', ''));
  v_float bigint := coalesce((p ->> 'float_minor')::bigint, 0);
  v_by uuid := nullif(btrim(coalesce(p ->> 'created_by', '')), '')::uuid;
begin
  if length(v_name) < 1 or length(v_name) > 60 then
    raise exception 'name is required (1-60 characters)' using errcode = '22023';
  end if;

  if v_float < 0 then
    raise exception 'float cannot be negative' using errcode = '22023';
  end if;

  if not exists (select 1 from public.branches where tenant_id = v_tenant and id = v_branch) then
    raise exception 'branch not found' using errcode = 'P0002';
  end if;

  if v_id is null then
    insert into public.petty_cash_boxes (tenant_id, branch_id, name, float_minor, created_by)
    values (v_tenant, v_branch, v_name, v_float, v_by)
    returning id into v_id;
  else
    update public.petty_cash_boxes
      set name = v_name, float_minor = v_float
      where id = v_id and tenant_id = v_tenant;

    if not found then
      raise exception 'petty cash box not found' using errcode = 'P0002';
    end if;
  end if;

  return jsonb_build_object('id', v_id, 'balance_minor', public.petty_cash_balance(v_id));
end;
$$;

/** Box se kharcha: expense bhi banta hai (P&L mein aaye) aur box se paisa kam hota hai. */
create or replace function public.petty_cash_spend(p jsonb)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_tenant uuid := (p ->> 'tenant_id')::uuid;
  v_box uuid := (p ->> 'box_id')::uuid;
  v_amount bigint := (p ->> 'amount_minor')::bigint;
  v_category text := coalesce(nullif(btrim(p ->> 'category'), ''), 'other');
  v_reason text := btrim(coalesce(p ->> 'reason', ''));
  v_on date := coalesce(nullif(p ->> 'occurred_on', '')::date, current_date);
  v_by uuid := nullif(btrim(coalesce(p ->> 'created_by', '')), '')::uuid;
  v_box_row public.petty_cash_boxes;
  v_balance bigint;
  v_expense uuid;
  v_entry uuid;
begin
  if v_amount is null or v_amount <= 0 then
    raise exception 'amount must be positive' using errcode = '22023';
  end if;

  if length(v_reason) < 3 then
    raise exception 'a reason is required (3+ characters)' using errcode = '22023';
  end if;

  if v_on > current_date then
    raise exception 'spend date cannot be in the future' using errcode = '22023';
  end if;

  select * into v_box_row from public.petty_cash_boxes
  where id = v_box and tenant_id = v_tenant
  for update;

  if not found then
    raise exception 'petty cash box not found' using errcode = 'P0002';
  end if;

  if not v_box_row.is_active then
    raise exception 'this petty cash box is closed' using errcode = '22023';
  end if;

  v_balance := public.petty_cash_balance(v_box);

  if v_amount > v_balance then
    raise exception 'not enough cash in the box (balance %, asked %)', v_balance, v_amount
      using errcode = '22023';
  end if;

  insert into public.expenses (
    tenant_id, branch_id, category, amount_minor, spent_on, paid_via, note, created_by, source
  ) values (
    v_tenant, v_box_row.branch_id, v_category, v_amount, v_on, 'cash', v_reason, v_by, 'petty_cash'
  )
  returning id into v_expense;

  insert into public.petty_cash_entries (
    tenant_id, box_id, kind, amount_minor, category, reason, expense_id, occurred_on, created_by
  ) values (
    v_tenant, v_box, 'out', v_amount, v_category, v_reason, v_expense, v_on, v_by
  )
  returning id into v_entry;

  return jsonb_build_object(
    'entry_id', v_entry,
    'expense_id', v_expense,
    'balance_minor', public.petty_cash_balance(v_box)
  );
end;
$$;

/** Counter se box mein paisa daalna (top-up). */
create or replace function public.petty_cash_topup(p jsonb)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_tenant uuid := (p ->> 'tenant_id')::uuid;
  v_box uuid := (p ->> 'box_id')::uuid;
  v_amount bigint := (p ->> 'amount_minor')::bigint;
  v_reason text := btrim(coalesce(p ->> 'reason', ''));
  v_on date := coalesce(nullif(p ->> 'occurred_on', '')::date, current_date);
  v_by uuid := nullif(btrim(coalesce(p ->> 'created_by', '')), '')::uuid;
  v_entry uuid;
begin
  if v_amount is null or v_amount <= 0 then
    raise exception 'amount must be positive' using errcode = '22023';
  end if;

  if length(v_reason) < 3 then
    raise exception 'a reason is required (3+ characters)' using errcode = '22023';
  end if;

  if not exists (
    select 1 from public.petty_cash_boxes
    where id = v_box and tenant_id = v_tenant and is_active
  ) then
    raise exception 'petty cash box not found' using errcode = 'P0002';
  end if;

  insert into public.petty_cash_entries (
    tenant_id, box_id, kind, amount_minor, reason, occurred_on, created_by
  ) values (
    v_tenant, v_box, 'in', v_amount, v_reason, v_on, v_by
  )
  returning id into v_entry;

  return jsonb_build_object('entry_id', v_entry, 'balance_minor', public.petty_cash_balance(v_box));
end;
$$;

create or replace function public.petty_cash_list(p jsonb)
returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(row order by row ->> 'created_at' desc), '[]'::jsonb)
  from (
    select jsonb_build_object(
      'id', e.id,
      'box_id', e.box_id,
      'kind', e.kind,
      'amount_minor', e.amount_minor,
      'category', e.category,
      'reason', e.reason,
      'expense_id', e.expense_id,
      'occurred_on', e.occurred_on,
      'created_at', e.created_at,
      'balance_after', null
    ) as row
    from public.petty_cash_entries e
    where e.tenant_id = (p ->> 'tenant_id')::uuid
      and (nullif(btrim(coalesce(p ->> 'box_id', '')), '') is null or e.box_id = (p ->> 'box_id')::uuid)
    order by e.created_at desc
    limit greatest(1, least(coalesce((p ->> 'limit')::int, 100), 300))
  ) rows;
$$;

-- ---------- 2. fiscal invoice numbering ----------
create table if not exists public.fiscal_sequences (
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  fiscal_year integer not null,
  prefix text not null,
  next_serial integer not null default 1 check (next_serial >= 1),
  primary key (tenant_id, fiscal_year)
);

create table if not exists public.fiscal_invoices (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  branch_id uuid not null,
  order_id uuid not null,
  fiscal_year integer not null,
  serial integer not null check (serial >= 1),
  invoice_number text not null,
  issued_on date not null default current_date,
  issued_at timestamptz not null default now(),
  total_minor bigint not null check (total_minor >= 0),
  currency text not null default 'PKR',
  fbr_status text not null default 'not_sent' check (fbr_status in ('not_sent', 'pending', 'submitted', 'failed')),
  fbr_reference text,
  fbr_response jsonb,
  created_by uuid references public.profiles (id) on delete set null,
  unique (tenant_id, id),
  unique (tenant_id, order_id),
  unique (tenant_id, invoice_number),
  constraint fiscal_invoices_order_fk foreign key (tenant_id, order_id)
    references public.orders (tenant_id, id) on delete restrict
);

create index if not exists fiscal_invoices_year_idx
  on public.fiscal_invoices (tenant_id, fiscal_year, serial);

/** Pakistan ka fiscal year: July se June (setting se badla ja sakta hai). */
create or replace function public.fiscal_year_for(p_date date, p_start_month int default 7)
returns integer
language sql immutable as $$
  select case
    when extract(month from p_date) >= greatest(1, least(p_start_month, 12))
      then extract(year from p_date)::int
    else extract(year from p_date)::int - 1
  end;
$$;

create or replace function public.fiscal_config(p_tenant uuid)
returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'enabled', coalesce((select value from public.settings where tenant_id = p_tenant and scope = 'tenant' and key = 'fiscal_invoice_enabled'), 'false'::jsonb)::text = 'true',
    'prefix', coalesce((select value #>> '{}' from public.settings where tenant_id = p_tenant and scope = 'tenant' and key = 'fiscal_invoice_prefix'), 'INV'),
    'year_start_month', coalesce((select (value #>> '{}')::int from public.settings where tenant_id = p_tenant and scope = 'tenant' and key = 'fiscal_year_start_month'), 7),
    'seller_ntn', coalesce((select value #>> '{}' from public.settings where tenant_id = p_tenant and scope = 'tenant' and key = 'fiscal_seller_ntn'), ''),
    'seller_strn', coalesce((select value #>> '{}' from public.settings where tenant_id = p_tenant and scope = 'tenant' and key = 'fiscal_seller_strn'), '')
  );
$$;

/** Aik order par aik fiscal invoice — serial gapless sirf isi raste se badhta hai. */
create or replace function public.fiscal_issue_invoice(p jsonb)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_tenant uuid := (p ->> 'tenant_id')::uuid;
  v_order uuid := (p ->> 'order_id')::uuid;
  v_on date := coalesce(nullif(p ->> 'issued_on', '')::date, current_date);
  v_by uuid := nullif(btrim(coalesce(p ->> 'created_by', '')), '')::uuid;
  v_order_row public.orders;
  v_cfg jsonb;
  v_prefix text;
  v_year int;
  v_serial int;
  v_number text;
  v_existing public.fiscal_invoices;
  v_id uuid;
begin
  select * into v_existing from public.fiscal_invoices
  where tenant_id = v_tenant and order_id = v_order;

  if found then
    return jsonb_build_object(
      'invoice_id', v_existing.id,
      'invoice_number', v_existing.invoice_number,
      'status', v_existing.fbr_status,
      'idempotent', true
    );
  end if;

  select * into v_order_row from public.orders
  where id = v_order and tenant_id = v_tenant
  for update;

  if not found then
    raise exception 'order not found' using errcode = 'P0002';
  end if;

  if v_order_row.status = 'voided' then
    raise exception 'cannot issue an invoice for a voided order' using errcode = '22023';
  end if;

  v_cfg := public.fiscal_config(v_tenant);
  v_prefix := coalesce(nullif(v_cfg ->> 'prefix', ''), 'INV');
  v_year := public.fiscal_year_for(v_on, coalesce((v_cfg ->> 'year_start_month')::int, 7));

  insert into public.fiscal_sequences (tenant_id, fiscal_year, prefix, next_serial)
  values (v_tenant, v_year, v_prefix, 1)
  on conflict (tenant_id, fiscal_year) do nothing;

  select next_serial into v_serial
  from public.fiscal_sequences
  where tenant_id = v_tenant and fiscal_year = v_year
  for update;

  update public.fiscal_sequences
    set next_serial = v_serial + 1
    where tenant_id = v_tenant and fiscal_year = v_year;

  v_number := v_prefix || '-' || v_year::text || '-' || lpad(v_serial::text, 6, '0');

  insert into public.fiscal_invoices (
    tenant_id, branch_id, order_id, fiscal_year, serial, invoice_number,
    issued_on, total_minor, currency, created_by
  ) values (
    v_tenant, v_order_row.branch_id, v_order_row.id, v_year, v_serial, v_number,
    v_on, v_order_row.total_minor, v_order_row.currency, v_by
  )
  returning id into v_id;

  return jsonb_build_object(
    'invoice_id', v_id,
    'invoice_number', v_number,
    'serial', v_serial,
    'fiscal_year', v_year,
    'total_minor', v_order_row.total_minor,
    'idempotent', false
  );
end;
$$;

/** FBR adapter ka stub: jo payload jayega wo yahan banta hai (abhi sirf dikhane ke liye). */
create or replace function public.fiscal_fbr_payload(p_invoice uuid)
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_inv public.fiscal_invoices;
  v_cfg jsonb;
  v_order public.orders;
begin
  select * into v_inv from public.fiscal_invoices where id = p_invoice;
  if not found then
    raise exception 'invoice not found' using errcode = 'P0002';
  end if;

  v_cfg := public.fiscal_config(v_inv.tenant_id);
  select * into v_order from public.orders where id = v_inv.order_id;

  return jsonb_build_object(
    'invoiceNumber', v_inv.invoice_number,
    'POSID', v_inv.branch_id::text,
    'USIN', v_inv.id::text,
    'DateTime', to_char(v_inv.issued_at at time zone 'Asia/Karachi', 'YYYY-MM-DD HH24:MI:SS'),
    'SellerNTNCNIC', v_cfg ->> 'seller_ntn',
    'SellerSTRN', v_cfg ->> 'seller_strn',
    'BuyerNTNCNIC', '',
    'InvoiceType', 'Sale Invoice',
    'InvoiceRefNo', v_order.order_number::text,
    'TotalBill', round(v_inv.total_minor / 100.0, 2),
    'TotalQuantity', coalesce((
      select sum(i.quantity_milli) / 1000.0 from public.order_items i where i.order_id = v_inv.order_id
    ), 0),
    'Items', coalesce((
      select jsonb_agg(jsonb_build_object(
        'ItemCode', i.menu_item_id::text,
        'ItemName', i.name,
        'Quantity', i.quantity_milli / 1000.0,
        'PCTCode', '',
        'TaxRate', 0,
        'TotalSaleValue', round(i.total_minor / 100.0, 2)
      ))
      from public.order_items i where i.order_id = v_inv.order_id
    ), '[]'::jsonb)
  );
end;
$$;

create or replace function public.fiscal_mark_submitted(p jsonb)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_tenant uuid := (p ->> 'tenant_id')::uuid;
  v_invoice uuid := (p ->> 'invoice_id')::uuid;
  v_status text := coalesce(nullif(btrim(p ->> 'status'), ''), 'submitted');
  v_reference text := nullif(btrim(coalesce(p ->> 'reference', '')), '');
  v_response jsonb := p -> 'response';
begin
  if v_status not in ('pending', 'submitted', 'failed') then
    raise exception 'status must be pending, submitted or failed' using errcode = '22023';
  end if;

  update public.fiscal_invoices
    set fbr_status = v_status,
        fbr_reference = coalesce(v_reference, fbr_reference),
        fbr_response = coalesce(v_response, fbr_response)
    where id = v_invoice and tenant_id = v_tenant;

  if not found then
    raise exception 'invoice not found' using errcode = 'P0002';
  end if;

  return jsonb_build_object('invoice_id', v_invoice, 'fbr_status', v_status);
end;
$$;

create or replace function public.fiscal_invoice_list(p jsonb)
returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(row order by row ->> 'issued_at' desc), '[]'::jsonb)
  from (
    select jsonb_build_object(
      'id', f.id,
      'invoice_number', f.invoice_number,
      'fiscal_year', f.fiscal_year,
      'serial', f.serial,
      'issued_on', f.issued_on,
      'issued_at', f.issued_at,
      'total_minor', f.total_minor,
      'currency', f.currency,
      'order_id', f.order_id,
      'order_number', o.order_number,
      'table_label', o.table_label,
      'fbr_status', f.fbr_status,
      'fbr_reference', f.fbr_reference
    ) as row
    from public.fiscal_invoices f
    join public.orders o on o.id = f.order_id and o.tenant_id = f.tenant_id
    where f.tenant_id = (p ->> 'tenant_id')::uuid
      and (nullif(btrim(coalesce(p ->> 'branch_id', '')), '') is null or f.branch_id = (p ->> 'branch_id')::uuid)
    order by f.issued_at desc
    limit greatest(1, least(coalesce((p ->> 'limit')::int, 100), 300))
  ) rows;
$$;

-- ---------- 3. RLS + no delete ----------
alter table public.petty_cash_boxes enable row level security;
alter table public.petty_cash_entries enable row level security;
alter table public.fiscal_invoices enable row level security;

drop policy if exists petty_cash_boxes_all on public.petty_cash_boxes;
create policy petty_cash_boxes_all on public.petty_cash_boxes for all
  using (tenant_id = public.auth_tenant_id())
  with check (tenant_id = public.auth_tenant_id());

drop policy if exists petty_cash_entries_all on public.petty_cash_entries;
create policy petty_cash_entries_all on public.petty_cash_entries for all
  using (tenant_id = public.auth_tenant_id())
  with check (tenant_id = public.auth_tenant_id());

drop policy if exists fiscal_invoices_all on public.fiscal_invoices;
create policy fiscal_invoices_all on public.fiscal_invoices for all
  using (tenant_id = public.auth_tenant_id())
  with check (tenant_id = public.auth_tenant_id());

drop rule if exists petty_cash_entries_no_delete on public.petty_cash_entries;
create rule petty_cash_entries_no_delete as on delete to public.petty_cash_entries do instead nothing;

drop rule if exists fiscal_invoices_no_delete on public.fiscal_invoices;
create rule fiscal_invoices_no_delete as on delete to public.fiscal_invoices do instead nothing;

-- ---------- 4. grants ----------
revoke all on function public.petty_cash_box_save(jsonb) from public;
revoke all on function public.petty_cash_spend(jsonb) from public;
revoke all on function public.petty_cash_topup(jsonb) from public;
revoke all on function public.petty_cash_list(jsonb) from public;
revoke all on function public.fiscal_issue_invoice(jsonb) from public;
revoke all on function public.fiscal_mark_submitted(jsonb) from public;
revoke all on function public.fiscal_invoice_list(jsonb) from public;
revoke all on function public.fiscal_fbr_payload(uuid) from public;

grant execute on function public.petty_cash_box_save(jsonb) to service_role;
grant execute on function public.petty_cash_spend(jsonb) to service_role;
grant execute on function public.petty_cash_topup(jsonb) to service_role;
grant execute on function public.petty_cash_list(jsonb) to service_role;
grant execute on function public.petty_cash_balance(uuid) to authenticated, service_role;
grant execute on function public.fiscal_issue_invoice(jsonb) to service_role;
grant execute on function public.fiscal_mark_submitted(jsonb) to service_role;
grant execute on function public.fiscal_invoice_list(jsonb) to service_role;
grant execute on function public.fiscal_fbr_payload(uuid) to service_role;
grant execute on function public.fiscal_config(uuid) to authenticated, service_role;
grant execute on function public.fiscal_year_for(date, int) to authenticated, service_role;
