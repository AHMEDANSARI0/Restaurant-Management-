-- 0061_advanced.sql
-- Phase 58 — advanced: printer routing, branch prices, deals/combos, gift cards,
-- manager overrides.
--
-- Har naya table par RLS lagi hai (tests/security/rls_audit.sql iske baghair
-- fail karta hai) aur har table ka tenant_id session se aata hai.
--
-- Sab kuch idempotent — dobara chalane par kuch nahi tootta.

-- ---------- 1. printers + routes ----------
-- Printer "kahan hai" (kitchen/cash/bar) aur "kaun sa" (LAN IP, USB name).
-- Routing: station -> printer, plus fallback jab wo printer zinda na ho.
create table if not exists public.printers (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  branch_id uuid,
  name text not null,
  kind text not null default 'escpos' check (kind in ('escpos', 'label', 'browser')),
  /** Agent sirf isi target par bhejta hai (IP:9100, /dev/usb/lp0, windows queue name). */
  target text not null,
  /** Label printer ka paper (58mm / 80mm / 40x30 label). */
  paper text not null default '80mm' check (paper in ('58mm', '80mm', 'label40x30')),
  /** Urdu receipt chahiye? (codepage 864 / printer firmware par nirbhar). */
  charset text not null default 'pc437' check (charset in ('pc437', 'pc864')),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, name)
);

drop trigger if exists printers_touch on public.printers;
create trigger printers_touch before update on public.printers
  for each row execute function public.set_updated_at();

alter table public.printers enable row level security;

do $$
begin
  if not exists (select 1 from pg_policy where polrelid = 'public.printers'::regclass and polname = 'printers_tenant') then
    create policy printers_tenant on public.printers for all
      using (tenant_id = public.auth_tenant_id())
      with check (tenant_id = public.auth_tenant_id());
  end if;
end $$;

create table if not exists public.print_routes (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  branch_id uuid,
  /** 'receipt' | 'kot' | station code (kitchen, bar, grill, dessert) */
  station text not null,
  printer_id uuid not null references public.printers (id) on delete cascade,
  fallback_printer_id uuid references public.printers (id) on delete set null,
  /** KDS down ho to KOT khud print ho jaye (Phase 58 item). */
  print_when_kds_down boolean not null default false,
  priority smallint not null default 100,
  created_at timestamptz not null default now(),
  unique (tenant_id, station)
);

alter table public.print_routes enable row level security;

do $$
begin
  if not exists (select 1 from pg_policy where polrelid = 'public.print_routes'::regclass and polname = 'print_routes_tenant') then
    create policy print_routes_tenant on public.print_routes for all
      using (tenant_id = public.auth_tenant_id())
      with check (tenant_id = public.auth_tenant_id());
  end if;
end $$;

-- ---------- 2. branch price overrides ----------
-- Ek item ki qeemat branch ke hisaab se (airport branch mehngi, etc.).
-- POS ka menu loader isi ko base price par apply karta hai (server-side).
create table if not exists public.branch_item_prices (
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  branch_id uuid not null,
  item_id uuid not null references public.menu_items (id) on delete cascade,
  price_minor bigint not null check (price_minor >= 0),
  updated_by uuid references public.profiles (id) on delete set null,
  updated_at timestamptz not null default now(),
  primary key (tenant_id, branch_id, item_id)
);

alter table public.branch_item_prices enable row level security;

do $$
begin
  if not exists (select 1 from pg_policy where polrelid = 'public.branch_item_prices'::regclass and polname = 'branch_item_prices_tenant') then
    create policy branch_item_prices_tenant on public.branch_item_prices for all
      using (tenant_id = public.auth_tenant_id())
      with check (tenant_id = public.auth_tenant_id());
  end if;
end $$;

-- ---------- 3. deals / combos / happy hour ----------
create table if not exists public.deals (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  name text not null,
  name_ur text,
  /** combo = fixed price bundle, happy_hour = percent off selected items in a time window */
  kind text not null default 'combo' check (kind in ('combo', 'happy_hour')),
  /** combo: bundle ki qeemat (paisa). happy_hour: percent off (basis points). */
  price_minor bigint check (price_minor is null or price_minor >= 0),
  percent_bps integer check (percent_bps is null or (percent_bps > 0 and percent_bps <= 10000)),
  /** happy hour window: 0=Sunday … 6=Saturday, minutes from midnight. */
  weekday smallint check (weekday is null or (weekday between 0 and 6)),
  starts_minute integer check (starts_minute is null or (starts_minute between 0 and 1440)),
  ends_minute integer check (ends_minute is null or (ends_minute between 0 and 1440)),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, name),
  check (
    (kind = 'combo' and price_minor is not null)
    or (kind = 'happy_hour' and percent_bps is not null and weekday is not null
        and starts_minute is not null and ends_minute is not null)
  )
);

