-- ============================================================
--  0042_billing_invoices.sql
--  Phase 47.2 — subscription invoice + dunning (yaad dilana) + MRR.
--
--  Pehle: plan tha magar paisa kis ne diya, kab diya, yaad kaise dilayein —
--  kuch nahi tha. Ab:
--    1) subscription_invoices — har mahine ka bill (idempotent)
--    2) subscription_invoice_pay — paisa mila to invoice paid + plan ki tareekh aage
--    3) dunning_queue / dunning_log — kis ko yaad dilana hai, kitni dafa
--    4) subscription_mark_past_due — waqt par paisa na aaye to past_due + grace
--    5) mrr_summary — MRR, wasooli, baqi
--  Paisa yahan bhi **claim se nahi** — `subscription_invoice_pay` hi asli payment hai.
-- ============================================================

-- ---------- 1. invoices ----------
create table if not exists public.subscription_invoices (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  plan_id uuid references public.plans (id),
  period_start date not null,
  period_end date not null,
  amount_minor integer not null check (amount_minor >= 0),
  currency text not null default 'PKR',
  status text not null default 'sent'
    check (status in ('draft', 'sent', 'paid', 'void', 'waived')),
  issued_at timestamptz not null default now(),
  due_at timestamptz not null default (now() + interval '7 days'),
  paid_at timestamptz,
  paid_minor integer check (paid_minor is null or paid_minor >= 0),
  method text check (method is null or method in ('cash', 'bank', 'jazzcash', 'card', 'waived')),
  reference text check (reference is null or length(btrim(reference)) between 1 and 80),
  note text check (note is null or length(btrim(note)) between 1 and 300),
  created_at timestamptz not null default now(),
  unique (tenant_id, period_start),
  constraint subscription_invoices_period_chk check (period_end >= period_start),
  constraint subscription_invoices_tenant_unique unique (tenant_id, id)
);

create index if not exists subscription_invoices_open_idx
  on public.subscription_invoices (status, due_at)
  where status in ('sent', 'draft');

create index if not exists subscription_invoices_tenant_idx
  on public.subscription_invoices (tenant_id, period_start desc);

alter table public.subscription_invoices enable row level security;

drop policy if exists subscription_invoices_tenant on public.subscription_invoices;
create policy subscription_invoices_tenant on public.subscription_invoices for select
  using (tenant_id = public.auth_tenant_id());

-- ---------- 2. dunning attempts ----------
create table if not exists public.dunning_attempts (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  invoice_id uuid not null,
  channel text not null check (channel in ('whatsapp', 'email', 'call', 'sms')),
  outcome text not null default 'sent' check (outcome in ('sent', 'no_answer', 'promised', 'wrong_number')),
  note text check (note is null or length(btrim(note)) between 1 and 300),
  created_at timestamptz not null default now(),
  constraint dunning_attempts_invoice_fk foreign key (tenant_id, invoice_id)
    references public.subscription_invoices (tenant_id, id) on delete cascade
);

create index if not exists dunning_attempts_invoice_idx
  on public.dunning_attempts (invoice_id, created_at desc);

alter table public.dunning_attempts enable row level security;

drop policy if exists dunning_attempts_tenant on public.dunning_attempts;
create policy dunning_attempts_tenant on public.dunning_attempts for select
  using (tenant_id = public.auth_tenant_id());

-- Dunning rows dawa ki tarah record hain — delete nahi hoti.
create or replace function public.block_dunning_delete()
returns trigger language plpgsql as $$
begin
  raise exception 'dunning record delete nahi hota';
end
$$;

drop trigger if exists dunning_no_delete on public.dunning_attempts;
create trigger dunning_no_delete before delete on public.dunning_attempts
  for each row execute function public.block_dunning_delete();

