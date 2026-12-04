-- 0014_expenses.sql
-- Phase 11: kharcha (expenses) + profit & loss + tax summary.
--
-- Expenses append-only hain: entry ko delete nahi karte, "void" karte hain
-- (wajah ke saath) — taake hisaab ka record bacha rahe.
-- Sales/food cost ka source pehle se mojood data hai:
--   sales      -> public.orders (status <> 'voided')
--   refunds    -> public.refunds (status = 'completed')
--   food cost  -> public.stock_movements (consumption / reversal / wastage)
--   expenses   -> public.expenses (status = 'posted')

-- ---------- expenses ----------
create table if not exists public.expenses (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  branch_id uuid not null,
  category text not null check (category in (
    'rent', 'utilities', 'salaries', 'gas', 'packaging',
    'maintenance', 'marketing', 'transport', 'supplies', 'other'
  )),
  amount_minor bigint not null check (amount_minor > 0),
  spent_on date not null default current_date,
  paid_via text not null default 'cash' check (paid_via in ('cash', 'bank', 'wallet', 'other')),
  vendor text check (vendor is null or length(btrim(vendor)) between 1 and 120),
  note text check (note is null or length(btrim(note)) between 1 and 300),
  receipt_path text,
  status text not null default 'posted' check (status in ('posted', 'voided')),
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  voided_at timestamptz,
  voided_by uuid references public.profiles (id) on delete set null,
  void_reason text,
  unique (tenant_id, id),
  constraint expenses_branch_fk foreign key (tenant_id, branch_id)
    references public.branches (tenant_id, id) on delete restrict,
  constraint expenses_void_consistent check ((status = 'voided') = (voided_at is not null))
);

create index if not exists expenses_branch_date_idx
  on public.expenses (tenant_id, branch_id, spent_on desc);
create index if not exists expenses_tenant_date_idx
  on public.expenses (tenant_id, spent_on desc);
create index if not exists expenses_posted_idx
  on public.expenses (tenant_id, branch_id, spent_on desc) where status = 'posted';

alter table public.expenses enable row level security;

drop policy if exists expenses_select on public.expenses;
create policy expenses_select on public.expenses for select
  using (tenant_id = public.auth_tenant_id());

drop policy if exists expenses_insert on public.expenses;
create policy expenses_insert on public.expenses for insert
  with check (
    tenant_id = public.auth_tenant_id()
    and public.auth_role() in ('owner', 'manager')
  );

drop policy if exists expenses_update on public.expenses;
create policy expenses_update on public.expenses for update
  using (tenant_id = public.auth_tenant_id() and public.auth_role() in ('owner', 'manager'))
  with check (tenant_id = public.auth_tenant_id() and public.auth_role() in ('owner', 'manager'));

-- Koi delete policy nahi — entry delete nahi hoti, void hoti hai.

-- ---------- expense create ----------
create or replace function public.expense_create(p_payload jsonb)
returns table (out_expense_id uuid, out_amount_minor bigint, out_spent_on date, out_status text)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_branch uuid := nullif(p_payload ->> 'branch_id', '')::uuid;
  v_tenant uuid;
  v_category text := lower(coalesce(nullif(p_payload ->> 'category', ''), ''));
  v_amount bigint := coalesce(nullif(p_payload ->> 'amount_minor', '')::bigint, 0);
  v_spent_on date := coalesce(nullif(p_payload ->> 'spent_on', '')::date, current_date);
  v_paid_via text := lower(coalesce(nullif(p_payload ->> 'paid_via', ''), 'cash'));
  v_vendor text := nullif(btrim(coalesce(p_payload ->> 'vendor', '')), '');
  v_note text := nullif(btrim(coalesce(p_payload ->> 'note', '')), '');
  v_receipt text := nullif(p_payload ->> 'receipt_path', '');
  v_actor uuid := nullif(p_payload ->> 'actor_profile_id', '')::uuid;
  v_id uuid;