drop trigger if exists deals_touch on public.deals;
create trigger deals_touch before update on public.deals
  for each row execute function public.set_updated_at();

alter table public.deals enable row level security;

do $$
begin
  if not exists (select 1 from pg_policy where polrelid = 'public.deals'::regclass and polname = 'deals_tenant') then
    create policy deals_tenant on public.deals for all
      using (tenant_id = public.auth_tenant_id())
      with check (tenant_id = public.auth_tenant_id());
  end if;
end $$;

create table if not exists public.deal_items (
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  deal_id uuid not null references public.deals (id) on delete cascade,
  item_id uuid not null references public.menu_items (id) on delete cascade,
  qty integer not null default 1 check (qty between 1 and 99),
  primary key (deal_id, item_id)
);

alter table public.deal_items enable row level security;

do $$
begin
  if not exists (select 1 from pg_policy where polrelid = 'public.deal_items'::regclass and polname = 'deal_items_tenant') then
    create policy deal_items_tenant on public.deal_items for all
      using (tenant_id = public.auth_tenant_id())
      with check (tenant_id = public.auth_tenant_id());
  end if;
end $$;

-- orders par discount kind mein 'deal' bhi — constraint naye migration se badalta hai
-- (purani migration ko haath nahi lagaya).
do $$
begin
  if exists (select 1 from pg_constraint where conname = 'orders_discount_kind_check') then
    alter table public.orders drop constraint orders_discount_kind_check;
  end if;
  alter table public.orders
    add constraint orders_discount_kind_check
    check (discount_kind is null or discount_kind in ('coupon', 'manual', 'deal'));
end $$;

-- ---------- 4. gift cards ----------
create table if not exists public.gift_cards (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  /** Poore code ka hash — plain code sirf print par, DB mein nahi. */
  code_hash text not null check (length(code_hash) = 64),
  code_last4 text not null check (length(code_last4) = 4),
  initial_minor bigint not null check (initial_minor > 0),
  balance_minor bigint not null check (balance_minor >= 0),
  currency text not null default 'PKR',
  is_active boolean not null default true,
  expires_on date,
  issued_by uuid references public.profiles (id) on delete set null,
  issued_at timestamptz not null default now(),
  note text,
  unique (tenant_id, code_hash),
  check (balance_minor <= initial_minor)
);

alter table public.gift_cards enable row level security;

do $$
begin
  if not exists (select 1 from pg_policy where polrelid = 'public.gift_cards'::regclass and polname = 'gift_cards_tenant') then
    create policy gift_cards_tenant on public.gift_cards for all
      using (tenant_id = public.auth_tenant_id())
      with check (tenant_id = public.auth_tenant_id());
  end if;
end $$;

-- Ledger: har issue/redeem/adjust ek row. Append-only (update/delete band).
create table if not exists public.gift_card_txns (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  gift_card_id uuid not null references public.gift_cards (id) on delete cascade,
  kind text not null check (kind in ('issue', 'redeem', 'refund', 'adjust', 'expire')),
  amount_minor bigint not null,
  order_id uuid,
  payment_id uuid,
  balance_after_minor bigint not null check (balance_after_minor >= 0),
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  unique (tenant_id, id)
);

create index if not exists gift_card_txns_card on public.gift_card_txns (tenant_id, gift_card_id, created_at desc);

alter table public.gift_card_txns enable row level security;

do $$
begin
  if not exists (select 1 from pg_policy where polrelid = 'public.gift_card_txns'::regclass and polname = 'gift_card_txns_select') then
    create policy gift_card_txns_select on public.gift_card_txns for select
      using (tenant_id = public.auth_tenant_id());
  end if;
end $$;

create or replace function public.gift_card_txns_append_only() returns trigger
language plpgsql as $$
begin
  raise exception 'gift_card_txns append-only hai' using errcode = '23514';
end;
$$;

drop trigger if exists gift_card_txns_no_change on public.gift_card_txns;
create trigger gift_card_txns_no_change before update or delete on public.gift_card_txns
  for each row execute function public.gift_card_txns_append_only();