-- ---------- 3. invoice generate (idempotent) ----------
create or replace function public.subscription_invoice_generate(p jsonb)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_tenant uuid := (p ->> 'tenant_id')::uuid;
  v_month date := coalesce(nullif(btrim(coalesce(p ->> 'period_start', '')), '')::date, date_trunc('month', now())::date);
  v_due_days integer := coalesce((p ->> 'due_days')::int, 7);
  v_plan jsonb;
  v_plan_id uuid;
  v_amount integer;
  v_currency text;
  v_row public.subscription_invoices;
begin
  if v_due_days < 0 or v_due_days > 60 then
    raise exception 'due_days 0..60 hona chahiye' using errcode = '22023';
  end if;

  v_plan := public.tenant_plan(v_tenant);
  if not coalesce((v_plan ->> 'has_subscription')::boolean, false) then
    raise exception 'tenant ka koi plan nahi' using errcode = 'P0002';
  end if;

  v_plan_id := (v_plan ->> 'plan_id')::uuid;
  v_amount := coalesce((v_plan ->> 'price_minor')::int, 0);
  v_currency := coalesce(v_plan ->> 'currency', 'PKR');

  if v_amount <= 0 then
    raise exception 'plan ki qeemat 0 hai — invoice nahi banti' using errcode = '22023';
  end if;

  insert into public.subscription_invoices (
    tenant_id, plan_id, period_start, period_end, amount_minor, currency, status, due_at, note
  ) values (
    v_tenant, v_plan_id, v_month, (v_month + interval '1 month' - interval '1 day')::date,
    v_amount, v_currency, 'sent', now() + make_interval(days => v_due_days), null
  )
  on conflict (tenant_id, period_start) do update
    set amount_minor = case when public.subscription_invoices.status = 'paid'
                            then public.subscription_invoices.amount_minor
                            else excluded.amount_minor end
  returning * into v_row;

  return jsonb_build_object(
    'id', v_row.id,
    'period_start', v_row.period_start,
    'amount_minor', v_row.amount_minor,
    'status', v_row.status,
    'due_at', v_row.due_at
  );
end
$$;

-- ---------- 4. invoice pay ----------
create or replace function public.subscription_invoice_pay(p jsonb)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_tenant uuid := (p ->> 'tenant_id')::uuid;
  v_invoice uuid := (p ->> 'invoice_id')::uuid;
  v_method text := coalesce(nullif(btrim(coalesce(p ->> 'method', '')), ''), 'cash');
  v_reference text := nullif(btrim(coalesce(p ->> 'reference', '')), '');
  v_paid integer := nullif(btrim(coalesce(p ->> 'paid_minor', '')), '')::int;
  v_row public.subscription_invoices;
begin
  if v_method not in ('cash', 'bank', 'jazzcash', 'card', 'waived') then
    raise exception 'payment method is not valid' using errcode = '22023';
  end if;

  select * into v_row
  from public.subscription_invoices
  where id = v_invoice and tenant_id = v_tenant
  for update;

  if v_row.id is null then
    raise exception 'invoice not found' using errcode = 'P0002';
  end if;

  if v_row.status = 'paid' then
    return jsonb_build_object('id', v_row.id, 'status', 'paid', 'already_paid', true);
  end if;

  if v_row.status = 'void' then
    raise exception 'void invoice pay nahi hoti' using errcode = '22023';
  end if;

  update public.subscription_invoices
     set status = case when v_method = 'waived' then 'waived' else 'paid' end,
         paid_at = now(),
         paid_minor = coalesce(v_paid, v_row.amount_minor),
         method = v_method,
         reference = v_reference
   where id = v_row.id
   returning * into v_row;

  -- plan ki tareekh aage badhao + past_due khatam
  update public.subscriptions
     set status = 'active',
         current_period_start = coalesce(current_period_start, now()),
         current_period_end = now() + interval '1 month',
         past_due_since = null,
         grace_until = null
   where tenant_id = v_tenant
     and id = (select id from public.subscriptions where tenant_id = v_tenant order by created_at desc limit 1);

  return jsonb_build_object(
    'id', v_row.id,
    'status', v_row.status,
    'paid_minor', v_row.paid_minor,
    'period_start', v_row.period_start
  );
