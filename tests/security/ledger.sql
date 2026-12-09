-- ledger.sql
-- Phase 54 (M5a): double-entry journal — balance, append-only, idempotency, trial balance.
--
-- Sabit karta hai:
--   1. Chart of accounts tenant ke hisaab se alag hai (code unique per tenant).
--   2. Balanced entry post hoti hai (debit = credit).
--   3. Unbalanced entry DB level par reject (23514).
--   4. Wahi source_id dobara → purani entry (double posting nahi).
--   5. Anjaan account code → P0002.
--   6. Journal append-only: UPDATE/DELETE par 23514.
--   7. Trial balance debit = credit (aur balance zero).
--   8. RLS: bina session kuch nazar nahi.

set local role postgres;

insert into public.ledger_accounts (tenant_id, code, name, kind) values
  ('11111111-1111-1111-1111-111111111111', '1000', 'Cash in drawer', 'asset'),
  ('11111111-1111-1111-1111-111111111111', '4000', 'Sales', 'income'),
  ('11111111-1111-1111-1111-111111111111', '2100', 'Tax payable', 'liability')
on conflict (tenant_id, code) do nothing;

-- ---------- 1. balanced entry ----------
do $$
declare res jsonb;
declare v_entry uuid;
declare v_debit bigint;
declare v_credit bigint;
begin
  res := public.post_journal(jsonb_build_object(
    'tenant_id', '11111111-1111-1111-1111-111111111111',
    'entry_date', current_date,
    'source', 'sale',
    'source_id', 'order-1',
    'memo', 'Karahi + naan',
    'lines', jsonb_build_array(
      jsonb_build_object('code', '1000', 'debit_minor', 116000),
      jsonb_build_object('code', '4000', 'credit_minor', 100000),
      jsonb_build_object('code', '2100', 'credit_minor', 16000)
    )
  ));

  if (res ->> 'created')::boolean is not true then
    raise exception 'pehli dafa entry create honi chahiye thi';
  end if;

  v_entry := (res ->> 'entry_id')::uuid;

  select coalesce(sum(debit_minor), 0), coalesce(sum(credit_minor), 0)
    into v_debit, v_credit
    from public.journal_lines where entry_id = v_entry;

  if v_debit <> 116000 or v_credit <> 116000 then
    raise exception 'lines ghalat (debit %, credit %)', v_debit, v_credit;
  end if;
end $$;

-- ---------- 2. unbalanced reject ----------
do $$
begin
  begin
    perform public.post_journal(jsonb_build_object(
      'tenant_id', '11111111-1111-1111-1111-111111111111',
      'entry_date', current_date,
      'source', 'sale',
      'source_id', 'order-bad',
      'lines', jsonb_build_array(
        jsonb_build_object('code', '1000', 'debit_minor', 5000),
        jsonb_build_object('code', '4000', 'credit_minor', 4000)
      )
    ));
    raise exception 'unbalanced entry guzar gayi';
  exception when sqlstate '23514' then null;
  end;
end $$;

-- ---------- 3. idempotency ----------
do $$
declare first_id uuid;
declare second_id uuid;
declare v_count integer;
begin
  first_id := (public.post_journal(jsonb_build_object(
    'tenant_id', '11111111-1111-1111-1111-111111111111',
    'entry_date', current_date, 'source', 'sale', 'source_id', 'order-1',
    'lines', jsonb_build_array(
      jsonb_build_object('code', '1000', 'debit_minor', 116000),
      jsonb_build_object('code', '4000', 'credit_minor', 100000),
      jsonb_build_object('code', '2100', 'credit_minor', 16000)
    )
  )) ->> 'entry_id')::uuid;

  second_id := (public.post_journal(jsonb_build_object(
    'tenant_id', '11111111-1111-1111-1111-111111111111',
    'entry_date', current_date, 'source', 'sale', 'source_id', 'order-1',
    'lines', jsonb_build_array(
      jsonb_build_object('code', '1000', 'debit_minor', 116000),
      jsonb_build_object('code', '4000', 'credit_minor', 100000),
      jsonb_build_object('code', '2100', 'credit_minor', 16000)
    )
  )) ->> 'entry_id')::uuid;

  if first_id <> second_id then
    raise exception 'wahi source_id dobara post ho gayi (double posting)';
  end if;

  select count(*) into v_count from public.journal_entries where source_id = 'order-1';
  if v_count <> 1 then
    raise exception 'order-1 ki % entries hain, 1 honi chahiye', v_count;
  end if;
end $$;

-- ---------- 4. anjaan account ----------
do $$
begin
  begin
    perform public.post_journal(jsonb_build_object(
      'tenant_id', '11111111-1111-1111-1111-111111111111',
      'entry_date', current_date, 'source', 'correction', 'source_id', 'x-1',
      'lines', jsonb_build_array(
        jsonb_build_object('code', '9999', 'debit_minor', 100),
        jsonb_build_object('code', '4000', 'credit_minor', 100)
      )
    ));
    raise exception 'anjaan account guzar gaya';
  exception when sqlstate 'P0002' then null;
  end;
end $$;

-- ---------- 5. append-only ----------
do $$
declare v_entry uuid;
begin
  select id into v_entry from public.journal_entries where source_id = 'order-1' limit 1;

  begin
    update public.journal_entries set memo = 'chhed' where id = v_entry;
    raise exception 'journal entry update ho gayi — append-only toot gaya';
  exception when sqlstate '23514' then null;
  end;

  begin
    delete from public.journal_lines where entry_id = v_entry;
    raise exception 'journal line delete ho gayi — append-only toot gaya';
  exception when sqlstate '23514' then null;
  end;
end $$;

-- ---------- 6. trial balance ----------
do $$
declare v_debit bigint;
declare v_credit bigint;
declare v_sales bigint;
begin
  select coalesce(sum(debit_minor), 0), coalesce(sum(credit_minor), 0)
    into v_debit, v_credit
    from public.ledger_trial_balance('11111111-1111-1111-1111-111111111111', null, null);

  if v_debit <> v_credit then
    raise exception 'trial balance mein farq hai (% vs %)', v_debit, v_credit;
  end if;

  select credit_minor into v_sales
    from public.ledger_trial_balance('11111111-1111-1111-1111-111111111111', null, null)
   where code = '4000';

  if v_sales <> 100000 then
    raise exception 'sales account % hai, 100000 chahiye', v_sales;
  end if;
end $$;

-- ---------- 7. RLS ----------
do $$
declare v_count integer;
begin
  set local role authenticated;
  perform set_config('request.jwt.claims', '{"role":"authenticated"}', true);

  select count(*) into v_count from public.journal_entries;
  if v_count <> 0 then
    raise exception 'bina session % entries dikhin', v_count;
  end if;

  reset role;
end $$;
