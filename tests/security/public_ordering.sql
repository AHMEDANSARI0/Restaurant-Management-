-- Public QR menu aur guest ordering.
-- Run order: setup.sql -> 0001 .. 0010 -> this file.

grant select, insert, update, delete on all tables in schema public to authenticated, anon;
grant execute on all functions in schema public to authenticated, anon;

create or replace function pg_temp.public_payload(
  p_token uuid,
  p_phone text default '03001234567',
  p_name text default 'Ali',
  p_type text default 'takeaway',
  p_total bigint default 30000
) returns jsonb
language sql
as $$
  select jsonb_build_object(
    'public_token', p_token,
    'business_date', current_date,
    'client_order_id', gen_random_uuid(),
    'idempotency_key', 'qr-' || gen_random_uuid(),
    'order_type', p_type,
    'customer_name', p_name,
    'customer_phone', p_phone,
    'table_label', 'T-4',
    'currency', 'PKR',
    'currency_exponent', 2,
    'tax_mode', 'inclusive',
    'subtotal_minor', p_total,
    'tax_minor', 0,
    'total_minor', p_total,
    'lines', jsonb_build_array(
      jsonb_build_object(
        'menu_item_id', 'cc000000-0000-0000-0000-000000000001',
        'name', 'Chicken Biryani',
        'unit_price_minor', p_total,
        'quantity_milli', 1000,
        'gross_minor', p_total,
        'tax_rate_id', 'c1000000-0000-0000-0000-000000000001',
        'tax_name', 'GST 16%',
        'tax_rate_bps', 1600,
        'tax_inclusive', true,
        'tax_minor', 0,
        'total_minor', p_total
      )
    )
  );
$$;

grant execute on function pg_temp.public_payload(uuid, text, text, text, bigint) to authenticated, anon;

-- 1. Branch token se tenant/branch/cuurency resolve hoti hai
do $$
declare
  r record;
begin
  select * into r from public.branch_by_public_token(
    (select public_token from public.branches where id = 'a1111111-1111-1111-1111-111111111111')
  );

  if r.tenant_id is null then raise exception 'token should resolve a tenant'; end if;
  if r.currency <> 'PKR' then raise exception 'currency should come from settings, got %', r.currency; end if;
  if not r.online_ordering_enabled then raise exception 'demo branch should have online ordering on'; end if;
end $$;

-- 2. Galat token par koi branch nahi milti
do $$
declare
  v_count int;
begin
  select count(*) into v_count from public.branch_by_public_token(gen_random_uuid());
  if v_count <> 0 then raise exception 'unknown token must not resolve'; end if;
end $$;

-- 3. Guest order ban jata hai, source = qr aur public token milta hai
do $$
declare
  tok uuid;
  r record;
  o record;
begin
  select public_token into tok from public.branches
  where tenant_id = '11111111-1111-1111-1111-111111111111' and id = 'a1111111-1111-1111-1111-111111111111' limit 1;

  select * into r from public.create_public_order(pg_temp.public_payload(tok));

  if r.order_number is null then raise exception 'order number missing'; end if;
  if r.public_token is null then raise exception 'public order token missing'; end if;

  select source, customer_phone, customer_name, table_label into o
  from public.orders where id = r.order_id;

  if o.source <> 'qr' then raise exception 'source should be qr, got %', o.source; end if;
  if o.customer_phone <> '03001234567' then raise exception 'phone must be stored'; end if;
  if o.table_label <> 'T-4' then raise exception 'table label must be stored'; end if;
end $$;

-- 4. Phone aur naam lazmi hain
do $$
declare
  tok uuid;
begin
  select public_token into tok from public.branches
  where tenant_id = '11111111-1111-1111-1111-111111111111' and id = 'a1111111-1111-1111-1111-111111111111' limit 1;

  begin
    perform public.create_public_order(pg_temp.public_payload(tok, '123'));
    raise exception 'short phone should fail';
  exception when others then
    if sqlerrm not like '%phone number is required%' then raise; end if;
  end;

  begin
    perform public.create_public_order(pg_temp.public_payload(tok, '03001234567', ''));
    raise exception 'empty name should fail';
  exception when others then
    if sqlerrm not like '%name is required%' then raise; end if;
  end;
end $$;

-- 5. Online ordering off ho to order reject
do $$
declare
  tok uuid;
begin
  select public_token into tok from public.branches
  where tenant_id = '11111111-1111-1111-1111-111111111111' and id = 'a1111111-1111-1111-1111-111111111111' limit 1;

  update public.branches set online_ordering_enabled = false
  where public_token = tok;

  begin
    perform public.create_public_order(pg_temp.public_payload(tok));
    raise exception 'disabled ordering should fail';
  exception when others then
    if sqlerrm not like '%turned off%' then raise; end if;
  end;

  update public.branches set online_ordering_enabled = true
  where public_token = tok;
end $$;

-- 6. Inactive branch ka link kaam nahi karta
do $$
declare
  tok uuid;
