-- 0058_reports_depth.sql
-- Phase 55 — reports depth.
--
-- Sabit karta hai:
--   1. 11 report kinds ek hi dispatcher se (report_rows), har row jsonb.
--      Koi hisaab dobara nahi banaya jata — sab base tables se aata hai.
--   2. report_reconcile: raw tables ke sums, taake test "totals = raw data"
--      ko paisa-paisa (minor unit) compare kar sake.
--   3. X report (din ke beech) aur Z report (din band hone ke baad) ek hi function se.
--   4. Tip pool rows: kis staff ne kitni tip li.
--   5. ledger_pl: journal se revenue / cogs / expense / net — P&L ledger par.
--   6. ledger_day_locked + post_correction: band din ki talaafi nayi entry se,
--      purani entry chhedi nahi jati (append-only).
--
-- Sab functions security definer hain aur tenant param leti hain; execute sirf
-- service_role ko (UI server se call karta hai).

-- ---------- 1. report_rows ----------
create or replace function public.report_rows(
  p_tenant uuid,
  p_branch uuid,
  p_from date,
  p_to date,
  p_kind text
) returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v jsonb;
begin
  if p_tenant is null then
    raise exception 'tenant chahiye' using errcode = '22023';
  end if;
  if p_from is null or p_to is null or p_from > p_to then
    raise exception 'date range ghalat hai' using errcode = '22023';
  end if;

  -- sales_daily: roz ka hisaab (training aur voided orders shamil nahi)
  if p_kind = 'sales_daily' then
    select coalesce(jsonb_agg(r order by r ->> 'business_date'), '[]'::jsonb) into v
    from (
      select jsonb_build_object(
        'business_date', o.business_date,
        'orders', count(*),
        'gross_minor', coalesce(sum(o.subtotal_minor), 0),
        'discount_minor', coalesce(sum(o.discount_minor), 0),
        'service_charge_minor', coalesce(sum(o.service_charge_minor), 0),
        'tax_minor', coalesce(sum(o.tax_minor), 0),
        'tip_minor', coalesce(sum(o.tip_minor), 0),
        'rounding_minor', coalesce(sum(o.rounding_minor), 0),
        'net_minor', coalesce(sum(o.total_minor), 0)
      ) as r
      from public.orders o
      where o.tenant_id = p_tenant
        and (p_branch is null or o.branch_id = p_branch)
        and o.business_date between p_from and p_to
        and o.is_training = false
        and o.status <> 'voided'
      group by o.business_date
    ) t;

  -- sales_summary: poore range ka ek row + refunds + average ticket
  elsif p_kind = 'sales_summary' then
    select jsonb_build_array(jsonb_build_object(
      'business_date', p_from::text || ' → ' || p_to::text,
      'orders', coalesce(s.orders, 0),
      'gross_minor', coalesce(s.gross_minor, 0),
      'discount_minor', coalesce(s.discount_minor, 0),
      'service_charge_minor', coalesce(s.service_charge_minor, 0),
      'tax_minor', coalesce(s.tax_minor, 0),
      'tip_minor', coalesce(s.tip_minor, 0),
      'rounding_minor', coalesce(s.rounding_minor, 0),
      'net_minor', coalesce(s.net_minor, 0),
      'refund_minor', coalesce(rf.amount_minor, 0),
      'avg_ticket_minor', case when coalesce(s.orders, 0) > 0
        then (coalesce(s.net_minor, 0)::bigint / s.orders) else 0 end
    )) into v
    from (
      select count(*)::bigint as orders,
             sum(o.subtotal_minor) as gross_minor,
             sum(o.discount_minor) as discount_minor,
             sum(o.service_charge_minor) as service_charge_minor,
             sum(o.tax_minor) as tax_minor,
             sum(o.tip_minor) as tip_minor,
             sum(o.rounding_minor) as rounding_minor,
             sum(o.total_minor) as net_minor
      from public.orders o
      where o.tenant_id = p_tenant
        and (p_branch is null or o.branch_id = p_branch)
        and o.business_date between p_from and p_to
        and o.is_training = false
        and o.status <> 'voided'
    ) s
    left join (
      select sum(r2.amount_minor)::bigint as amount_minor
      from public.refunds r2
      where r2.tenant_id = p_tenant
        and (p_branch is null or r2.branch_id = p_branch)
        and r2.status = 'completed'
        and r2.created_at::date between p_from and p_to
    ) rf on true;

  -- payments: method wise (captured only)
  elsif p_kind = 'payments' then
    select coalesce(jsonb_agg(r order by r ->> 'method_code'), '[]'::jsonb) into v
    from (
      select jsonb_build_object(
        'method_code', p.method_code,
        'count', count(*),
        'amount_minor', coalesce(sum(p.amount_minor), 0)
      ) as r
      from public.order_payments p
      join public.orders o on o.tenant_id = p.tenant_id and o.id = p.order_id
      where p.tenant_id = p_tenant
        and (p_branch is null or o.branch_id = p_branch)
        and o.business_date between p_from and p_to
        and o.is_training = false
        and p.status = 'captured'
      group by p.method_code
    ) t;

  -- items: kya kitna bika
  elsif p_kind = 'items' then
    select coalesce(jsonb_agg(r order by (r ->> 'gross_minor')::bigint desc, r ->> 'name'), '[]'::jsonb) into v
    from (
      select jsonb_build_object(
        'name', i.name,
        'quantity_milli', coalesce(sum(i.quantity_milli), 0),
        'gross_minor', coalesce(sum(i.gross_minor), 0),
        'discount_minor', coalesce(sum(i.discount_minor), 0),
        'net_minor', coalesce(sum(i.total_minor), 0)
      ) as r
      from public.order_items i
      join public.orders o on o.tenant_id = i.tenant_id and o.id = i.order_id
      where i.tenant_id = p_tenant
        and (p_branch is null or o.branch_id = p_branch)
        and o.business_date between p_from and p_to
        and o.is_training = false
        and o.status <> 'voided'
      group by i.name
    ) t;

  -- hourly: kis ghante kitna kaam
  elsif p_kind = 'hourly' then
    select coalesce(jsonb_agg(r order by (r ->> 'hour')::int), '[]'::jsonb) into v
    from (
      select jsonb_build_object(
        'hour', extract(hour from o.created_at)::int,
        'orders', count(*),
        'net_minor', coalesce(sum(o.total_minor), 0)
      ) as r
      from public.orders o
      where o.tenant_id = p_tenant
        and (p_branch is null or o.branch_id = p_branch)
        and o.business_date between p_from and p_to
        and o.is_training = false
        and o.status <> 'voided'
      group by extract(hour from o.created_at)
    ) t;

  -- discounts: kis order par kitni chhoot
  elsif p_kind = 'discounts' then
    select coalesce(jsonb_agg(r order by (r ->> 'business_date'), (r ->> 'order_number')::int), '[]'::jsonb) into v
    from (
      select jsonb_build_object(
        'business_date', o.business_date,
        'order_number', o.order_number,
        'order_type', o.order_type,
        'discount_minor', o.discount_minor,
        'total_minor', o.total_minor
      ) as r
      from public.orders o
      where o.tenant_id = p_tenant
        and (p_branch is null or o.branch_id = p_branch)
        and o.business_date between p_from and p_to
        and o.is_training = false
        and o.status <> 'voided'
        and o.discount_minor > 0
      group by o.business_date, o.order_number, o.order_type, o.discount_minor, o.total_minor
    ) t;

  -- voids: kaun sa order rad hua aur kyun
  elsif p_kind = 'voids' then
    select coalesce(jsonb_agg(r order by (r ->> 'business_date') desc, (r ->> 'order_number')::int desc), '[]'::jsonb) into v
    from (
      select jsonb_build_object(
        'business_date', o.business_date,
        'order_number', o.order_number,
        'order_type', o.order_type,
        'total_minor', o.total_minor,
        'reason', coalesce((
          select e.reason from public.order_status_events e
          where e.tenant_id = o.tenant_id and e.order_id = o.id and e.to_status = 'voided'
          order by e.created_at desc limit 1
        ), '')
      ) as r
      from public.orders o
      where o.tenant_id = p_tenant
        and (p_branch is null or o.branch_id = p_branch)
        and o.business_date between p_from and p_to
        and o.is_training = false
        and o.status = 'voided'
      group by o.id, o.business_date, o.order_number, o.order_type, o.total_minor, o.tenant_id
    ) t;

  -- tax: rate wise (GST return ke liye)
  elsif p_kind = 'tax' then
    select coalesce(jsonb_agg(r order by r ->> 'tax_name'), '[]'::jsonb) into v
    from (
      select jsonb_build_object(
        'tax_name', coalesce(i.tax_name, '—'),
        'tax_rate_bps', coalesce(i.tax_rate_bps, 0),
        'taxable_minor', coalesce(sum(i.gross_minor - i.discount_minor), 0),
        'tax_minor', coalesce(sum(i.tax_minor), 0)
      ) as r
      from public.order_items i
      join public.orders o on o.tenant_id = i.tenant_id and o.id = i.order_id
      where i.tenant_id = p_tenant
        and (p_branch is null or o.branch_id = p_branch)
        and o.business_date between p_from and p_to
        and o.is_training = false
        and o.status <> 'voided'
      group by i.tax_name, i.tax_rate_bps
    ) t;

  -- expenses: category wise
  elsif p_kind = 'expenses' then
    select coalesce(jsonb_agg(r order by (r ->> 'amount_minor')::bigint desc), '[]'::jsonb) into v
    from (
      select jsonb_build_object(
        'category', e.category,
        'count', count(*),
        'amount_minor', coalesce(sum(e.amount_minor), 0)
      ) as r
      from public.expenses e
      where e.tenant_id = p_tenant
        and (p_branch is null or e.branch_id = p_branch)
        and e.spent_on between p_from and p_to
        and e.status = 'posted'
      group by e.category
    ) t;

  -- pnl: ledger se (journal hi sach hai)
  elsif p_kind = 'pnl' then
    v := public.ledger_pl(p_tenant, p_branch, p_from, p_to);
    select coalesce(jsonb_agg(r), '[]'::jsonb) into v
    from (
      select jsonb_build_object('line', l.line, 'amount_minor', l.amount_minor) as r
      from jsonb_to_recordset(v -> 'lines') as l (line text, amount_minor bigint)
    ) t;

  -- tips: staff wise tip
  elsif p_kind = 'tips' then
    select coalesce(jsonb_agg(r order by (r ->> 'tip_minor')::bigint desc), '[]'::jsonb) into v
    from (
      select jsonb_build_object(
        'staff_id', coalesce(o.created_by::text, ''),
        'staff_name', coalesce(pr.full_name, '—'),
        'role', coalesce(pr.role, '—'),
        'orders', count(*),
        'tip_minor', coalesce(sum(o.tip_minor), 0)
      ) as r
      from public.orders o
      left join public.profiles pr on pr.id = o.created_by
      where o.tenant_id = p_tenant
        and (p_branch is null or o.branch_id = p_branch)
        and o.business_date between p_from and p_to
        and o.is_training = false
        and o.status <> 'voided'
      group by o.created_by, pr.full_name, pr.role
      having coalesce(sum(o.tip_minor), 0) > 0
    ) t;

  else
    raise exception 'anjaan report kind: %', p_kind using errcode = '22023';
  end if;

  return coalesce(v, '[]'::jsonb);