end
$$;

-- ---------- 5. invoice list ----------
create or replace function public.subscription_invoice_list(p jsonb)
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_tenant uuid := (p ->> 'tenant_id')::uuid;
  v_limit int := least(greatest(coalesce((p ->> 'limit')::int, 50), 1), 200);
begin
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', i.id,
      'period_start', i.period_start,
      'period_end', i.period_end,
      'amount_minor', i.amount_minor,
      'currency', i.currency,
      'status', i.status,
      'due_at', i.due_at,
      'paid_at', i.paid_at,
      'paid_minor', i.paid_minor,
      'method', i.method,
      'reference', i.reference,
      'days_overdue', case
        when i.status in ('sent', 'draft') and i.due_at < now()
          then floor(extract(epoch from (now() - i.due_at)) / 86400)::int
        else 0
      end,
      'dunning', (
        select count(*) from public.dunning_attempts d where d.invoice_id = i.id
      )
    ) order by i.period_start desc)
    from (
      select * from public.subscription_invoices
      where tenant_id = v_tenant
      order by period_start desc
      limit v_limit
    ) i
  ), '[]'::jsonb);
end
$$;

-- ---------- 6. dunning queue (kis ko yaad dilana hai) ----------
create or replace function public.dunning_queue(p jsonb)
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_tenant uuid := nullif(btrim(coalesce(p ->> 'tenant_id', '')), '')::uuid;
  v_limit int := least(greatest(coalesce((p ->> 'limit')::int, 50), 1), 200);
begin
  return coalesce((
    select jsonb_agg(row order by days_overdue desc, due_at)
    from (
      select jsonb_build_object(
        'invoice_id', i.id,
        'tenant_id', i.tenant_id,
        'tenant_name', t.name,
        'tenant_slug', t.slug,
        'amount_minor', i.amount_minor,
        'currency', i.currency,
        'due_at', i.due_at,
        'days_overdue', floor(extract(epoch from (now() - i.due_at)) / 86400)::int,
        'attempts', (select count(*) from public.dunning_attempts d where d.invoice_id = i.id),
        'last_attempt_at', (select max(d.created_at) from public.dunning_attempts d where d.invoice_id = i.id)
      ) as row,
      floor(extract(epoch from (now() - i.due_at)) / 86400)::int as days_overdue,
      i.due_at
      from public.subscription_invoices i
      join public.tenants t on t.id = i.tenant_id
      where i.status in ('sent', 'draft')
        and i.due_at < now()
        and (v_tenant is null or i.tenant_id = v_tenant)
      order by i.due_at
      limit v_limit
    ) rows
  ), '[]'::jsonb);
end
$$;

-- ---------- 7. dunning log ----------
create or replace function public.dunning_log(p jsonb)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_tenant uuid := (p ->> 'tenant_id')::uuid;
  v_invoice uuid := (p ->> 'invoice_id')::uuid;
  v_channel text := coalesce(nullif(btrim(coalesce(p ->> 'channel', '')), ''), 'whatsapp');
  v_outcome text := coalesce(nullif(btrim(coalesce(p ->> 'outcome', '')), ''), 'sent');
  v_note text := nullif(btrim(coalesce(p ->> 'note', '')), '');
  v_count int;
begin
  if v_channel not in ('whatsapp', 'email', 'call', 'sms') then
    raise exception 'dunning channel is not valid' using errcode = '22023';
  end if;

  if v_outcome not in ('sent', 'no_answer', 'promised', 'wrong_number') then
    raise exception 'dunning outcome is not valid' using errcode = '22023';
  end if;

  if not exists (
    select 1 from public.subscription_invoices where id = v_invoice and tenant_id = v_tenant
  ) then
    raise exception 'invoice not found' using errcode = 'P0002';
  end if;

  insert into public.dunning_attempts (tenant_id, invoice_id, channel, outcome, note)
  values (v_tenant, v_invoice, v_channel, v_outcome, v_note);

  select count(*) into v_count from public.dunning_attempts where invoice_id = v_invoice;

  return jsonb_build_object('invoice_id', v_invoice, 'attempts', v_count, 'channel', v_channel);