begin
  if v_branch is null then
    raise exception 'branch is required' using errcode = '22023';
  end if;

  select b.tenant_id into v_tenant from public.branches b where b.id = v_branch;
  if v_tenant is null then
    raise exception 'branch not found' using errcode = 'P0002';
  end if;

  if v_category not in (
    'rent', 'utilities', 'salaries', 'gas', 'packaging',
    'maintenance', 'marketing', 'transport', 'supplies', 'other'
  ) then
    raise exception 'unknown expense category: %', coalesce(v_category, '(khali)') using errcode = '22023';
  end if;

  if v_amount is null or v_amount <= 0 then
    raise exception 'amount must be greater than zero' using errcode = '22023';
  end if;

  -- 10 crore rupay se zyada ek entry par — ghalti pakadne ke liye guard
  if v_amount > 100000000000 then
    raise exception 'amount bohot zyada hai (10 crore se zyada)' using errcode = '22023';
  end if;

  if v_paid_via not in ('cash', 'bank', 'wallet', 'other') then
    raise exception 'unknown paid_via: %', v_paid_via using errcode = '22023';
  end if;

  if v_spent_on > current_date + 1 then
    raise exception 'future date allowed nahi (kal tak theek hai)' using errcode = '22023';
  end if;

  insert into public.expenses (
    tenant_id, branch_id, category, amount_minor, spent_on, paid_via,
    vendor, note, receipt_path, created_by
  ) values (
    v_tenant, v_branch, v_category, v_amount, v_spent_on, v_paid_via,
    v_vendor, v_note, v_receipt, v_actor
  ) returning id into v_id;

  return query select v_id, v_amount, v_spent_on, 'posted'::text;
end;
$$;

-- ---------- expense void (delete nahi, undo) ----------
create or replace function public.expense_void(p_expense uuid, p_reason text, p_actor uuid default null)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.expenses;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
begin
  select * into v_row from public.expenses where id = p_expense;
  if not found then
    raise exception 'expense not found' using errcode = 'P0002';
  end if;

  if v_row.status = 'voided' then
    return 'already_voided';
  end if;

  if v_reason is null or length(v_reason) < 3 then
    raise exception 'wajah likhna zaroori hai (kam az kam 3 harf)' using errcode = '22023';
  end if;

  update public.expenses
  set status = 'voided',
      voided_at = now(),
      voided_by = p_actor,
      void_reason = left(v_reason, 300)
  where id = p_expense;

  return 'voided';
end;
$$;

-- ---------- category-wise summary ----------
create or replace function public.expense_summary(p_branch uuid, p_from date, p_to date)
returns table (out_category text, out_count integer, out_amount_minor bigint)
language sql
stable
security definer
set search_path = public
as $$
  select e.category,
         count(*)::integer,
         coalesce(sum(e.amount_minor), 0)::bigint
  from public.expenses e
  where e.branch_id = p_branch
    and e.status = 'posted'
    and e.spent_on between p_from and p_to
  group by e.category
  order by 3 desc, 1;
$$;

-- ---------- tax summary (rate-wise) ----------
create or replace function public.tax_summary(p_branch uuid, p_from date, p_to date)
returns table (out_rate_bps integer, out_taxable_minor bigint, out_tax_minor bigint)
language sql
stable
security definer
set search_path = public
as $$
  select i.tax_rate_bps,
         coalesce(sum(i.gross_minor - i.discount_minor), 0)::bigint,
         coalesce(sum(i.tax_minor), 0)::bigint
  from public.order_items i
  join public.orders o
    on o.tenant_id = i.tenant_id and o.id = i.order_id
  where o.branch_id = p_branch
    and o.status <> 'voided'
    and o.business_date between p_from and p_to
    and i.tax_rate_bps is not null
  group by i.tax_rate_bps
  order by i.tax_rate_bps desc;
$$;

