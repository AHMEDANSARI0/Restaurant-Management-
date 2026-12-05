-- ============================================================
--  0045_tenant_offboarding.sql
--  Phase 47.5 — paisa wapas (credit note), apna data le jaana (export),
--  aur account band karna (offboard: anonymise / wipe).
--
--  Sach: gateway nahi hai, is liye "refund" ka matlab hai **credit note** —
--  platform admin record karta hai ke kitna paisa wapas hua / maaf hua.
--  Koi automatic bank transfer nahi hota aur koi jhoota "refunded" status nahi.
--
--  Export owner ka apna data deta hai (JSON). Offboard do qism ka:
--    * anonymise — staff ka naam/phone/PIN scrub, tenant cancelled, history bachi
--    * wipe      — menu/tables/customers/tickets delete; orders + invoices rehte hain
--                  (0004 ka orders_no_delete rule — financial record jaan boojh kar na mitе)
--  Wipe ke liye slug confirm karna zaroori hai — ghalti se mitana mushkil.
-- ============================================================

-- ---------- 1. credit notes ----------
create table if not exists public.credit_notes (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  invoice_id uuid references public.subscription_invoices (id) on delete set null,
  amount_minor bigint not null check (amount_minor > 0),
  currency text not null default 'PKR',
  kind text not null default 'refund' check (kind in ('refund', 'discount', 'goodwill')),
  reason text not null check (length(btrim(reason)) between 3 and 300),
  method text,
  created_by text,
  created_at timestamptz not null default now()
);

create index if not exists credit_notes_tenant_idx
  on public.credit_notes (tenant_id, created_at desc);

alter table public.credit_notes enable row level security;

drop policy if exists credit_notes_tenant_read on public.credit_notes;
create policy credit_notes_tenant_read on public.credit_notes for select
  using (tenant_id = public.auth_tenant_id() or public.is_platform_admin());

-- credit note ki row band nahi hoti (paisa ka record)
create or replace function public.block_credit_note_change()
returns trigger
language plpgsql as $$
begin
  raise exception 'credit note badla nahi ja sakta — naya note banayein' using errcode = '22023';
end
$$;

drop trigger if exists credit_notes_immutable on public.credit_notes;
create trigger credit_notes_immutable
  before update or delete on public.credit_notes
  for each row execute function public.block_credit_note_change();

create or replace function public.credit_note_create(p jsonb)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_tenant uuid := (p ->> 'tenant_id')::uuid;
  v_invoice uuid := nullif(btrim(coalesce(p ->> 'invoice_id', '')), '')::uuid;
  v_amount bigint := coalesce((p ->> 'amount_minor')::bigint, 0);
  v_kind text := coalesce(nullif(btrim(coalesce(p ->> 'kind', '')), ''), 'refund');
  v_reason text := nullif(btrim(coalesce(p ->> 'reason', '')), '');
  v_method text := nullif(btrim(coalesce(p ->> 'method', '')), '');
  v_row public.credit_notes;
  v_invoice_amount bigint;
  v_already bigint;
begin
  if v_tenant is null then
    raise exception 'tenant_id zaroori hai' using errcode = '22023';
  end if;

  if v_amount <= 0 then
    raise exception 'credit note ki raqam 0 se zyada honi chahiye' using errcode = '22023';
  end if;

  if v_reason is null then
    raise exception 'wajah likhna zaroori hai' using errcode = '22023';
  end if;

  if v_kind not in ('refund', 'discount', 'goodwill') then
    raise exception 'credit note ki qism ghalat hai' using errcode = '22023';
  end if;

  if not exists (select 1 from public.tenants t where t.id = v_tenant) then
    raise exception 'tenant not found' using errcode = 'P0002';
  end if;

  -- invoice ke against note to invoice ki raqam se zyada nahi ho sakta
  if v_invoice is not null then
    select amount_minor into v_invoice_amount
      from public.subscription_invoices where id = v_invoice and tenant_id = v_tenant;
    if v_invoice_amount is null then
      raise exception 'invoice not found' using errcode = 'P0002';
    end if;

    select coalesce(sum(amount_minor), 0) into v_already
      from public.credit_notes where invoice_id = v_invoice;

    if v_already + v_amount > v_invoice_amount then
      raise exception 'credit note invoice ki raqam se zyada hai (baqi: %)', v_invoice_amount - v_already
        using errcode = '22023';
    end if;
  end if;

  insert into public.credit_notes (tenant_id, invoice_id, amount_minor, kind, reason, method)
  values (v_tenant, v_invoice, v_amount, v_kind, v_reason, v_method)
  returning * into v_row;

  return jsonb_build_object(
    'id', v_row.id, 'amount_minor', v_row.amount_minor, 'kind', v_row.kind, 'invoice_id', v_row.invoice_id
  );
