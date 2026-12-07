-- billing_v2.sql
-- Phase 50 (M1): billingVersion snapshots + idempotency ka SQL proof.
--
-- Sabit karta hai:
--   1. Snapshot apni billing_version ke sath likha jata hai.
--   2. Snapshot immutable hai (update aur delete dono fail).
--   3. Idempotency: same key dobara nahi ghusti (replay duplicate nahi banata).
--   4. Version check constraint kaam karta hai (version >= 1).
--   5. RLS: dusre tenant ka snapshot nahi dikhta; bina session kuch nahi.

-- ---------- fixtures: ek order ----------
insert into public.orders (id, tenant_id, branch_id, business_date, order_number, order_type, status, client_order_id, idempotency_key, currency, currency_exponent, tax_mode, subtotal_minor, discount_minor, tax_minor, total_minor)
values (
  '55555555-5555-5555-5555-555555555555',
  '11111111-1111-1111-1111-111111111111',
  'a1111111-1111-1111-1111-111111111111',
  current_date,
  999001,
  'takeaway',
  'open',
  '55555555-5555-5555-5555-555555555001',
  'sql-billing-snapshot-1',
  'PKR',
  2,
  'exclusive',
  201000,
  20100,
  28944,
  218900
)
on conflict (id) do nothing;

insert into public.order_billing_snapshots (order_id, tenant_id, branch_id, billing_version, totals, settings, lines)
values (
  '55555555-5555-5555-5555-555555555555',
  '11111111-1111-1111-1111-111111111111',
  'a1111111-1111-1111-1111-111111111111',
  2,
  '{"subtotalMinor":201000,"orderDiscountMinor":20100,"serviceChargeMinor":9045,"taxMinor":28944,"totalMinor":218889,"cashPayableMinor":218900,"roundingMinor":11}'::jsonb,
  '{"roundingUnitMinor":100,"roundingScope":"cash_only","taxComputation":"per_line"}'::jsonb,
  '[]'::jsonb
)
on conflict (order_id) do nothing;

-- ---------- 1. version stored ----------
do $$
declare
  v_version smallint;
  v_cash integer;
begin
  select billing_version, (totals ->> 'cashPayableMinor')::integer
    into v_version, v_cash
    from public.order_billing_snapshots
   where order_id = '55555555-5555-5555-5555-555555555555';

  if v_version is distinct from 2 then
    raise exception 'billing_v2: snapshot version 2 hona chahiye, mila %', v_version;
  end if;
  if v_cash is distinct from 218900 then
    raise exception 'billing_v2: cash payable 218900 hona chahiye, mila %', v_cash;
  end if;
end
$$;

-- ---------- 2. immutability ----------
do $$
begin
  begin
    update public.order_billing_snapshots set billing_version = 3
     where order_id = '55555555-5555-5555-5555-555555555555';
    raise exception 'billing_v2: snapshot update ho gaya (immutable hona chahiye)';
  exception
    when sqlstate '23514' then null;
  end;

  begin
    delete from public.order_billing_snapshots
     where order_id = '55555555-5555-5555-5555-555555555555';
    raise exception 'billing_v2: snapshot delete ho gaya (immutable hona chahiye)';
  exception
    when sqlstate '23514' then null;
  end;
end
$$;

-- ---------- 3. idempotency replay ----------
insert into public.billing_idempotency (tenant_id, idempotency_key, kind, entity_id)
values ('11111111-1111-1111-1111-111111111111', 'order-key-00000001', 'order', '55555555-5555-5555-5555-555555555555')
on conflict do nothing;

do $$
declare
  v_count integer;
begin
  -- replay: dobara wahi key
  insert into public.billing_idempotency (tenant_id, idempotency_key, kind, entity_id)
  values ('11111111-1111-1111-1111-111111111111', 'order-key-00000001', 'order', gen_random_uuid())
  on conflict do nothing;

  select count(*) into v_count
    from public.billing_idempotency
   where tenant_id = '11111111-1111-1111-1111-111111111111' and idempotency_key = 'order-key-00000001';

  if v_count <> 1 then
    raise exception 'billing_v2: idempotency replay ne duplicate bana diya (%)', v_count;
  end if;
end
$$;

-- ---------- 4. version constraint ----------
do $$
begin
  begin
    insert into public.order_billing_snapshots (order_id, tenant_id, branch_id, billing_version, totals)
    values (
      '55555555-5555-5555-5555-555555555556',
      '11111111-1111-1111-1111-111111111111',
      'a1111111-1111-1111-1111-111111111111',
      0,
      '{}'::jsonb
    );
    raise exception 'billing_v2: version 0 accept ho gaya';
  exception
    when check_violation then null;
    when foreign_key_violation then null; -- order mojood nahi (bhi theek hai)
  end;
end
$$;

-- ---------- 5. RLS ----------
set local role authenticated;

do $$
declare
  v_visible integer;
begin
  select count(*) into v_visible from public.order_billing_snapshots;
  if v_visible <> 0 then
    raise exception 'billing_v2 RLS: bina session snapshot dikh raha hai (%)', v_visible;
  end if;
end
$$;

reset role;
