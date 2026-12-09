-- pos_completion.sql
-- Phase 52 (M3): kitchen rounds, edit-after-send, clear-order rules, training split.
--
-- Sabit karta hai:
--   1. Round bhejne par lines par sent_at/sent_round lagta hai aur sent_rounds barhta hai.
--   2. Wahi line dobara bhejna 23505 deta hai (double send nahi).
--   3. Khaali list 22023, doosri draft ki line 23514.
--   4. Bheji hui line void ho sakti hai magar us ke baghair "clear" usay nahi hatata.
--   5. Clear bina wajah ke mana (22023); wajah ke sath bina bheji lines hatt ti hain.
--   6. Training order orders_sale view mein nahi aata.
--   7. Send/clear ka poora safar events mein likha jata hai.

set local role postgres;

-- ---------- fixtures ----------
insert into public.order_drafts (id, tenant_id, branch_id, order_type, device_id)
values
  ('77777777-7777-7777-7777-777777770801', '11111111-1111-1111-1111-111111111111',
   'a1111111-1111-1111-1111-111111111111', 'dine_in', 'device-A'),
  ('77777777-7777-7777-7777-777777770802', '11111111-1111-1111-1111-111111111111',
   'a1111111-1111-1111-1111-111111111111', 'takeaway', 'device-B')
on conflict do nothing;

insert into public.order_draft_lines (id, draft_id, tenant_id, seq, name, unit_price_minor, quantity_milli, course)
values
  ('88888888-8888-8888-8888-888888880801', '77777777-7777-7777-7777-777777770801',
   '11111111-1111-1111-1111-111111111111', 1, 'Chicken Karahi', 120000, 1000, 1),
  ('88888888-8888-8888-8888-888888880802', '77777777-7777-7777-7777-777777770801',
   '11111111-1111-1111-1111-111111111111', 2, 'Garlic Naan', 8000, 2000, 2),
  ('88888888-8888-8888-8888-888888880803', '77777777-7777-7777-7777-777777770802',
   '11111111-1111-1111-1111-111111111111', 1, 'Chai', 5000, 1000, 1)
on conflict do nothing;

-- ---------- 1. round send ----------
do $$
declare r integer;
begin
  r := public.draft_send_round(
    '77777777-7777-7777-7777-777777770801',
    array['88888888-8888-8888-8888-888888880801']::uuid[]
  );
  if r <> 1 then raise exception 'pehla round 1 hona chahiye, mila %', r; end if;

  if not exists (
    select 1 from public.order_draft_lines
     where id = '88888888-8888-8888-8888-888888880801'
       and sent_round = 1 and sent_at is not null
  ) then
    raise exception 'line par sent_round/sent_at nahi laga';
  end if;

  if (select sent_rounds from public.order_drafts where id = '77777777-7777-7777-7777-777777770801') <> 1 then
    raise exception 'draft.sent_rounds barhna chahiye';
  end if;

  if not exists (
    select 1 from public.order_line_events
     where line_id = '88888888-8888-8888-8888-888888880801'
       and event = 'sent_to_kitchen'
       and payload ->> 'round' = '1'
  ) then
    raise exception 'sent_to_kitchen event nahi likha gaya';
  end if;
end $$;

-- doosra round: nayi line
do $$
declare r integer;
begin
  r := public.draft_send_round(
    '77777777-7777-7777-7777-777777770801',
    array['88888888-8888-8888-8888-888888880802']::uuid[]
  );
  if r <> 2 then raise exception 'doosra round 2 hona chahiye, mila %', r; end if;
end $$;

-- ---------- 2. double send mana ----------
do $$
begin
  begin
    perform public.draft_send_round(
      '77777777-7777-7777-7777-777777770801',
      array['88888888-8888-8888-8888-888888880801']::uuid[]
    );
    raise exception 'double send guzar gaya — nahi hona chahiye tha';
  exception when sqlstate '23505' then null;
  end;
end $$;