end
$$;

create or replace function public.credit_note_list(p jsonb)
returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', c.id,
    'tenant_id', c.tenant_id,
    'invoice_id', c.invoice_id,
    'amount_minor', c.amount_minor,
    'kind', c.kind,
    'reason', c.reason,
    'method', c.method,
    'created_at', c.created_at
  ) order by c.created_at desc), '[]'::jsonb)
  from public.credit_notes c
  where (nullif(btrim(coalesce(p ->> 'tenant_id', '')), '') is null
         or c.tenant_id = (p ->> 'tenant_id')::uuid);
$$;

-- ---------- 2. apna data (export) ----------
-- Owner apna data le ja sakta hai. Sirf usi tenant ka, aur sirf jitna us ka hai.
create or replace function public.tenant_export(p jsonb)
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_tenant uuid := coalesce(nullif(btrim(coalesce(p ->> 'tenant_id', '')), '')::uuid, public.auth_tenant_id());
  v_tenant_row jsonb;
begin
  if v_tenant is null then
    raise exception 'tenant_id zaroori hai' using errcode = '22023';
  end if;

  select to_jsonb(t) - 'plan_id' into v_tenant_row from public.tenants t where t.id = v_tenant;
  if v_tenant_row is null then
    raise exception 'tenant not found' using errcode = 'P0002';
  end if;

  return jsonb_build_object(
    'generated_at', now(),
    'tenant', v_tenant_row,
    'branches', coalesce((select jsonb_agg(to_jsonb(b)) from public.branches b where b.tenant_id = v_tenant), '[]'::jsonb),
    'staff', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', pr.id, 'full_name', pr.full_name, 'role', pr.role, 'is_active', pr.is_active
      ) order by pr.created_at)
      from public.profiles pr where pr.tenant_id = v_tenant
    ), '[]'::jsonb),
    'menu_categories', coalesce((
      select jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name) order by c.sort_order)
      from public.menu_categories c where c.tenant_id = v_tenant
    ), '[]'::jsonb),
    'menu_items', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', m.id, 'name', m.name, 'price_minor', m.base_price_minor, 'is_active', m.is_active
      ) order by m.sort_order)
      from public.menu_items m where m.tenant_id = v_tenant
    ), '[]'::jsonb),
    'order_summary', jsonb_build_object(
      'total', (select count(*) from public.orders o where o.tenant_id = v_tenant),
      'first_at', (select min(o.created_at) from public.orders o where o.tenant_id = v_tenant),
      'last_at', (select max(o.created_at) from public.orders o where o.tenant_id = v_tenant),
      'gross_minor', (select coalesce(sum(o.total_minor), 0) from public.orders o
        where o.tenant_id = v_tenant and o.status <> 'voided')
    ),
    'invoices', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', i.id, 'period_start', i.period_start, 'amount_minor', i.amount_minor, 'status', i.status
      ) order by i.period_start desc)
      from public.subscription_invoices i where i.tenant_id = v_tenant
    ), '[]'::jsonb),
    'credit_notes', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', c.id, 'amount_minor', c.amount_minor, 'kind', c.kind, 'reason', c.reason, 'created_at', c.created_at
      ) order by c.created_at desc)
      from public.credit_notes c where c.tenant_id = v_tenant
    ), '[]'::jsonb)
  );
