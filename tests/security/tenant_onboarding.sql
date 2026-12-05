-- Phase 47.4 — onboarding checklist (asli data se) + platform health.

do $$
declare
  v_tenant uuid := '99999999-7777-7777-7777-777777777777';
  v_branch uuid := '99999999-8888-8888-8888-888888888888';
  v_cat uuid := '99999999-9999-9999-9999-999999999999';
  v_json jsonb;
  v_steps jsonb;
  i integer;
begin
  insert into public.tenants (id, slug, name, status)
  values (v_tenant, 'onboard-demo', 'Onboard Demo', 'active')
  on conflict do nothing;

  insert into public.branches (id, tenant_id, name)
  values (v_branch, v_tenant, 'Main')
  on conflict do nothing;

  -- shuru mein score 0 nahi — branch to hai (1/6 = 16%)
  v_json := public.tenant_onboarding(jsonb_build_object('tenant_id', v_tenant));
  if (v_json ->> 'score')::int <> 16 then
    raise exception 'shuru ka score 16 nahi: %', v_json ->> 'score';
  end if;
  if v_json ->> 'next_step' <> 'menu' then
    raise exception 'agla step menu nahi: %', v_json ->> 'next_step';
  end if;
  if (v_json ->> 'dismissed')::boolean then
    raise exception 'shuru mein dismissed true hai';
  end if;

  -- 10 menu items + 4 tables + 2 staff
  insert into public.menu_categories (id, tenant_id, name)
  values (v_cat, v_tenant, 'Khaana')
  on conflict do nothing;

  for i in 1..10 loop
    insert into public.menu_items (tenant_id, category_id, name, base_price_minor)
    values (v_tenant, v_cat, 'Item ' || i, 10000);
  end loop;

  for i in 1..4 loop
    insert into public.dining_tables (tenant_id, branch_id, code)
    values (v_tenant, v_branch, 'T' || i);
  end loop;

  insert into public.profiles (tenant_id, role, full_name, is_active)
  values (v_tenant, 'manager', 'Manager One', true),
         (v_tenant, 'waiter', 'Waiter One', true);

  v_json := public.tenant_onboarding(jsonb_build_object('tenant_id', v_tenant));
  v_steps := v_json -> 'steps';
  if (v_json ->> 'score')::int <> 66 then
    raise exception 'score 66 nahi: %', v_json;
  end if;
  if v_json ->> 'next_step' <> 'first_order' then
    raise exception 'agla step first_order nahi: %', v_json ->> 'next_step';
  end if;
  if (select count(*) from jsonb_array_elements(v_steps) e where (e ->> 'done')::boolean) <> 4 then
    raise exception 'done steps 4 nahi: %', v_steps;
  end if;

  -- dismiss
  v_json := public.onboarding_dismiss(jsonb_build_object('tenant_id', v_tenant));
  if not (v_json ->> 'dismissed')::boolean then
    raise exception 'dismiss kaam nahi kiya';
  end if;
  v_json := public.tenant_onboarding(jsonb_build_object('tenant_id', v_tenant));
  if not (v_json ->> 'dismissed')::boolean or v_json ->> 'done_at' is null then
    raise exception 'dismissed/done_at theek nahi: %', v_json;
  end if;

  -- khaali tenant_id par saaf error
  begin
    perform public.tenant_onboarding('{}'::jsonb);
    raise exception 'khaali tenant_id qabool ho gaya';
  exception
    when sqlstate '22023' then null;
  end;

  -- ---------- platform health ----------
  v_json := public.platform_health('{}'::jsonb);
  if jsonb_array_length(v_json) < 1 then
    raise exception 'health list khaali';
  end if;
  if not exists (
    select 1 from jsonb_array_elements(v_json) e where e ->> 'tenant_id' = v_tenant::text
  ) then
    raise exception 'naya tenant health list mein nahi';
  end if;

  -- jo tenant naya hai (7 din se purana nahi) aur order nahi -> 'new'
  if (select e ->> 'risk' from jsonb_array_elements(v_json) e where e ->> 'tenant_id' = v_tenant::text) <> 'new' then
    raise exception 'naye tenant ka risk new nahi';
  end if;

  -- only_risk filter
  v_json := public.platform_health(jsonb_build_object('only_risk', true));
  if exists (
    select 1 from jsonb_array_elements(v_json) e
    where (e ->> 'days_silent') is not null and (e ->> 'days_silent')::int < 7
  ) then
    raise exception 'only_risk mein 7 din se kam silent tenant aa gaya';
  end if;

  -- demo tenant list mein nahi aata
  if exists (
    select 1 from jsonb_array_elements(public.platform_health('{}'::jsonb)) e where e ->> 'slug' = 'demo'
  ) then
    raise exception 'demo tenant health list mein aa gaya';
  end if;

  raise notice 'tenant_onboarding: OK';
end
$$;
