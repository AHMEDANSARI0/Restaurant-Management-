-- ============================================================
--  0044_tenant_onboarding.sql
--  Phase 47.4 — naya tenant pehle hafte mein kya kare (onboarding) aur
--  platform ko kis tenant ki khabar lena chahiye (health).
--
--  Masla: signup ke baad owner ko pata nahi hota ke kya karna hai, aur
--  platform admin ko pata nahi hota ke kaun tenant "mar raha hai"
--  (30 din se koi order nahi) — us se churn pakarna mushkil hai.
--
--  Sab kuch maujooda data se nikalta hai — koi naya "progress" table nahi,
--  is liye checklist kabhi jhoot nahi bolti. Sirf `onboarding_done_at`
--  column hai (owner "bas, ho gaya" keh de to wizard band).
-- ============================================================

alter table public.tenants
  add column if not exists onboarding_done_at timestamptz;

-- ---------- 1. onboarding checklist (asli data se) ----------
create or replace function public.tenant_onboarding(p jsonb)
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_tenant uuid := coalesce(nullif(btrim(coalesce(p ->> 'tenant_id', '')), '')::uuid, public.auth_tenant_id());
  v_menu integer;
  v_tables integer;
  v_staff integer;
  v_orders integer;
  v_branch integer;
  v_done timestamptz;
  v_steps jsonb;
  v_score integer := 0;
begin
  if v_tenant is null then
    raise exception 'tenant_id zaroori hai' using errcode = '22023';
  end if;

  select count(*) into v_menu from public.menu_items where tenant_id = v_tenant and is_active;
  select count(*) into v_tables from public.dining_tables where tenant_id = v_tenant and is_active;
  select count(*) into v_staff from public.profiles
    where tenant_id = v_tenant and is_active and role in ('manager', 'cashier', 'waiter', 'kitchen', 'rider');
  select count(*) into v_orders from public.orders where tenant_id = v_tenant;
  select count(*) into v_branch from public.branches where tenant_id = v_tenant;
  select onboarding_done_at into v_done from public.tenants where id = v_tenant;

  v_steps := jsonb_build_array(
    jsonb_build_object('key', 'branch', 'done', v_branch > 0),
    jsonb_build_object('key', 'menu', 'done', v_menu >= 10),
    jsonb_build_object('key', 'tables', 'done', v_tables >= 4),
    jsonb_build_object('key', 'staff', 'done', v_staff >= 2),
    jsonb_build_object('key', 'first_order', 'done', v_orders > 0),
    jsonb_build_object('key', 'reports', 'done', v_orders >= 5)
  );

  select count(*) into v_score from jsonb_array_elements(v_steps) e where (e ->> 'done')::boolean;
  v_score := (v_score * 100) / jsonb_array_length(v_steps);

  return jsonb_build_object(
    'tenant_id', v_tenant,
    'score', v_score,
    'steps', v_steps,
    'next_step', (
      select e ->> 'key' from jsonb_array_elements(v_steps) e where not (e ->> 'done')::boolean limit 1
    ),
    'menu_items', v_menu,
    'tables', v_tables,
    'staff', v_staff,
    'orders', v_orders,
    'dismissed', v_done is not null,
    'done_at', v_done
  );
end
$$;

create or replace function public.onboarding_dismiss(p jsonb)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_tenant uuid := coalesce(nullif(btrim(coalesce(p ->> 'tenant_id', '')), '')::uuid, public.auth_tenant_id());
begin
  if v_tenant is null then
    raise exception 'tenant_id zaroori hai' using errcode = '22023';
  end if;

  update public.tenants set onboarding_done_at = now(), updated_at = now() where id = v_tenant;
  return jsonb_build_object('tenant_id', v_tenant, 'dismissed', true);
end
$$;

-- ---------- 2. tenant health (score + silent days) ----------
-- Platform ka sawal: "kaun churn karne wala hai?"
-- Jawab: 14 din se order nahi, ya trial khatam, ya limit ke qareeb.
create or replace function public.platform_health(p jsonb default '{}'::jsonb)
returns jsonb
language sql stable security definer set search_path = public as $$
  with base as (
    select
      t.id,
      t.name,
      t.slug,
      t.status,
      t.created_at,
      (select max(o.created_at) from public.orders o where o.tenant_id = t.id) as last_order_at,
      (select count(*) from public.orders o where o.tenant_id = t.id
        and o.created_at >= now() - interval '30 days') as orders_30d,
      (public.tenant_onboarding(jsonb_build_object('tenant_id', t.id)) ->> 'score')::int as onboard_score,
      (select s.status from public.subscriptions s where s.tenant_id = t.id
        order by s.created_at desc limit 1) as sub_status,
      (select s.trial_ends_at from public.subscriptions s where s.tenant_id = t.id
        order by s.created_at desc limit 1) as trial_ends_at
    from public.tenants t
    where t.is_demo = false
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'tenant_id', b.id,
    'name', b.name,
    'slug', b.slug,
    'status', b.status,
    'sub_status', coalesce(b.sub_status, 'none'),
    'last_order_at', b.last_order_at,
    'days_silent', case when b.last_order_at is null then null
                        else floor(extract(epoch from (now() - b.last_order_at)) / 86400)::int end,
    'orders_30d', b.orders_30d,
    'onboard_score', coalesce(b.onboard_score, 0),
    'trial_ends_at', b.trial_ends_at,
    'risk', case
      when b.last_order_at is null and b.created_at < now() - interval '7 days' then 'high'
      when b.last_order_at is null then 'new'
      when b.last_order_at < now() - interval '14 days' then 'high'
      when b.last_order_at < now() - interval '7 days' then 'medium'
      else 'ok'
    end
  ) order by
      case
        when b.last_order_at is null and b.created_at < now() - interval '7 days' then 0
        when b.last_order_at is not null and b.last_order_at < now() - interval '14 days' then 1
        when b.last_order_at is not null and b.last_order_at < now() - interval '7 days' then 2
        when b.last_order_at is null then 3
        else 4
      end, b.orders_30d desc), '[]'::jsonb)
  from base b
  where coalesce((p ->> 'only_risk')::boolean, false) = false
     or b.last_order_at is null
     or b.last_order_at < now() - interval '7 days';
$$;

-- ---------- 3. grants ----------
revoke all on function public.tenant_onboarding(jsonb) from public;
revoke all on function public.onboarding_dismiss(jsonb) from public;
revoke all on function public.platform_health(jsonb) from public;

grant execute on function public.tenant_onboarding(jsonb) to authenticated, service_role;
grant execute on function public.onboarding_dismiss(jsonb) to authenticated, service_role;
grant execute on function public.platform_health(jsonb) to service_role;
