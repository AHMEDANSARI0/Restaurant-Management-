-- tests/security/security57.sql
-- Phase 57 — security ka DB-side proof.
--
-- Jo cheezein yahan test hoti hain:
--   1. fiscal_sequences par RLS ab lagi hai aur tenant doosre ki row nahi padh sakta.
--   2. security_events append-only hai (update/delete par 23514).
--   3. profile_mfa ka secret sirf service_role dekhta hai; doosre profile ko nahi.
--   4. has_permission() asli matrix deta hai — cashier refund nahi kar sakta,
--      manager kar sakta hai, waiter void nahi kar sakta.
--   5. mfa_required() setting se aata hai.
--   6. Views security_invoker par hain (warna RLS bypass).


-- ---------- helpers ----------
create or replace function pg_temp.expect_error(p_sql text, p_code text, p_label text)
returns void language plpgsql as $$
begin
  begin
    execute p_sql;
  exception when others then
    if sqlstate = p_code then
      return;
    end if;
    raise exception '% — expected % magar % aaya (%)', p_label, p_code, sqlstate, sqlerrm;
  end;
  raise exception '% — expected % magar koi error nahi aaya', p_label, p_code;
end $$;

-- ---------- 1. fiscal_sequences RLS ----------
do $$
declare
  v_on boolean;
begin
  select relrowsecurity into v_on
    from pg_class where oid = 'public.fiscal_sequences'::regclass;
  if not coalesce(v_on, false) then
    raise exception 'fiscal_sequences par RLS nahi lagi';
  end if;
end $$;

insert into public.fiscal_sequences (tenant_id, fiscal_year, prefix, next_serial)
values ('11111111-1111-1111-1111-111111111111', 2026, 'INV', 7)
on conflict do nothing;

set role authenticated;
select set_config(
  'request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-0000000000aa","role":"authenticated","tenant_id":"22222222-2222-2222-2222-222222222222","profile_id":"00000000-0000-0000-0000-0000000000aa"}',
  false
);

-- RLS error nahi deti, row hi nahi deti — is liye count check:
do $$
declare
  v_count integer;
begin
  select count(*) into v_count
    from public.fiscal_sequences
   where tenant_id = '11111111-1111-1111-1111-111111111111';
  if v_count <> 0 then
    raise exception 'fiscal_sequences leak: doosre tenant ki % rows dikh gayi', v_count;
  end if;
end $$;

reset role;

-- ---------- 2. security_events append-only ----------
do $$
declare
  v_id uuid;
begin
  insert into public.security_events (tenant_id, kind, detail)
  values ('11111111-1111-1111-1111-111111111111', 'login_fail', '{"reason":"test"}'::jsonb)
  returning id into v_id;

  perform pg_temp.expect_error(
    format($q$ update public.security_events set kind = 'login_ok' where id = %L $q$, v_id),
    '23514',
    'security_events update'
  );

  perform pg_temp.expect_error(
    format($q$ delete from public.security_events where id = %L $q$, v_id),
    '23514',
    'security_events delete'
  );
end $$;

-- Naya event RPC se (service_role) — id wapas aani chahiye
do $$
declare
  v_id uuid;
begin
  v_id := public.record_security_event(jsonb_build_object(
    'tenant_id', '11111111-1111-1111-1111-111111111111',
    'kind', 'pin_lock',
    'detail', jsonb_build_object('attempts', 5)
  ));
  if v_id is null then
    raise exception 'record_security_event ne id nahi di';
  end if;
end $$;

-- Ghalat kind reject ho
select pg_temp.expect_error(
  $q$ insert into public.security_events (tenant_id, kind) values ('11111111-1111-1111-1111-111111111111', 'made_up') $q$,
  '23514',
  'security_events kind whitelist'
);

-- ---------- 3. profile_mfa: secret alag, deny-all ----------
do $$
declare
  v_profile uuid;
begin
  select p.id into v_profile
    from public.profiles p
   where p.tenant_id = '11111111-1111-1111-1111-111111111111'
   limit 1;

  if v_profile is null then
    insert into public.profiles (id, tenant_id, role, full_name, is_active)
    values (gen_random_uuid(), '11111111-1111-1111-1111-111111111111', 'manager', 'Security Test', true)
    returning id into v_profile;
  end if;

  insert into public.profile_mfa (tenant_id, profile_id, enabled_at)
  values ('11111111-1111-1111-1111-111111111111', v_profile, now())
  on conflict do nothing;

  insert into public.profile_mfa_secrets (tenant_id, profile_id, secret)
  values ('11111111-1111-1111-1111-111111111111', v_profile, 'JBSWY3DPEHPK3PXP')
  on conflict do nothing;
end $$;

-- Doosre tenant ko kuch nahi dikhta
set role authenticated;
select set_config(
  'request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-0000000000bb","role":"authenticated","tenant_id":"22222222-2222-2222-2222-222222222222","profile_id":"00000000-0000-0000-0000-0000000000bb"}',
  false
);
do $$
declare
  v_count integer;