-- ---------- profit & loss ----------
create or replace function public.profit_and_loss(p_branch uuid, p_from date, p_to date)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  with branch_row as (
    select b.id, b.tenant_id from public.branches b where b.id = p_branch
  ),
  scope as (
    select o.*
    from public.orders o
    join branch_row b on b.tenant_id = o.tenant_id
    where o.branch_id = p_branch and o.business_date between p_from and p_to
  ),
  live as (
    select * from scope where status <> 'voided'
  ),
  sales as (
    select
      count(*)::integer as orders_count,
      coalesce(sum(subtotal_minor), 0)::bigint as gross_sales_minor,
      coalesce(sum(discount_minor), 0)::bigint as discount_minor,
      coalesce(sum(tax_minor), 0)::bigint as tax_minor,
      coalesce(sum(total_minor), 0)::bigint as sales_minor
    from live
  ),
  refund_totals as (
    select
      coalesce(sum(r.amount_minor), 0)::bigint as refunds_minor,
      count(*)::integer as refunds_count
    from public.refunds r
    join scope s on s.id = r.order_id
    where r.status = 'completed'
  ),
  stock_cost as (
    select
      coalesce(-sum(sm.value_minor) filter (where sm.kind in ('consumption', 'reversal')), 0)::bigint as food_cost_minor,
      coalesce(-sum(sm.value_minor) filter (where sm.kind = 'wastage'), 0)::bigint as wastage_minor
    from public.stock_movements sm
    join branch_row b on b.tenant_id = sm.tenant_id
    where sm.branch_id = p_branch
      and sm.created_at::date between p_from and p_to
      and sm.kind in ('consumption', 'reversal', 'wastage')
  ),
  spend as (
    select
      coalesce(sum(e.amount_minor), 0)::bigint as expenses_minor,
      count(*)::integer as expenses_count
    from public.expenses e
    where e.branch_id = p_branch
      and e.status = 'posted'
      and e.spent_on between p_from and p_to
  ),
  by_category as (
    select coalesce(
      jsonb_agg(
        jsonb_build_object('category', s.out_category, 'count', s.out_count, 'amount_minor', s.out_amount_minor)
        order by s.out_amount_minor desc
      ),
      '[]'::jsonb
    ) as rows
    from public.expense_summary(p_branch, p_from, p_to) s
  ),
  by_rate as (
    select coalesce(
      jsonb_agg(
        jsonb_build_object('rate_bps', t.out_rate_bps, 'taxable_minor', t.out_taxable_minor, 'tax_minor', t.out_tax_minor)
        order by t.out_rate_bps desc
      ),
      '[]'::jsonb
    ) as rows
    from public.tax_summary(p_branch, p_from, p_to) t
  ),
  daily as (
    select coalesce(
      jsonb_agg(
        jsonb_build_object(
          'date', d.business_date,
          'orders', d.orders,
          'sales_minor', d.sales_minor,
          'refunds_minor', coalesce(dr.refund_minor, 0),
          'expenses_minor', coalesce(de.expense_minor, 0)
        )
        order by d.business_date
      ),
      '[]'::jsonb
    ) as rows
    from (
      select business_date, count(*)::integer as orders, coalesce(sum(total_minor), 0)::bigint as sales_minor
      from live
      group by business_date
    ) d
    left join (
      select o.business_date, coalesce(sum(r.amount_minor), 0)::bigint as refund_minor
      from public.refunds r
      join scope o on o.id = r.order_id
      where r.status = 'completed'
      group by o.business_date
    ) dr on dr.business_date = d.business_date
    left join (
      select e.spent_on as business_date, coalesce(sum(e.amount_minor), 0)::bigint as expense_minor
      from public.expenses e
      where e.branch_id = p_branch and e.status = 'posted' and e.spent_on between p_from and p_to
      group by e.spent_on
    ) de on de.business_date = d.business_date
  ),
  totals as (
    select
      s.gross_sales_minor,
      s.discount_minor,
      s.tax_minor,
      s.sales_minor,
      s.orders_count,
      r.refunds_minor,
      r.refunds_count,
      c.food_cost_minor,
      c.wastage_minor,
      e.expenses_minor,
      e.expenses_count,
      (s.sales_minor - r.refunds_minor)::bigint as net_sales_minor,
      (s.sales_minor - r.refunds_minor - s.tax_minor)::bigint as revenue_minor
    from sales s, refund_totals r, stock_cost c, spend e
  )
  select jsonb_build_object(
    'branch_id', p_branch,
    'from', p_from,
    'to', p_to,
    'orders_count', t.orders_count,
    'gross_sales_minor', t.gross_sales_minor,
    'discount_minor', t.discount_minor,
    'tax_minor', t.tax_minor,
    'sales_minor', t.sales_minor,
    'refunds_minor', t.refunds_minor,
    'refunds_count', t.refunds_count,
    'net_sales_minor', t.net_sales_minor,
    'revenue_minor', t.revenue_minor,
    'food_cost_minor', t.food_cost_minor,
    'wastage_minor', t.wastage_minor,
    'expenses_minor', t.expenses_minor,
    'expenses_count', t.expenses_count,
    'gross_profit_minor', (t.revenue_minor - t.food_cost_minor)::bigint,
    'net_profit_minor', (t.revenue_minor - t.food_cost_minor - t.expenses_minor)::bigint,
    'food_cost_bps', case when t.revenue_minor > 0
      then round(t.food_cost_minor::numeric * 10000 / t.revenue_minor)::integer else 0 end,
    'net_margin_bps', case when t.revenue_minor > 0
      then round((t.revenue_minor - t.food_cost_minor - t.expenses_minor)::numeric * 10000 / t.revenue_minor)::integer else 0 end,
    'expenses_by_category', (select rows from by_category),
    'tax_rates', (select rows from by_rate),
    'daily', (select rows from daily)
  )
  from totals t;