end;
$$;

-- ---------- 2. report_reconcile: raw tables ke sums ----------
create or replace function public.report_reconcile(
  p_tenant uuid,
  p_branch uuid,
  p_from date,
  p_to date
) returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  with ord as (
    select o.* from public.orders o
    where o.tenant_id = p_tenant
      and (p_branch is null or o.branch_id = p_branch)
      and o.business_date between p_from and p_to
      and o.is_training = false
      and o.status <> 'voided'
  )
  select jsonb_build_object(
    'orders_count', (select count(*) from ord),
    'orders_net_minor', (select coalesce(sum(total_minor), 0) from ord),
    'orders_gross_minor', (select coalesce(sum(subtotal_minor), 0) from ord),
    'orders_discount_minor', (select coalesce(sum(discount_minor), 0) from ord),
    'orders_tax_minor', (select coalesce(sum(tax_minor), 0) from ord),
    'orders_tip_minor', (select coalesce(sum(tip_minor), 0) from ord),
    'orders_service_minor', (select coalesce(sum(service_charge_minor), 0) from ord),
    'orders_rounding_minor', (select coalesce(sum(rounding_minor), 0) from ord),
    'items_gross_minor', (
      select coalesce(sum(i.gross_minor), 0) from public.order_items i
      join ord o on o.tenant_id = i.tenant_id and o.id = i.order_id
    ),
    'items_tax_minor', (
      select coalesce(sum(i.tax_minor), 0) from public.order_items i
      join ord o on o.tenant_id = i.tenant_id and o.id = i.order_id
    ),
    'payments_minor', (
      select coalesce(sum(p.amount_minor), 0) from public.order_payments p
      join ord o on o.tenant_id = p.tenant_id and o.id = p.order_id
      where p.status = 'captured'
    ),
    'refunds_minor', (
      select coalesce(sum(r.amount_minor), 0) from public.refunds r
      where r.tenant_id = p_tenant
        and (p_branch is null or r.branch_id = p_branch)
        and r.status = 'completed'
        and r.created_at::date between p_from and p_to
    ),
    'expenses_minor', (
      select coalesce(sum(e.amount_minor), 0) from public.expenses e
      where e.tenant_id = p_tenant
        and (p_branch is null or e.branch_id = p_branch)
        and e.spent_on between p_from and p_to
        and e.status = 'posted'
    ),
    'voids_count', (
      select count(*) from public.orders o
      where o.tenant_id = p_tenant
        and (p_branch is null or o.branch_id = p_branch)
        and o.business_date between p_from and p_to
        and o.is_training = false
        and o.status = 'voided'
    )
  );
