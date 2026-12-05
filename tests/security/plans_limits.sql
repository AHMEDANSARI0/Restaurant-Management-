-- Phase 47.1 — plans, limits, enforcement aur read-only guard.

do $$
declare
  v_tenant uuid := '99999999-1111-1111-1111-111111111111';
  v_other uuid := '99999999-2222-2222-2222-222222222222';
  v_branch uuid;
  v_json jsonb;
  v_int integer;
  v_blocked boolean;
begin
  -- apna alag tenant (seed tenant ko chhedna nahi)
  insert into public.tenants (id, slug, name, status, is_demo)
  values (v_tenant, 'plan-demo', 'Plan Demo', 'active', true)
  on conflict do nothing;

  insert into public.tenants (id, slug, name, status)
  values (v_other, 'plan-nosub', 'Plan No Sub', 'active')
  on conflict do nothing;

  insert into public.branches (id, tenant_id, name, timezone, business_day_cutoff)
  values ('c9999999-1111-1111-1111-111111111111', v_tenant, 'Main', 'Asia/Karachi', '05:00')
  on conflict do nothing;
  v_branch := 'c9999999-1111-1111-1111-111111111111';

  -- ---------- 1. plans ke limits mojood ----------
  if not exists (select 1 from public.plans where code = 'trial' and max_branches = 1) then
    raise exception 'trial plan ke limits set nahi hue';
  end if;
  if not exists (select 1 from public.plans where code = 'pro' and max_staff = 200) then
    raise exception 'pro plan ke limits ghalat';
  end if;

  v_json := public.plan_list();
  if jsonb_typeof(v_json) <> 'array' or jsonb_array_length(v_json) < 3 then
    raise exception 'plan_list array (3+) nahi di: %', v_json;
  end if;

  -- ---------- 2. bina subscription: koi rok nahi ----------
  v_json := public.tenant_plan(v_other);
  if (v_json ->> 'has_subscription')::boolean then
    raise exception 'bina subscription tenant ke paas plan qism ka jawab aya';
  end if;
  v_json := public.plan_check(v_other, 'branches', 1);
  if not (v_json ->> 'allowed')::boolean or v_json ->> 'reason' <> 'no_subscription' then
    raise exception 'bina subscription check ghalat: %', v_json;
  end if;

  -- plan_usage counts chalti hain
  v_json := public.plan_usage(v_tenant);
  if (v_json ->> 'branches')::int <> 1 then
    raise exception 'usage branches 1 hona chahiye: %', v_json;
  end if;

  -- ---------- 3. trial assign ----------
  v_json := public.plan_assign(jsonb_build_object(
    'tenant_id', v_tenant, 'plan_code', 'trial', 'status', 'trial', 'note', 'test trial'
  ));
  if v_json ->> 'status' <> 'trial' or v_json ->> 'plan_code' <> 'trial' then
    raise exception 'trial assign ghalat: %', v_json;
  end if;
  if (v_json ->> 'read_only')::boolean then
    raise exception 'naya trial read-only nahi hona chahiye';
  end if;
  if (v_json ->> 'days_left')::int < 13 then
    raise exception 'trial ke din ghalat: %', v_json;
  end if;

  -- ---------- 4. branch limit (trial = 1) ----------
  begin
    insert into public.branches (tenant_id, name, timezone, business_day_cutoff)
    values (v_tenant, 'Second', 'Asia/Karachi', '05:00');
    raise exception 'plan limit ke bawajood doosri branch ban gayi';
  exception
    when sqlstate 'P0010' then null;
  end;

  -- pro plan par dobara koshish = qabool
  v_json := public.plan_assign(jsonb_build_object('tenant_id', v_tenant, 'plan_code', 'pro', 'status', 'active'));
  if (v_json -> 'limits' ->> 'branches')::int <> 20 then
    raise exception 'pro par branches limit 20 nahi: %', v_json;
  end if;
  insert into public.branches (tenant_id, name, timezone, business_day_cutoff)
  values (v_tenant, 'Second', 'Asia/Karachi', '05:00');

  select count(*) into v_int from public.branches where tenant_id = v_tenant;
  if v_int <> 2 then
    raise exception 'pro par doosri branch nahi bani';
  end if;

  -- ---------- 5. plan_check numbers ----------
  v_json := public.plan_check(v_tenant, 'branches', 1);
  if (v_json ->> 'limit')::int <> 20 or (v_json ->> 'used')::int <> 2 then
    raise exception 'plan_check branches ghalat: %', v_json;
  end if;
  if (v_json ->> 'remaining')::int <> 18 then
    raise exception 'remaining ghalat: %', v_json;
  end if;

  begin
    perform public.plan_check(v_tenant, 'dinosaurs', 1);
    raise exception 'ghalat limit key qabool ho gayi';
  exception
    when sqlstate '22023' then null;
  end;

  -- ---------- 6. read-only jab subscription suspend ----------
  perform public.plan_assign(jsonb_build_object('tenant_id', v_tenant, 'plan_code', 'pro', 'status', 'suspended'));
  v_json := public.tenant_writable(v_tenant);
  if (v_json ->> 'writable')::boolean then
    raise exception 'suspended tenant writable dikh raha hai';
  end if;

  v_blocked := false;
  begin
    insert into public.orders (
      tenant_id, branch_id, business_date, order_number, client_order_id, idempotency_key,
      order_type, currency, currency_exponent, tax_mode, subtotal_minor, total_minor
    ) values (
      v_tenant, v_branch, current_date, 9001, gen_random_uuid(), 'plans-readonly-1',
      'takeaway', 'PKR', 2, 'exclusive', 1000, 1000
    );
  exception
    when sqlstate 'P0011' then v_blocked := true;
  end;
  if not v_blocked then
    raise exception 'read-only hone ke bawajood order ban gayi';
  end if;

  -- wapas active = order chalti hai
  perform public.plan_assign(jsonb_build_object('tenant_id', v_tenant, 'plan_code', 'pro', 'status', 'active'));
  insert into public.orders (
    tenant_id, branch_id, business_date, order_number, client_order_id, idempotency_key,
    order_type, currency, currency_exponent, tax_mode, subtotal_minor, total_minor
  ) values (
    v_tenant, v_branch, current_date, 9002, gen_random_uuid(), 'plans-readonly-2',
    'takeaway', 'PKR', 2, 'exclusive', 1000, 1000
  );
  if not exists (select 1 from public.orders where tenant_id = v_tenant and order_number = 9002) then
    raise exception 'active plan par order nahi bani';
  end if;

  -- ---------- 7. trial expire + grace ke baad read-only ----------
  update public.subscriptions
     set status = 'trial',
         trial_ends_at = now() - interval '30 days',
         grace_until = null
   where tenant_id = v_tenant;

  v_json := public.tenant_plan(v_tenant);
  if not (v_json ->> 'read_only')::boolean or v_json ->> 'reason' <> 'trial_expired' then
    raise exception 'trial expire par read-only nahi aya: %', v_json;
  end if;

  -- grace ke andar (kal khatam hua trial) = abhi chalega
  update public.subscriptions
     set trial_ends_at = now() - interval '1 day'
   where tenant_id = v_tenant;
  v_json := public.tenant_plan(v_tenant);
  if (v_json ->> 'read_only')::boolean then
    raise exception 'grace ke andar read-only ho gaya';
  end if;

  -- ---------- 8. past_due + grace ----------
  perform public.plan_assign(jsonb_build_object('tenant_id', v_tenant, 'plan_code', 'basic', 'status', 'past_due'));
  v_json := public.tenant_plan(v_tenant);
  if (v_json ->> 'read_only')::boolean then
    raise exception 'past_due par foran read-only nahi hona chahiye (grace 7 din)';
  end if;

  update public.subscriptions set grace_until = now() - interval '1 day' where tenant_id = v_tenant;
  v_json := public.tenant_plan(v_tenant);
  if not (v_json ->> 'read_only')::boolean or v_json ->> 'reason' <> 'past_due' then
    raise exception 'past_due + grace khatam par read-only nahi: %', v_json;
  end if;

  -- ---------- 9. ghalat input mana ----------
  begin
    perform public.plan_assign(jsonb_build_object('tenant_id', v_tenant, 'plan_code', 'platinum'));
    raise exception 'ghair-mojood plan assign ho gaya';
  exception
    when sqlstate 'P0002' then null;
  end;

  begin
    perform public.plan_assign(jsonb_build_object('tenant_id', v_tenant, 'plan_code', 'pro', 'status', 'weird'));
    raise exception 'ghalat status qabool ho gaya';
  exception
    when sqlstate '22023' then null;
  end;

  raise notice 'plans_limits: OK';
end
$$;