begin
  select public_token into tok from public.branches
  where tenant_id = '11111111-1111-1111-1111-111111111111' and id = 'a1111111-1111-1111-1111-111111111111' limit 1;

  update public.branches set is_active = false where public_token = tok;

  begin
    perform public.create_public_order(pg_temp.public_payload(tok));
    raise exception 'inactive branch should fail';
  exception when others then
    if sqlerrm not like '%invalid or inactive%' then raise; end if;
  end;

  update public.branches set is_active = true where public_token = tok;
end $$;

-- 7. Unknown order type reject
do $$
declare
  tok uuid;
begin
  select public_token into tok from public.branches
  where tenant_id = '11111111-1111-1111-1111-111111111111' and id = 'a1111111-1111-1111-1111-111111111111' limit 1;

  begin
    perform public.create_public_order(pg_temp.public_payload(tok, '03001234567', 'Ali', 'teleport'));
    raise exception 'unknown order type should fail';
  exception when others then
    if sqlerrm not like '%unknown order type%' then raise; end if;
  end;
end $$;

-- 8. Status page sirf apna order dikhata hai
do $$
declare
  tok uuid;
  r record;
  j jsonb;
begin
  select public_token into tok from public.branches
  where tenant_id = '11111111-1111-1111-1111-111111111111' and id = 'a1111111-1111-1111-1111-111111111111' limit 1;

  select * into r from public.create_public_order(pg_temp.public_payload(tok, '03009998888', 'Sara'));

  j := public.public_order_status(r.public_token);

  if j is null then raise exception 'status must be available for the order token'; end if;
  if (j ->> 'order_number')::bigint <> r.order_number then raise exception 'wrong order in status'; end if;
  if jsonb_array_length(j -> 'items') < 1 then raise exception 'status must list items'; end if;
  if public.public_order_status(gen_random_uuid()) is not null then
    raise exception 'random token must not return an order';
  end if;
end $$;

-- 10. Abuse log: attempts count hote hain
do $$
declare
  v_tenant uuid := '11111111-1111-1111-1111-111111111111';
  v_branch uuid;
  v_before int;
  v_after int;
begin
  select id into v_branch from public.branches
  where tenant_id = v_tenant and id = 'a1111111-1111-1111-1111-111111111111';

  select public.public_order_count_recent(v_tenant, 'hash-a') into v_before;

  perform public.log_public_order_attempt(v_tenant, v_branch, 'hash-a', 'rejected', 'rate_limited');
  perform public.log_public_order_attempt(v_tenant, v_branch, 'hash-a', 'created', null);

  select public.public_order_count_recent(v_tenant, 'hash-a') into v_after;

  if v_after <> v_before + 2 then
    raise exception 'attempts should be counted, before % after %', v_before, v_after;
  end if;

  if public.public_order_count_recent(v_tenant, 'hash-b') > 0 then
    raise exception 'other ip hash must not be counted';
  end if;
end $$;

-- 11. Attempts delete nahi ho sakte
do $$
declare
  v_id uuid;
begin
  select id into v_id from public.public_order_attempts limit 1;
  if v_id is null then raise exception 'expected an attempt row'; end if;

  delete from public.public_order_attempts where id = v_id;

  if not exists (select 1 from public.public_order_attempts where id = v_id) then
    raise exception 'attempt rows must not be deletable';
  end if;
end $$;

-- 12. Har public order ka apna token hota hai (duplicate nahi)
do $$
declare
  tok uuid;
  a record;
  b record;
begin
  select public_token into tok from public.branches
  where tenant_id = '11111111-1111-1111-1111-111111111111' and id = 'a1111111-1111-1111-1111-111111111111' limit 1;

  select * into a from public.create_public_order(pg_temp.public_payload(tok, '03001112222', 'A'));
  select * into b from public.create_public_order(pg_temp.public_payload(tok, '03001112223', 'B'));

  if a.public_token = b.public_token then
    raise exception 'each order needs its own public token';
  end if;

  if (public.public_order_status(a.public_token) ->> 'order_number')::bigint = b.order_number then
    raise exception 'tokens must map to their own orders';
  end if;
end $$;

-- 13. Band business day par public order reject (state badalta hai, is liye sabse aakhir)
do $$
declare
  tok uuid;
  v_branch uuid;
  v_tenant uuid := '11111111-1111-1111-1111-111111111111';
begin
  select public_token, id into tok, v_branch from public.branches
  where tenant_id = v_tenant and id = 'a1111111-1111-1111-1111-111111111111';

  perform public.close_business_day(
    v_tenant, v_branch, current_date, 0, 0, null, 'closing for the test'
  );

  begin
    perform public.create_public_order(pg_temp.public_payload(tok));
    raise exception 'closed day should reject public orders';
  exception when others then
    if sqlerrm not like '%closed%' then raise; end if;
  end;

  -- day_closes immutable hai (delete rule), is liye ye test sabse aakhir mein chalta hai.
end $$;