$$;

-- ---------- 3. X / Z report ----------
create or replace function public.report_xz(
  p_tenant uuid,
  p_branch uuid,
  p_date date,
  p_kind text
) returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_kind text := lower(coalesce(p_kind, 'x'));
  v_summary jsonb;
  v_payments jsonb;
  v_cash_minor bigint;
  v_refund_cash_minor bigint;
  v_voids integer;
  v_closing public.day_closes;
  v_drawer bigint;
begin
  if v_kind not in ('x', 'z') then
    raise exception 'kind sirf x ya z ho sakta hai' using errcode = '22023';
  end if;
  if p_branch is null then
    raise exception 'X/Z report ek branch ka hota hai' using errcode = '22023';
  end if;

  v_summary := public.report_rows(p_tenant, p_branch, p_date, p_date, 'sales_summary') -> 0;
  v_payments := public.report_rows(p_tenant, p_branch, p_date, p_date, 'payments');

  select coalesce(sum(p.amount_minor), 0) into v_cash_minor
  from public.order_payments p
  join public.orders o on o.tenant_id = p.tenant_id and o.id = p.order_id
  where p.tenant_id = p_tenant
    and o.branch_id = p_branch
    and o.business_date = p_date
    and o.is_training = false
    and p.status = 'captured'
    and p.method_code = 'cash';

  select coalesce(sum(r.amount_minor), 0) into v_refund_cash_minor
  from public.refunds r
  where r.tenant_id = p_tenant
    and r.branch_id = p_branch
    and r.status = 'completed'
    and r.created_at::date = p_date
    and r.method_code = 'cash';

  select count(*) into v_voids
  from public.orders o
  where o.tenant_id = p_tenant
    and o.branch_id = p_branch
    and o.business_date = p_date
    and o.is_training = false
    and o.status = 'voided';

  select coalesce(sum(s.opening_float_minor), 0) into v_drawer
  from public.cash_shifts s
  where s.tenant_id = p_tenant
    and s.branch_id = p_branch
    and s.opened_at::date = p_date;

  v_drawer := coalesce(v_drawer, 0) + v_cash_minor - v_refund_cash_minor;

  select * into v_closing from public.day_closes d
  where d.tenant_id = p_tenant and d.branch_id = p_branch and d.business_date = p_date;

  return jsonb_build_object(
    'kind', v_kind,
    'business_date', p_date,
    'branch_id', p_branch,
    'summary', coalesce(v_summary, '{}'::jsonb),
    'payments', coalesce(v_payments, '[]'::jsonb),
    'cash_sales_minor', v_cash_minor,
    'cash_refunds_minor', v_refund_cash_minor,
    'drawer_expected_minor', v_drawer,
    'voids_count', v_voids,
    'closed', v_closing.id is not null,
    'closed_at', v_closing.closed_at,
    'cash_counted_minor', coalesce(v_closing.cash_counted_minor, 0),
    'variance_minor', case
      when v_closing.id is null then 0
      else coalesce(v_closing.cash_counted_minor, 0) - coalesce(v_closing.cash_expected_minor, v_drawer)
    end
  );