end
$$;

-- ---------- 8. overdue -> past_due (cron) ----------
create or replace function public.subscription_mark_past_due(p jsonb default '{}'::jsonb)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_tenant uuid := nullif(btrim(coalesce(p ->> 'tenant_id', '')), '')::uuid;
  v_grace integer := coalesce((p ->> 'grace_days')::int, 7);
  v_count int := 0;
  v_row record;
begin
  for v_row in
    select distinct i.tenant_id
    from public.subscription_invoices i
    where i.status in ('sent', 'draft')
      and i.due_at < now()
      and (v_tenant is null or i.tenant_id = v_tenant)
  loop
    update public.subscriptions s
       set status = 'past_due',
           past_due_since = coalesce(s.past_due_since, now()),
           grace_until = coalesce(s.grace_until, now() + make_interval(days => v_grace))
     where s.id = (
       select id from public.subscriptions
       where tenant_id = v_row.tenant_id
       order by created_at desc
       limit 1
     )
       and s.status in ('active', 'trial');

    v_count := v_count + 1;
  end loop;

  return jsonb_build_object('tenants_marked', v_count);
end
$$;

-- ---------- 9. MRR summary ----------
create or replace function public.mrr_summary()
returns jsonb
language sql stable security definer set search_path = public as $$
  with latest as (
    select distinct on (s.tenant_id) s.*, p.price_minor, p.code, p.name as plan_name
    from public.subscriptions s
    join public.plans p on p.id = s.plan_id
    order by s.tenant_id, s.created_at desc
  )
  select jsonb_build_object(
    'mrr_minor', coalesce((select sum(coalesce(price_minor, 0)) from latest where status = 'active'), 0),
    'active', (select count(*) from latest where status = 'active'),
    'trial', (select count(*) from latest where status = 'trial'),
    'past_due', (select count(*) from latest where status = 'past_due'),
    'suspended', (select count(*) from latest where status in ('suspended', 'cancelled')),
    'trials_ending_7d', (
      select count(*) from latest
      where status = 'trial' and trial_ends_at is not null and trial_ends_at < now() + interval '7 days'
    ),
    'collected_30d_minor', coalesce((
      select sum(coalesce(paid_minor, amount_minor)) from public.subscription_invoices
      where status = 'paid' and paid_at >= now() - interval '30 days'
    ), 0),
    'outstanding_minor', coalesce((
      select sum(amount_minor) from public.subscription_invoices
      where status in ('sent', 'draft') and due_at < now()
    ), 0),
    'overdue_invoices', (
      select count(*) from public.subscription_invoices
      where status in ('sent', 'draft') and due_at < now()
    ),
    'invoices_this_month', (
      select count(*) from public.subscription_invoices
      where period_start >= date_trunc('month', now())::date
    )
  );
$$;

-- ---------- 10. grants ----------
revoke all on function public.subscription_invoice_generate(jsonb) from public;
revoke all on function public.subscription_invoice_pay(jsonb) from public;
revoke all on function public.subscription_invoice_list(jsonb) from public;
revoke all on function public.dunning_queue(jsonb) from public;
revoke all on function public.dunning_log(jsonb) from public;
revoke all on function public.subscription_mark_past_due(jsonb) from public;
revoke all on function public.mrr_summary() from public;

grant execute on function public.subscription_invoice_generate(jsonb) to authenticated, service_role;
grant execute on function public.subscription_invoice_pay(jsonb) to authenticated, service_role;
grant execute on function public.subscription_invoice_list(jsonb) to authenticated, service_role;
grant execute on function public.dunning_queue(jsonb) to authenticated, service_role;
grant execute on function public.dunning_log(jsonb) to authenticated, service_role;
grant execute on function public.subscription_mark_past_due(jsonb) to service_role;
grant execute on function public.mrr_summary() to authenticated, service_role;
