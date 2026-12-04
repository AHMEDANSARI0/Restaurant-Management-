-- ============================================================
--  Phase 45.1 — Table bill payment claim
--  Customer phone par bill dekhta hai, online pay karta hai, aur
--  WAITER confirm karta hai. Claim paisa nahi hai — sirf dawa hai.
--  Paisa sirf tab likhta hai jab staff confirm kare (record_payment).
--  Run order: setup.sql -> 0001 .. 0031 -> this file.
-- ============================================================

create table if not exists public.payment_claims (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  branch_id uuid not null,
  order_id uuid not null,
  amount_minor bigint not null check (amount_minor > 0),
  currency text not null,
  currency_exponent smallint not null default 2 check (currency_exponent between 0 and 4),
  method_code text not null check (method_code in ('card', 'cod', 'wallet_transfer')),
  reference text not null check (char_length(btrim(reference)) between 4 and 64),
  note text,
  status text not null default 'pending'
    check (status in ('pending', 'confirmed', 'rejected', 'cancelled', 'expired')),
  claimed_from text not null default 'guest' check (claimed_from in ('guest', 'staff')),
  claimed_by uuid references public.profiles (id) on delete set null,
  claimed_at timestamptz not null default now(),
  decided_by uuid references public.profiles (id) on delete set null,
  decided_at timestamptz,
  decision_reason text,
  payment_id uuid,
  reconciled_by uuid references public.profiles (id) on delete set null,
  reconciled_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, id),
  foreign key (tenant_id, order_id) references public.orders (tenant_id, id) on delete cascade,
  foreign key (tenant_id, branch_id) references public.branches (tenant_id, id) on delete cascade,
  foreign key (tenant_id, payment_id) references public.order_payments (tenant_id, id) on delete set null
);

-- ek order par ek hi pending dawa (double claim nahi)
create unique index if not exists payment_claims_one_pending_idx
  on public.payment_claims (tenant_id, order_id)
  where status = 'pending';

-- ek hi transaction reference (TID) do jagah nahi — screenshot reuse ka rukh band
create unique index if not exists payment_claims_reference_idx
  on public.payment_claims (tenant_id, method_code, lower(btrim(reference)))
  where status in ('pending', 'confirmed');

create index if not exists payment_claims_queue_idx
  on public.payment_claims (tenant_id, branch_id, status, claimed_at desc);

create index if not exists payment_claims_order_idx
  on public.payment_claims (tenant_id, order_id, claimed_at desc);

drop trigger if exists payment_claims_updated_at on public.payment_claims;
create trigger payment_claims_updated_at before update on public.payment_claims
  for each row execute function public.set_updated_at();