end;
$$;

-- ---------- 4. tip pool rows ----------
create or replace function public.tip_pool_rows(
  p_tenant uuid,
  p_branch uuid,
  p_from date,
  p_to date
) returns table (
  staff_id uuid,
  staff_name text,
  staff_role text,
  orders bigint,
  tip_minor bigint
)
language sql
stable
security definer
set search_path = public
as $$
  select o.created_by, coalesce(pr.full_name, '—')::text, coalesce(pr.role, '—')::text,
         count(*)::bigint, coalesce(sum(o.tip_minor), 0)::bigint
  from public.orders o
  left join public.profiles pr on pr.id = o.created_by
  where o.tenant_id = p_tenant
    and (p_branch is null or o.branch_id = p_branch)
    and o.business_date between p_from and p_to
    and o.is_training = false
    and o.status <> 'voided'
  group by o.created_by, pr.full_name, pr.role
  having coalesce(sum(o.tip_minor), 0) > 0
  order by 5 desc;
$$;

-- ---------- 5. ledger_pl: P&L journal se ----------
create or replace function public.ledger_pl(
  p_tenant uuid,
  p_branch uuid,
  p_from date,
  p_to date
) returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  with lines as (
    select a.code, l.debit_minor, l.credit_minor
    from public.journal_lines l
    join public.journal_entries e on e.tenant_id = l.tenant_id and e.id = l.entry_id
    join public.ledger_accounts a on a.tenant_id = l.tenant_id and a.id = l.account_id
    where e.tenant_id = p_tenant
      and (p_branch is null or e.branch_id = p_branch)
      and e.entry_date between p_from and p_to
  ),
  agg as (
    select
      coalesce(sum(case when code like '4%' then credit_minor - debit_minor end), 0)::bigint as revenue_minor,
      coalesce(sum(case when code = '4900' then debit_minor - credit_minor end), 0)::bigint as discounts_minor,
      coalesce(sum(case when code = '4910' then debit_minor - credit_minor end), 0)::bigint as refunds_minor,
      coalesce(sum(case when code = '5000' then debit_minor - credit_minor end), 0)::bigint as cogs_minor,
      coalesce(sum(case when code = '5100' then debit_minor - credit_minor end), 0)::bigint as expenses_minor,
      coalesce(sum(case when code = '5200' then debit_minor - credit_minor end), 0)::bigint as rounding_minor
    from lines
  )
  select jsonb_build_object(
    'revenue_minor', a.revenue_minor,
    'discounts_minor', a.discounts_minor,
    'refunds_minor', a.refunds_minor,
    'cogs_minor', a.cogs_minor,
    'expenses_minor', a.expenses_minor,
    'rounding_minor', a.rounding_minor,
    'net_minor', a.revenue_minor - a.discounts_minor - a.refunds_minor - a.cogs_minor - a.expenses_minor - a.rounding_minor,
    'lines', jsonb_build_array(
      jsonb_build_object('line', 'revenue', 'amount_minor', a.revenue_minor),
      jsonb_build_object('line', 'discounts', 'amount_minor', -a.discounts_minor),
      jsonb_build_object('line', 'refunds', 'amount_minor', -a.refunds_minor),
      jsonb_build_object('line', 'cogs', 'amount_minor', -a.cogs_minor),
      jsonb_build_object('line', 'expenses', 'amount_minor', -a.expenses_minor),
      jsonb_build_object('line', 'rounding', 'amount_minor', -a.rounding_minor),
      jsonb_build_object('line', 'net', 'amount_minor',
        a.revenue_minor - a.discounts_minor - a.refunds_minor - a.cogs_minor - a.expenses_minor - a.rounding_minor)
    )
  )
  from agg a;