$$;

-- ---------- full export mein expenses bhi shamil ----------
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
    'loyalty_ledger', coalesce((select jsonb_agg(to_jsonb(l) - 'tenant_id') from public.loyalty_ledger l where l.tenant_id = p_tenant), '[]'::jsonb),
    'expenses', coalesce((select jsonb_agg(to_jsonb(e) - 'tenant_id') from public.expenses e where e.tenant_id = p_tenant), '[]'::jsonb)
  );
$$;

-- ---------- permissions ----------
revoke all on function public.expense_create(jsonb) from public;
revoke all on function public.expense_void(uuid, text, uuid) from public;
revoke all on function public.expense_summary(uuid, date, date) from public;
revoke all on function public.tax_summary(uuid, date, date) from public;
revoke all on function public.profit_and_loss(uuid, date, date) from public;
revoke all on function public.export_tenant_data(uuid) from public;

grant execute on function public.expense_create(jsonb) to service_role;
grant execute on function public.expense_void(uuid, text, uuid) to service_role;
grant execute on function public.expense_summary(uuid, date, date) to service_role;
grant execute on function public.tax_summary(uuid, date, date) to service_role;
grant execute on function public.profit_and_loss(uuid, date, date) to service_role;
grant execute on function public.export_tenant_data(uuid) to service_role;

-- ---------- demo data (sirf demo tenant ke liye) ----------
insert into public.expenses (tenant_id, branch_id, category, amount_minor, spent_on, paid_via, vendor, note)
select
  '11111111-1111-1111-1111-111111111111',
  'a1111111-1111-1111-1111-111111111111',
  seed.category,
  seed.amount_minor,
  current_date - seed.days_ago,
  seed.paid_via,
  seed.vendor,
  'demo seed'
from (values
  ('utilities', 1850000::bigint, 1, 'bank', 'K-Electric'),
  ('gas', 950000::bigint, 2, 'cash', 'Sui Southern'),
  ('packaging', 420000::bigint, 3, 'cash', 'Packages Ltd')
) as seed(category, amount_minor, days_ago, paid_via, vendor)
where not exists (
  select 1 from public.expenses e
  where e.tenant_id = '11111111-1111-1111-1111-111111111111'
    and e.note = 'demo seed'
    and e.category = seed.category
)
on conflict do nothing;