-- ---------- threshold: kis raqam tak waiter khud confirm kar sakta hai ----------
create or replace function public.claim_approval_threshold_minor(p_tenant uuid)
returns bigint
language sql stable security definer set search_path = public
as $$
  select coalesce(
    (
      select (s.value #>> '{}')::bigint
      from public.settings s
      where s.tenant_id = p_tenant
        and s.scope = 'tenant'
        and s.key = 'claim_approval_threshold_minor'
      limit 1
    ),
    1000000
  );
$$;

-- ---------- customer: "main ne pay kar diya" ----------
create or replace function public.payment_claim_create(p_payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_token uuid := nullif(btrim(coalesce(p_payload ->> 'order_public_token', '')), '')::uuid;
  v_order_id uuid := nullif(btrim(coalesce(p_payload ->> 'order_id', '')), '')::uuid;
  v_method text := lower(btrim(coalesce(p_payload ->> 'method_code', '')));
  v_reference text := btrim(coalesce(p_payload ->> 'reference', ''));
  v_note text := nullif(btrim(coalesce(p_payload ->> 'note', '')), '');
  v_from text := coalesce(nullif(btrim(p_payload ->> 'claimed_from'), ''), 'guest');
  v_staff uuid := nullif(btrim(coalesce(p_payload ->> 'staff_id', '')), '')::uuid;
  v_order public.orders;
  v_due bigint;
  v_claim public.payment_claims;
begin
  if v_from not in ('guest', 'staff') then
    raise exception 'claimed_from must be guest or staff' using errcode = '22023';
  end if;

  if v_from = 'staff' and v_staff is null then
    raise exception 'staff id is required for a staff claim' using errcode = '22023';
  end if;

  if v_token is null and v_order_id is null then
    raise exception 'order_public_token or order_id is required' using errcode = '22023';
  end if;

  select * into v_order
  from public.orders o
  where (v_token is not null and o.public_token = v_token)
     or (v_order_id is not null and o.id = v_order_id)
  limit 1;

  if not found then
    raise exception 'order not found' using errcode = 'P0002';
  end if;

  if v_order.status = 'voided' then
    raise exception 'ye order void hai — bill nahi ban sakta' using errcode = '22023';
  end if;

  if v_from = 'staff' and not exists (
    select 1 from public.profiles p
    where p.id = v_staff and p.tenant_id = v_order.tenant_id
  ) then
    raise exception 'staff member doosre tenant ka hai' using errcode = '22023';
  end if;

  if v_method not in ('card', 'cod', 'wallet_transfer') then
    raise exception 'cash ka claim nahi banta — cash counter par jama hoti hai' using errcode = '22023';
  end if;

  if not exists (
    select 1 from public.payment_methods m
    where m.tenant_id = v_order.tenant_id and m.code = v_method and m.is_active
  ) then
    raise exception 'payment method % is not active for this tenant', v_method using errcode = '22023';
  end if;

  if char_length(v_reference) < 4 or char_length(v_reference) > 64 then
    raise exception 'reference (TID) 4 se 64 harf ka hona chahiye' using errcode = '22023';
  end if;

  select coalesce(s.due_minor, v_order.total_minor) into v_due
  from public.order_payment_status s
  where s.order_id = v_order.id;

  v_due := coalesce(v_due, v_order.total_minor);

  if v_due <= 0 then
    raise exception 'ye bill pehle se poora ada hai' using errcode = '22023';
  end if;

  if exists (
    select 1 from public.payment_claims c
    where c.tenant_id = v_order.tenant_id and c.order_id = v_order.id and c.status = 'pending'
  ) then
    raise exception 'is bill par pehle se aik dawa pending hai' using errcode = '23505';
  end if;

  if exists (
    select 1 from public.payment_claims c
    where c.tenant_id = v_order.tenant_id
      and c.method_code = v_method
      and lower(btrim(c.reference)) = lower(v_reference)
      and c.status in ('pending', 'confirmed')
  ) then
    raise exception 'ye transaction reference pehle istemaal ho chuka hai' using errcode = '23505';
  end if;

  insert into public.payment_claims (
    tenant_id, branch_id, order_id, amount_minor, currency, currency_exponent,
    method_code, reference, note, claimed_from, claimed_by
  ) values (
    v_order.tenant_id, v_order.branch_id, v_order.id, v_due,
    v_order.currency, v_order.currency_exponent,
    v_method, v_reference, v_note, v_from, v_staff
  )
  returning * into v_claim;

  return jsonb_build_object(
    'claim_id', v_claim.id,
    'status', v_claim.status,
    'amount_minor', v_claim.amount_minor,
    'currency', v_claim.currency,
    'method_code', v_claim.method_code,
    'order_number', v_order.order_number,
    'table_label', v_order.table_label,
    'threshold_minor', public.claim_approval_threshold_minor(v_order.tenant_id)
  );
end;
$$;

-- ---------- waiter/cashier: "paisa mil gaya" -> asli payment ----------
create or replace function public.payment_claim_confirm(p_payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_tenant uuid := (p_payload ->> 'tenant_id')::uuid;
  v_claim_id uuid := (p_payload ->> 'claim_id')::uuid;
  v_by uuid := nullif(btrim(coalesce(p_payload ->> 'confirmed_by', '')), '')::uuid;
  v_shift uuid := nullif(btrim(coalesce(p_payload ->> 'shift_id', '')), '')::uuid;
  v_claim public.payment_claims;
  v_role text;
  v_due bigint;
  v_threshold bigint;
  v_payment record;
begin
  if v_tenant is null or v_claim_id is null or v_by is null then
    raise exception 'tenant_id, claim_id aur confirmed_by zaroori hain' using errcode = '22023';
  end if;

  select * into v_claim
  from public.payment_claims c
  where c.id = v_claim_id and c.tenant_id = v_tenant
  for update;

  if not found then
    raise exception 'claim not found' using errcode = 'P0002';
  end if;

  -- dohri confirmation (network retry) — wahi payment wapas, double nahi
  if v_claim.status = 'confirmed' then
    return jsonb_build_object(
      'claim_id', v_claim.id,
      'status', v_claim.status,
      'payment_id', v_claim.payment_id,
      'idempotent', true
    );
  end if;

  if v_claim.status <> 'pending' then
    raise exception 'ye dawa % hai — confirm nahi ho sakti', v_claim.status using errcode = '22023';
  end if;

  select p.role into v_role
  from public.profiles p
  where p.id = v_by and p.tenant_id = v_tenant;

  if v_role is null then
    raise exception 'confirm karne wala staff is tenant ka nahi hai' using errcode = '22023';
  end if;

  if v_role not in ('owner', 'manager', 'cashier', 'waiter') then
    raise exception 'role % payment confirm nahi kar sakta', v_role using errcode = '22023';
  end if;

  -- bill badal gaya (add-on order aaya) to purani dawa kaam ki nahi
  select coalesce(s.due_minor, o.total_minor) into v_due
  from public.orders o
  left join public.order_payment_status s on s.order_id = o.id
  where o.id = v_claim.order_id and o.tenant_id = v_tenant;

  if v_due is null then
    raise exception 'order not found' using errcode = 'P0002';
  end if;

  if v_due <> v_claim.amount_minor then
    update public.payment_claims
      set status = 'expired',
          decided_by = v_by,
          decided_at = now(),
          decision_reason = 'bill badal gaya (dawa ' || v_claim.amount_minor || ', baqi ' || v_due || ')'
      where id = v_claim.id;

    -- exception nahi: warna upar ka update bhi rollback ho jata hai
    return jsonb_build_object(
      'claim_id', v_claim.id,
      'status', 'expired',
      'reason', 'amount_changed',
      'due_minor', v_due,
      'claimed_minor', v_claim.amount_minor
    );
  end if;

  v_threshold := public.claim_approval_threshold_minor(v_tenant);

  if v_claim.amount_minor > v_threshold and v_role = 'waiter' then
    raise exception 'needs_manager: ye raqam hadd (%) se zyada hai — cashier ya manager confirm karega', v_threshold
      using errcode = '42501';
  end if;

  -- asli payment (client_payment_id = claim id => dobara chalne par double nahi)
  select * into v_payment
  from public.record_payment(
    jsonb_build_object(
      'tenant_id', v_claim.tenant_id,
      'order_id', v_claim.order_id,
      'client_payment_id', v_claim.id,
      'method_code', v_claim.method_code,
      'amount_minor', v_claim.amount_minor,
      'reference', v_claim.reference,
      'received_by', v_by,
      'shift_id', v_shift
    )
  );

  update public.payment_claims
    set status = 'confirmed',
        payment_id = v_payment.payment_id,
        decided_by = v_by,
        decided_at = now()
    where id = v_claim.id;

  return jsonb_build_object(
    'claim_id', v_claim.id,
    'status', 'confirmed',
    'payment_id', v_payment.payment_id,
    'paid_minor', v_payment.paid_minor,
    'due_minor', v_payment.due_minor,
    'idempotent', false
  );
end;
$$;

-- ---------- reject / cancel (record rehta hai, delete nahi) ----------
create or replace function public.payment_claim_decide(p_payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_tenant uuid := (p_payload ->> 'tenant_id')::uuid;
  v_claim_id uuid := (p_payload ->> 'claim_id')::uuid;
  v_by uuid := nullif(btrim(coalesce(p_payload ->> 'decided_by', '')), '')::uuid;
  v_status text := coalesce(nullif(btrim(p_payload ->> 'status'), ''), 'rejected');
  v_reason text := nullif(btrim(coalesce(p_payload ->> 'reason', '')), '');
  v_claim public.payment_claims;
begin
  if v_status not in ('rejected', 'cancelled') then
    raise exception 'status rejected ya cancelled hona chahiye' using errcode = '22023';
  end if;

  select * into v_claim
  from public.payment_claims c
  where c.id = v_claim_id and c.tenant_id = v_tenant
  for update;

  if not found then
    raise exception 'claim not found' using errcode = 'P0002';
  end if;

  if v_claim.status <> 'pending' then
    raise exception 'ye dawa % hai', v_claim.status using errcode = '22023';
  end if;

  if v_status = 'rejected' then
    if v_by is null then
      raise exception 'reject karne wala staff zaroori hai' using errcode = '22023';
    end if;
    if v_reason is null or char_length(v_reason) < 3 then
      raise exception 'reject ki wajah likhein (3 harf se zyada)' using errcode = '22023';
    end if;
    if not exists (
      select 1 from public.profiles p
      where p.id = v_by and p.tenant_id = v_tenant
    ) then
      raise exception 'staff member is tenant ka nahi hai' using errcode = '22023';
    end if;
  end if;

  update public.payment_claims
    set status = v_status,
        decided_by = v_by,
        decided_at = now(),
        decision_reason = v_reason
    where id = v_claim.id;

  return jsonb_build_object('claim_id', v_claim.id, 'status', v_status);
end;
$$;

-- ---------- owner: bank statement se milana ----------
create or replace function public.payment_claim_reconcile(p_payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_tenant uuid := (p_payload ->> 'tenant_id')::uuid;
  v_claim_id uuid := (p_payload ->> 'claim_id')::uuid;
  v_by uuid := nullif(btrim(coalesce(p_payload ->> 'reconciled_by', '')), '')::uuid;
  v_claim public.payment_claims;
  v_role text;
begin
  select * into v_claim
  from public.payment_claims c
  where c.id = v_claim_id and c.tenant_id = v_tenant
  for update;

  if not found then
    raise exception 'claim not found' using errcode = 'P0002';
  end if;

  if v_claim.status <> 'confirmed' then
    raise exception 'sirf confirmed dawa reconcile hoti hai' using errcode = '22023';
  end if;

  select p.role into v_role from public.profiles p
  where p.id = v_by and p.tenant_id = v_tenant;

  if v_role not in ('owner', 'manager', 'cashier') then
    raise exception 'reconcile sirf cashier / manager / owner karta hai' using errcode = '42501';
  end if;

  update public.payment_claims
    set reconciled_by = v_by, reconciled_at = coalesce(reconciled_at, now())
    where id = v_claim.id;

  return jsonb_build_object('claim_id', v_claim.id, 'reconciled', true);
end;
$$;

-- ---------- staff queue ----------
create or replace function public.payment_claim_queue(p_payload jsonb)
returns jsonb
language sql stable security definer set search_path = public
as $$
  select coalesce(
    jsonb_agg(row order by row ->> 'claimed_at' desc),
    '[]'::jsonb
  )
  from (
    select jsonb_build_object(
      'id', c.id,
      'order_id', c.order_id,
      'order_number', o.order_number,
      'table_label', o.table_label,
      'table_id', o.table_id,
      'amount_minor', c.amount_minor,
      'currency', c.currency,
      'currency_exponent', c.currency_exponent,
      'method_code', c.method_code,
      'reference', c.reference,
      'note', c.note,
      'status', c.status,
      'claimed_from', c.claimed_from,
      'claimed_at', c.claimed_at,
      'waiting_minutes', floor(extract(epoch from (now() - c.claimed_at)) / 60)::int,
      'decided_at', c.decided_at,
      'decision_reason', c.decision_reason,
      'payment_id', c.payment_id,
      'reconciled_at', c.reconciled_at,
      'branch_id', c.branch_id,
      'threshold_minor', public.claim_approval_threshold_minor(c.tenant_id)
    ) as row
    from public.payment_claims c
    join public.orders o on o.id = c.order_id and o.tenant_id = c.tenant_id
    where c.tenant_id = (p_payload ->> 'tenant_id')::uuid
      and (
        nullif(btrim(coalesce(p_payload ->> 'branch_id', '')), '') is null
        or c.branch_id = (p_payload ->> 'branch_id')::uuid
      )
      and (
        nullif(btrim(coalesce(p_payload ->> 'table_id', '')), '') is null
        or o.table_id = (p_payload ->> 'table_id')::uuid
      )
      and (
        coalesce((p_payload ->> 'all')::boolean, false)
        or c.status = 'pending'
        or c.claimed_at >= now() - interval '2 days'
      )
    order by c.claimed_at desc
    limit greatest(1, least(coalesce((p_payload ->> 'limit')::int, 50), 200))
  ) rows;
$$;

-- ---------- customer: apna bill + dawa ka haal ----------
create or replace function public.public_claim_view(p_token uuid)
returns jsonb
language sql stable security definer set search_path = public
as $$
  select jsonb_build_object(
    'order_number', o.order_number,
    'table_label', o.table_label,
    'currency', o.currency,
    'currency_exponent', o.currency_exponent,
    'total_minor', o.total_minor,
    'paid_minor', coalesce(s.paid_minor, 0),
    'due_minor', greatest(o.total_minor - coalesce(s.paid_minor, 0), 0),
    'claim_allowed', o.status <> 'voided' and greatest(o.total_minor - coalesce(s.paid_minor, 0), 0) > 0,
    'methods', coalesce((
      select jsonb_agg(jsonb_build_object('code', m.code, 'name', m.name) order by m.sort_order)
      from public.payment_methods m
      where m.tenant_id = o.tenant_id
        and m.is_active
        and m.code <> 'cash'
    ), '[]'::jsonb),
    'claim', (
      select jsonb_build_object(
        'id', c.id,
        'status', c.status,
        'amount_minor', c.amount_minor,
        'method_code', c.method_code,
        'reference', c.reference,
        'claimed_at', c.claimed_at,
        'decided_at', c.decided_at,
        'decision_reason', c.decision_reason
      )
      from public.payment_claims c
      where c.tenant_id = o.tenant_id and c.order_id = o.id
      order by c.claimed_at desc
      limit 1
    )
  )
  from public.orders o
  left join public.order_payment_status s on s.order_id = o.id
  where o.public_token = p_token;
$$;

-- ---------- RLS + no delete ----------
alter table public.payment_claims enable row level security;

drop policy if exists payment_claims_all on public.payment_claims;
create policy payment_claims_all on public.payment_claims for all
  using (tenant_id = public.auth_tenant_id())
  with check (tenant_id = public.auth_tenant_id());

drop rule if exists payment_claims_no_delete on public.payment_claims;
create rule payment_claims_no_delete as on delete to public.payment_claims do instead nothing;

-- ---------- grants ----------
revoke all on function public.payment_claim_create(jsonb) from public;
revoke all on function public.payment_claim_confirm(jsonb) from public;
revoke all on function public.payment_claim_decide(jsonb) from public;
revoke all on function public.payment_claim_reconcile(jsonb) from public;
revoke all on function public.payment_claim_queue(jsonb) from public;
revoke all on function public.public_claim_view(uuid) from public;
revoke all on function public.claim_approval_threshold_minor(uuid) from public;

grant execute on function public.payment_claim_create(jsonb) to service_role;
grant execute on function public.payment_claim_confirm(jsonb) to service_role;
grant execute on function public.payment_claim_decide(jsonb) to service_role;
grant execute on function public.payment_claim_reconcile(jsonb) to service_role;
grant execute on function public.payment_claim_queue(jsonb) to service_role;
grant execute on function public.public_claim_view(uuid) to service_role;
grant execute on function public.claim_approval_threshold_minor(uuid) to service_role;