$$;

-- ---------- 6. band din: lock check + correction ----------
create or replace function public.ledger_day_locked(
  p_tenant uuid,
  p_branch uuid,
  p_date date
) returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.period_locked(p_tenant, p_date)
    or exists (
      select 1 from public.day_closes d
      where d.tenant_id = p_tenant
        and (p_branch is null or d.branch_id = p_branch)
        and d.business_date = p_date
    );
$$;

/**
 * Band din ki talaafi. Purani entry chhedi nahi jati (append-only):
 *   - din khula hai   -> entry usi din ki date par jati hai
 *   - din band hai    -> entry aaj ki date par jati hai, memo mein asal din likha jata hai
 * Is tarah Z report aur ledger kabhi aapas mein takra nahi sakte.
 */
create or replace function public.post_correction(p_entry jsonb) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_tenant uuid := nullif(p_entry ->> 'tenant_id', '')::uuid;
  v_branch uuid := nullif(p_entry ->> 'branch_id', '')::uuid;
  v_target date := nullif(p_entry ->> 'entry_date', '')::date;
  v_today date := current_date;
  v_entry jsonb := p_entry;
  v_result jsonb;
  v_locked boolean;
begin
  if v_tenant is null or v_target is null then
    raise exception 'tenant_id aur entry_date chahiye' using errcode = '22023';
  end if;

  if coalesce(v_entry ->> 'source', '') <> 'correction' then
    raise exception 'post_correction sirf source = correction leta hai' using errcode = '22023';
  end if;

  v_locked := public.ledger_day_locked(v_tenant, v_branch, v_target);

  if v_locked then
    v_entry := jsonb_set(v_entry, '{entry_date}', to_jsonb(v_today::text), true);
    v_entry := jsonb_set(
      v_entry,
      '{memo}',
      to_jsonb(
        'Correction for ' || v_target::text || coalesce(': ' || nullif(v_entry ->> 'memo', ''), '')
      ),
      true
    );
  end if;

  v_result := public.post_journal(v_entry);

  return v_result || jsonb_build_object(
    'target_date', v_target,
    'posted_date', (v_entry ->> 'entry_date')::date,
    'moved', v_locked
  );
end;
$$;

-- ---------- 7. grants ----------
revoke all on function public.report_rows(uuid, uuid, date, date, text) from public;
revoke all on function public.report_reconcile(uuid, uuid, date, date) from public;
revoke all on function public.report_xz(uuid, uuid, date, text) from public;
revoke all on function public.tip_pool_rows(uuid, uuid, date, date) from public;
revoke all on function public.ledger_pl(uuid, uuid, date, date) from public;
revoke all on function public.ledger_day_locked(uuid, uuid, date) from public;
revoke all on function public.post_correction(jsonb) from public;

grant execute on function public.report_rows(uuid, uuid, date, date, text) to service_role;
grant execute on function public.report_reconcile(uuid, uuid, date, date) to service_role;
grant execute on function public.report_xz(uuid, uuid, date, text) to service_role;
grant execute on function public.tip_pool_rows(uuid, uuid, date, date) to service_role;
grant execute on function public.ledger_pl(uuid, uuid, date, date) to service_role;
grant execute on function public.ledger_day_locked(uuid, uuid, date) to service_role;
grant execute on function public.post_correction(jsonb) to service_role;