-- ---------- 3. khaali list + doosri draft ki line ----------
do $$
begin
  begin
    perform public.draft_send_round('77777777-7777-7777-7777-777777770801', array[]::uuid[]);
    raise exception 'khaali list guzar gayi';
  exception when sqlstate '22023' then null;
  end;

  begin
    perform public.draft_send_round(
      '77777777-7777-7777-7777-777777770801',
      array['88888888-8888-8888-8888-888888880803']::uuid[]
    );
    raise exception 'doosri draft ki line bhej di gayi';
  exception when sqlstate '23514' then null;
  end;
end $$;

-- ---------- 4. bheji hui line par clear rukta hai ----------
do $$
declare res jsonb;
begin
  res := public.draft_clear_order(
    '77777777-7777-7777-7777-777777770801',
    'customer chala gaya'
  );

  if (res ->> 'blocked')::int <> 2 then
    raise exception 'bheji hui 2 lines block honi chahiye, mila %', res ->> 'blocked';
  end if;

  if (res ->> 'removed')::int <> 0 then
    raise exception 'kuch bhi nahi hatna chahiye tha, mila %', res ->> 'removed';
  end if;

  if (select status from public.order_draft_lines
       where id = '88888888-8888-8888-8888-888888880801') <> 'active' then
    raise exception 'kitchen bheji line clear se void ho gayi — yeh galat hai';
  end if;
end $$;

-- ---------- 5. bina bheji line clear hoti hai, bina wajah ke nahi ----------
do $$
declare res jsonb;
begin
  insert into public.order_draft_lines (id, draft_id, tenant_id, seq, name, unit_price_minor, quantity_milli)
  values ('88888888-8888-8888-8888-888888880804', '77777777-7777-7777-7777-777777770801',
          '11111111-1111-1111-1111-111111111111', 3, 'Raita', 6000, 1000);

  begin
    perform public.draft_clear_order('77777777-7777-7777-7777-777777770801', 'ok');
    raise exception 'chhoti wajah guzar gayi';
  exception when sqlstate '22023' then null;
  end;

  res := public.draft_clear_order('77777777-7777-7777-7777-777777770801', 'galat order');

  if (res ->> 'removed')::int <> 1 then
    raise exception 'ek line hatni chahiye thi, mila %', res ->> 'removed';
  end if;

  if (select status from public.order_draft_lines
       where id = '88888888-8888-8888-8888-888888880804') <> 'voided' then
    raise exception 'bina bheji line void honi chahiye thi';
  end if;

  if (select cleared_at from public.order_drafts
       where id = '77777777-7777-7777-7777-777777770801') is null then
    raise exception 'clear trail (cleared_at) set nahi hua';
  end if;
end $$;

-- ---------- 6. training order sale view mein nahi ----------
do $$
declare v_count integer;
begin
  insert into public.orders (
    tenant_id, branch_id, business_date, order_number, client_order_id, idempotency_key,
    order_type, currency, currency_exponent, tax_mode, subtotal_minor, total_minor,
    is_training
  ) values (
    '11111111-1111-1111-1111-111111111111', 'a1111111-1111-1111-1111-111111111111',
    current_date, 9001, gen_random_uuid(), 'training-fixture-' || gen_random_uuid()::text,
    'takeaway', 'PKR', 2, 'inclusive', 10000, 10000, true
  );

  select count(*) into v_count from public.orders_sale where is_training = true;
  if v_count <> 0 then raise exception 'training order sale view mein aa gaya'; end if;

  select count(*) into v_count
    from public.orders where is_training = true and idempotency_key like 'training-fixture-%';
  if v_count <> 1 then raise exception 'training order asli table mein nahi mila'; end if;
end $$;

-- ---------- 7. safar events mein ----------
do $$
declare v_sent integer;
declare v_cleared integer;
begin
  select count(*) into v_sent from public.order_line_events
   where draft_id = '77777777-7777-7777-7777-777777770801' and event = 'sent_to_kitchen';
  if v_sent <> 2 then raise exception 'do sent events chahiye, mile %', v_sent; end if;

  select count(*) into v_cleared from public.order_line_events
   where draft_id = '77777777-7777-7777-7777-777777770801'
     and event = 'line_removed' and payload ->> 'via' = 'clear_order';
  if v_cleared <> 1 then raise exception 'clear ka line_removed event nahi mila'; end if;
end $$;