begin
  select count(*) into v_count from public.profile_mfa;
  if v_count <> 0 then
    raise exception 'profile_mfa leak: doosre tenant ko % rows dikhi', v_count;
  end if;

  -- secret wali table par policy hi nahi -> 0 rows
  select count(*) into v_count from public.profile_mfa_secrets;
  if v_count <> 0 then
    raise exception 'profile_mfa_secrets leak: % rows dikhi', v_count;
  end if;
end $$;

-- Apni row bhi authenticated likh nahi sakta (koi insert policy nahi)
select pg_temp.expect_error(
  $q$ insert into public.profile_mfa (tenant_id, profile_id)
      values ('22222222-2222-2222-2222-222222222222', '00000000-0000-0000-0000-0000000000bb') $q$,
  '42501',
  'profile_mfa authenticated insert'
);

-- (select par error nahi aata — RLS chup-chaap 0 rows deti hai; wo upar check hai)

-- security_events bhi authenticated se seedha likha nahi ja sakta
select pg_temp.expect_error(
  $q$ insert into public.security_events (tenant_id, kind)
      values ('22222222-2222-2222-2222-222222222222', 'login_ok') $q$,
  '42501',
  'security_events authenticated insert'
);

reset role;

-- service_role (hum abhi) secrets padh sakta hai
do $$
declare
  v_count integer;
begin
  select count(*) into v_count from public.profile_mfa_secrets;
  if v_count < 1 then
    raise exception 'service_role ko secret nahi mila — enroll bekaar hai';
  end if;
end $$;

-- ---------- 4. has_permission() matrix ----------
do $$
declare
  v_tenant uuid := '11111111-1111-1111-1111-111111111111';
begin
  if not public.has_permission(v_tenant, 'manager', 'order.refund') then
    raise exception 'manager ko order.refund chahiye';
  end if;
  if public.has_permission(v_tenant, 'cashier', 'order.refund') then
    raise exception 'cashier ko order.refund nahi milna chahiye';
  end if;
  if public.has_permission(v_tenant, 'waiter', 'order.void') then
    raise exception 'waiter ko order.void nahi milna chahiye';
  end if;
  if not public.has_permission(v_tenant, 'owner', 'data.export') then
    raise exception 'owner ko data.export chahiye';
  end if;
  if public.has_permission(v_tenant, 'kitchen', 'cost.view') then
    raise exception 'kitchen ko cost.view nahi milna chahiye';
  end if;
  if public.has_permission(v_tenant, 'manager', 'permission.does_not_exist') then
    raise exception 'unknown key par true nahi aana chahiye (deny by default)';
  end if;

  -- matrix: 6 global roles, har role ke paas kam az kam 1 key
  if (select count(*) from jsonb_object_keys(public.role_permission_keys(v_tenant))) < 6 then
    raise exception 'role_permission_keys ne roles kam diye';
  end if;
  if not (public.role_permission_keys(v_tenant) -> 'cashier') ? 'order.create' then
    raise exception 'cashier ke keys mein order.create nahi';
  end if;
end $$;

-- ---------- 5. mfa_required ----------
do $$
begin
  if public.mfa_required('11111111-1111-1111-1111-111111111111') then
    raise exception 'demo tenant par MFA default off hona chahiye';
  end if;
  if public.mfa_required('22222222-2222-2222-2222-222222222222') then
    raise exception 'setting na hone par false aana chahiye';
  end if;
end $$;

-- ---------- 6. views security_invoker ----------
do $$
declare
  v_bad text[] := '{}';
  rec record;
begin
  for rec in
    select c.relname, c.reloptions
      from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public' and c.relkind = 'v'
  loop
    if rec.reloptions is null
       or not exists (
         select 1 from unnest(rec.reloptions) o where o = 'security_invoker=true'
       ) then
      v_bad := v_bad || rec.relname;
    end if;
  end loop;

  if array_length(v_bad, 1) > 0 then
    raise exception 'views bina security_invoker: %', array_to_string(v_bad, ', ');
  end if;
end $$;

-- ---------- 7. security_events ki RLS ----------
set role authenticated;
select set_config(
  'request.jwt.claims',
  '{"sub":"00000000-0000-0000-0000-0000000000aa","role":"authenticated","tenant_id":"11111111-1111-1111-1111-111111111111","profile_id":"00000000-0000-0000-0000-0000000000aa"}',
  false
);
do $$
declare
  v_count integer;
begin
  -- role authenticated ka claim role_name nahi deta -> auth_role() 'authenticated'
  -- hoga, jo owner/manager nahi hai: is liye kuch nahi dikhna chahiye.
  select count(*) into v_count from public.security_events;
  if v_count <> 0 then
    raise exception 'security_events sirf owner/manager ko dikhne chahiye (mila: %)', v_count;
  end if;
end $$;
reset role;

select 'security57.sql PASS' as result;
