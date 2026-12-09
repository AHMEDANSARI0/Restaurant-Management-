-- kds_live.sql
-- Phase 53 (M4): station routing ka data model, rush flag, audited transitions.
--
-- Sabit karta hai:
--   1. Har dish ka station hota hai; ghalat station DB reject karta hai.
--   2. Station default 'kitchen' hai (purane menu items toote nahi).
--   3. kds_set_priority() flag lagata/hatata hai aur order_status_events mein likhta hai.
--   4. Band (completed/voided) order par rush flag mana hai.
--   5. kds_station_load view sirf asli (non-training) orders ginta hai.
--   6. RLS: bina session kuch nazar nahi aata.

set local role postgres;

-- ---------- fixtures ----------
insert into public.orders (
  id, tenant_id, branch_id, business_date, order_number, client_order_id, idempotency_key,
  order_type, status, currency, currency_exponent, tax_mode, subtotal_minor, total_minor
) values
  ('99999999-9999-9999-9999-999999999901', '11111111-1111-1111-1111-111111111111',
   'a1111111-1111-1111-1111-111111111111', current_date, 8101, gen_random_uuid(),
   'kds-live-1', 'dine_in', 'sent_to_kitchen', 'PKR', 2, 'inclusive', 50000, 50000),
  ('99999999-9999-9999-9999-999999999902', '11111111-1111-1111-1111-111111111111',
   'a1111111-1111-1111-1111-111111111111', current_date, 8102, gen_random_uuid(),
   'kds-live-2', 'dine_in', 'completed', 'PKR', 2, 'inclusive', 20000, 20000)
on conflict do nothing;

-- ---------- 1 + 2. station column ----------
do $$
declare v_station text;
declare v_item uuid;
begin
  select id into v_item from public.menu_items
   where tenant_id = '11111111-1111-1111-1111-111111111111' limit 1;

  select station into v_station from public.menu_items where id = v_item;
  if v_station <> 'kitchen' then
    raise exception 'default station kitchen hona chahiye, mila %', v_station;
  end if;

  update public.menu_items set station = 'grill' where id = v_item;
  if (select station from public.menu_items where id = v_item) <> 'grill' then
    raise exception 'station grill set nahi hua';
  end if;

  begin
    update public.menu_items set station = 'pizza-oven' where id = v_item;
    raise exception 'ghalat station guzar gaya — check constraint kaam nahi kar raha';
  exception when sqlstate '23514' then null;
  end;

  update public.menu_items set station = 'kitchen' where id = v_item;
end $$;

-- ---------- 3. rush flag + event ----------
do $$
begin
  if not public.kds_set_priority('99999999-9999-9999-9999-999999999901', true, null) then
    raise exception 'priority true wapas nahi aaya';
  end if;

  if not (select kds_priority from public.orders where id = '99999999-9999-9999-9999-999999999901') then
    raise exception 'orders.kds_priority set nahi hua';
  end if;

  if not exists (
    select 1 from public.order_status_events
     where order_id = '99999999-9999-9999-9999-999999999901'
       and reason = 'kds_priority_on'
  ) then
    raise exception 'priority_on event nahi likha gaya';
  end if;

  perform public.kds_set_priority('99999999-9999-9999-9999-999999999901', false, null);

  if exists (
    select 1 from public.order_status_events
     where order_id = '99999999-9999-9999-9999-999999999901'
       and reason = 'kds_priority_off'
  ) is not true then
    raise exception 'priority_off event nahi likha gaya';
  end if;
end $$;

-- ---------- 4. band order par flag mana ----------
do $$
begin
  begin
    perform public.kds_set_priority('99999999-9999-9999-9999-999999999902', true, null);
    raise exception 'completed order par flag lag gaya';
  exception when sqlstate '23514' then null;
  end;

  begin
    perform public.kds_set_priority(gen_random_uuid(), true, null);
    raise exception 'ghayab order par flag lag gaya';
  exception when sqlstate 'P0002' then null;
  end;
end $$;

-- ---------- 5. station load view ----------
do $$
declare v_open bigint;
begin
  insert into public.order_items (tenant_id, order_id, line_no, name, unit_price_minor, quantity_milli, gross_minor, total_minor)
  values ('11111111-1111-1111-1111-111111111111', '99999999-9999-9999-9999-999999999901', 1, 'Karahi', 50000, 1000, 50000, 50000);

  select coalesce(sum(open_lines), 0) into v_open
    from public.kds_station_load
   where tenant_id = '11111111-1111-1111-1111-111111111111';

  if v_open <> 1 then
    raise exception 'station load view ne % lines gin lin, 1 chahiye', v_open;
  end if;
end $$;

-- ---------- 6. RLS ----------
do $$
declare v_count integer;
begin
  set local role authenticated;
  perform set_config('request.jwt.claims', '{"role":"authenticated"}', true);

  select count(*) into v_count from public.kds_station_load;
  if v_count <> 0 then
    raise exception 'bina session station load % rows dikha raha hai', v_count;
  end if;

  reset role;
end $$;