-- Gift card ek payment method hai. Pehle `payment_methods.code` aur
-- `order_payments.method_code` ki check sirf 4 codes maanti thi — naye migration
-- se dono constraints kholi ja rahi hain (purani migration ko haath nahi lagaya).
do $$
begin
  if exists (select 1 from pg_constraint where conname = 'payment_methods_code_check') then
    alter table public.payment_methods drop constraint payment_methods_code_check;
  end if;
  alter table public.payment_methods
    add constraint payment_methods_code_check
    check (code in ('cash', 'card', 'cod', 'wallet_transfer', 'gift_card'));

  if exists (select 1 from pg_constraint where conname = 'order_payments_method_code_check') then
    alter table public.order_payments drop constraint order_payments_method_code_check;
  end if;
  alter table public.order_payments
    add constraint order_payments_method_code_check
    check (method_code in ('cash', 'card', 'cod', 'wallet_transfer', 'gift_card'));
end $$;

-- payment method (gift card se payment) — POS ki method list mein aa jayega
insert into public.payment_methods (tenant_id, code, name, requires_proof, sort_order) values
  ('11111111-1111-1111-1111-111111111111', 'gift_card', 'Gift card', false, 5)
on conflict (tenant_id, code) do nothing;

-- Issue: code ka hash server par banta hai (browser plain code ek dafa dekhta hai).
create or replace function public.issue_gift_card(p_payload jsonb)
returns table (gift_card_id uuid, balance_minor bigint)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_tenant uuid := (p_payload ->> 'tenant_id')::uuid;
  v_hash text := p_payload ->> 'code_hash';
  v_last4 text := p_payload ->> 'code_last4';
  v_amount bigint := (p_payload ->> 'amount_minor')::bigint;
  v_card uuid;
begin
  if v_amount is null or v_amount <= 0 then
    raise exception 'gift card amount must be positive' using errcode = '22023';
  end if;
  if v_hash is null or length(v_hash) <> 64 then
    raise exception 'gift card code hash missing' using errcode = '22023';
  end if;

  insert into public.gift_cards (
    tenant_id, code_hash, code_last4, initial_minor, balance_minor, currency, expires_on, issued_by, note
  ) values (
    v_tenant, v_hash, coalesce(v_last4, right(v_hash, 4)), v_amount, v_amount,
    coalesce(nullif(p_payload ->> 'currency', ''), 'PKR'),
    nullif(p_payload ->> 'expires_on', '')::date,
    nullif(p_payload ->> 'issued_by', '')::uuid,
    nullif(p_payload ->> 'note', '')
  )
  returning id into v_card;

  insert into public.gift_card_txns (tenant_id, gift_card_id, kind, amount_minor, balance_after_minor, created_by)
  values (v_tenant, v_card, 'issue', v_amount, v_amount, nullif(p_payload ->> 'issued_by', '')::uuid);

  return query select v_card, v_amount;
end;
$$;

revoke all on function public.issue_gift_card(jsonb) from public;
grant execute on function public.issue_gift_card(jsonb) to service_role;

-- Redeem: card se order ki payment. Card band/expired/kam balance -> 22023.
-- Paisa server par: payment `record_payment` se banti hai (idempotent), phir balance
-- kam hota hai. Dono ek hi transaction mein.
create or replace function public.redeem_gift_card(p_payload jsonb)
returns table (payment_id uuid, amount_minor bigint, balance_after_minor bigint, idempotent boolean)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_tenant uuid := (p_payload ->> 'tenant_id')::uuid;
  v_hash text := p_payload ->> 'code_hash';
  v_order uuid := (p_payload ->> 'order_id')::uuid;
  v_amount bigint := (p_payload ->> 'amount_minor')::bigint;
  v_client uuid := (p_payload ->> 'client_payment_id')::uuid;
  v_card public.gift_cards;
  v_payment record;
  v_balance bigint;
begin
  select * into v_card from public.gift_cards
  where tenant_id = v_tenant and code_hash = v_hash
  for update;

  if not found then
    raise exception 'gift card not found' using errcode = 'P0002';
  end if;
  if not v_card.is_active then
    raise exception 'gift card is not active' using errcode = '22023';
  end if;
  if v_card.expires_on is not null and v_card.expires_on < current_date then
    raise exception 'gift card expired on %', v_card.expires_on using errcode = '22023';
  end if;
  if v_amount is null or v_amount <= 0 then
    raise exception 'gift card amount must be positive' using errcode = '22023';
  end if;

  select * into v_payment from public.record_payment(jsonb_build_object(
    'tenant_id', v_tenant,
    'order_id', v_order,
    'client_payment_id', v_client,
    'method_code', 'gift_card',
    'amount_minor', v_amount,
    'reference', 'gift card ****' || v_card.code_last4,
    'received_by', p_payload ->> 'received_by'
  ));

  -- Idempotent replay: pehle se capture ho chuki payment par balance dobara na kaatein.
  if v_payment.idempotent then
    return query select v_payment.payment_id, v_payment.paid_minor, v_card.balance_minor, true;
    return;
  end if;

  if v_card.balance_minor < v_amount then
    raise exception 'gift card balance % is less than %', v_card.balance_minor, v_amount
      using errcode = '22023';
  end if;

  v_balance := v_card.balance_minor - v_amount;

  update public.gift_cards
     set balance_minor = v_balance,
         is_active = v_balance > 0
   where id = v_card.id;

  insert into public.gift_card_txns (
    tenant_id, gift_card_id, kind, amount_minor, order_id, payment_id, balance_after_minor, created_by
  ) values (
    v_tenant, v_card.id, 'redeem', -v_amount, v_order, v_payment.payment_id, v_balance,
    nullif(p_payload ->> 'received_by', '')::uuid
  );

  return query select v_payment.payment_id, v_payment.paid_minor, v_balance, false;