end
$$;

-- ---------- 3. offboarding ----------
-- Do mode:
--   anonymise — naam/phone/PIN scrub, tenant cancelled, poora history rehti hai
--   wipe      — menu, tables, customers, tickets delete + staff scrub; tenant row,
--               orders aur invoices **rehte hain** (0004 ka `orders_no_delete` rule
--               aur finance record — inhein delete karna DB rule tod ke hota hai).
--               Is liye "wipe" ka matlab "jitna delete ho sakta hai" — UI bhi yahi kehti hai.
create or replace function public.tenant_offboard(p jsonb)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_tenant uuid := (p ->> 'tenant_id')::uuid;
  v_mode text := coalesce(nullif(btrim(coalesce(p ->> 'mode', '')), ''), 'anonymise');
  v_reason text := nullif(btrim(coalesce(p ->> 'reason', '')), '');
  v_confirm text := nullif(btrim(coalesce(p ->> 'confirm_slug', '')), '');
  v_slug text;
  v_orders integer;
  v_invoices integer;
  v_menu integer := 0;
  v_customers integer := 0;
  v_tickets integer := 0;
begin
  if v_tenant is null then
    raise exception 'tenant_id zaroori hai' using errcode = '22023';
  end if;

  if v_mode not in ('anonymise', 'wipe') then
    raise exception 'mode anonymise ya wipe hona chahiye' using errcode = '22023';
  end if;

  if v_reason is null then
    raise exception 'wajah likhna zaroori hai' using errcode = '22023';
  end if;

  select slug into v_slug from public.tenants where id = v_tenant;
  if v_slug is null then
    raise exception 'tenant not found' using errcode = 'P0002';
  end if;

  -- wipe sirf slug likh kar — ghalti se data mitana mushkil
  if v_mode = 'wipe' and v_confirm is distinct from v_slug then
    raise exception 'wipe ke liye tenant ka slug ("%") confirm karein', v_slug using errcode = '22023';
  end if;

  select count(*) into v_orders from public.orders where tenant_id = v_tenant;
  select count(*) into v_invoices from public.subscription_invoices where tenant_id = v_tenant;

  if v_mode = 'wipe' then
    delete from public.support_tickets where tenant_id = v_tenant;
    get diagnostics v_tickets = row_count;

    delete from public.customers where tenant_id = v_tenant;
    get diagnostics v_customers = row_count;

    delete from public.menu_items where tenant_id = v_tenant;
    get diagnostics v_menu = row_count;

    delete from public.menu_categories where tenant_id = v_tenant;
    delete from public.dining_tables where tenant_id = v_tenant;
  end if;

  -- dono modes mein: staff ka personal data scrub + login band
  update public.profiles
     set full_name = 'Staff',
         phone = null,
         pin_hash = null,
         is_active = false
   where tenant_id = v_tenant;

  update public.tenants
     set status = 'cancelled',
         name = left(name, 3) || ' (band)',
         onboarding_done_at = coalesce(onboarding_done_at, now()),
         updated_at = now()
   where id = v_tenant;

  return jsonb_build_object(
    'tenant_id', v_tenant,
    'mode', v_mode,
    'deleted', v_mode = 'wipe',
    'menu_deleted', v_menu,
    'customers_deleted', v_customers,
    'tickets_deleted', v_tickets,
    'orders_kept', v_orders,
    'invoices_kept', v_invoices,
    'records_note', 'orders aur invoices financial record hain — delete nahi hote'
  );
end
$$;

-- ---------- 4. grants ----------
revoke all on function public.credit_note_create(jsonb) from public;
revoke all on function public.credit_note_list(jsonb) from public;
revoke all on function public.tenant_export(jsonb) from public;
revoke all on function public.tenant_offboard(jsonb) from public;

grant execute on function public.credit_note_create(jsonb) to service_role;
grant execute on function public.credit_note_list(jsonb) to authenticated, service_role;
grant execute on function public.tenant_export(jsonb) to authenticated, service_role;
grant execute on function public.tenant_offboard(jsonb) to service_role;