end;
$$;

revoke all on function public.redeem_gift_card(jsonb) from public;
grant execute on function public.redeem_gift_card(jsonb) to service_role;

-- Balance check (POS: "kitna baqi hai") — code hash se, plain code DB mein nahi.
create or replace function public.gift_card_balance(p_tenant uuid, p_code_hash text)
returns table (gift_card_id uuid, balance_minor bigint, is_active boolean, expires_on date, code_last4 text)
language sql
stable
security definer
set search_path = public
as $$
  select g.id, g.balance_minor, g.is_active, g.expires_on, g.code_last4
    from public.gift_cards g
   where g.tenant_id = p_tenant and g.code_hash = p_code_hash;
$$;

revoke all on function public.gift_card_balance(uuid, text) from public;
grant execute on function public.gift_card_balance(uuid, text) to service_role, authenticated;

-- ---------- 5. manager overrides ----------
-- Jab cashier ki limit se zyada discount/refund/void ho: manager apna PIN daale.
-- Har override ek row — kis ne kis cheez ki ijazat di.
create table if not exists public.manager_overrides (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  branch_id uuid,
  action text not null check (action in ('refund', 'void', 'discount', 'price_change', 'drawer')),
  order_id uuid,
  amount_minor bigint,
  requested_by uuid references public.profiles (id) on delete set null,
  approved_by uuid not null references public.profiles (id) on delete cascade,
  reason text,
  /** Ek dafa chalta hai — jo token route check karta hai. */
  token_hash text not null check (length(token_hash) = 64),
  used_at timestamptz,
  expires_at timestamptz not null default now() + interval '10 minutes',
  created_at timestamptz not null default now(),
  unique (tenant_id, token_hash)
);

create index if not exists manager_overrides_lookup on public.manager_overrides (tenant_id, order_id, action);

alter table public.manager_overrides enable row level security;

do $$
begin
  if not exists (select 1 from pg_policy where polrelid = 'public.manager_overrides'::regclass and polname = 'manager_overrides_select') then
    create policy manager_overrides_select on public.manager_overrides for select
      using (tenant_id = public.auth_tenant_id());
  end if;
end $$;

-- Token consume: ek dafa, apni window mein, usi action/order ke liye.
create or replace function public.consume_manager_override(p_payload jsonb)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_tenant uuid := (p_payload ->> 'tenant_id')::uuid;
  v_hash text := p_payload ->> 'token_hash';
  v_action text := p_payload ->> 'action';
  v_order uuid := nullif(p_payload ->> 'order_id', '')::uuid;
  v_row public.manager_overrides;
begin
  select * into v_row from public.manager_overrides
  where tenant_id = v_tenant and token_hash = v_hash
  for update;

  if not found then
    return false;
  end if;
  if v_row.used_at is not null then
    return false;
  end if;
  if v_row.expires_at < now() then
    return false;
  end if;
  if v_row.action <> v_action then
    return false;
  end if;
  if v_order is not null and v_row.order_id is not null and v_row.order_id <> v_order then
    return false;
  end if;

  update public.manager_overrides set used_at = now() where id = v_row.id;
  return true;
end;
$$;

revoke all on function public.consume_manager_override(jsonb) from public;
grant execute on function public.consume_manager_override(jsonb) to service_role;

-- ---------- 6. settings ----------
insert into public.settings (tenant_id, scope, scope_id, key, value, version) values
  ('11111111-1111-1111-1111-111111111111', 'tenant', '', 'pos_scanner_mode', 'false', 1),
  ('11111111-1111-1111-1111-111111111111', 'tenant', '', 'print_kds_down_auto', 'false', 1),
  ('11111111-1111-1111-1111-111111111111', 'tenant', '', 'manager_override_threshold_minor', '50000', 1)
on conflict do nothing;
