-- rls_audit.sql
-- Phase 57 — RLS ka pehra (har table par).
--
-- Kyun: 108 tables par RLS on hai, magar nayi table bina policy ke ban sakti hai
-- aur us se tenant ka data leak ho sakta hai. Ye test **poore schema** par chalta hai,
-- is liye koi table chhup kar nahi guzar sakti.
--
-- Rule: jis table mein `tenant_id` column hai us par:
--   1. RLS on ho,
--   2. kam az kam ek policy ho,
-- aur service_role ke ilawa anon/authenticated ko seedha (policy ke baghair) kuch na mile.

grant select, insert, update, delete on all tables in schema public to authenticated, anon;
grant execute on all functions in schema public to authenticated, anon;

-- Ye tables jaan boojh kar "deny all" hain (koi policy nahi): inmein sirf
-- service_role likhta/parhta hai (OTP codes, secrets). Naya naam yahan add karna
-- padega — is liye koi nayi table chupke se bina policy ke nahi reh sakti.
do $$
declare
  deny_all_ok constant text[] := array['order_otp', 'profile_mfa_secrets'];
  rec record;
  missing_rls text[] := '{}';
  missing_policy text[] := '{}';
  checked integer := 0;
begin
  for rec in
    select c.oid,
           c.relname,
           c.relrowsecurity,
           exists (
             select 1 from pg_policy p where p.polrelid = c.oid
           ) as has_policy
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public'
      and c.relkind = 'r'
      and exists (
        select 1 from pg_attribute a
        where a.attrelid = c.oid and a.attname = 'tenant_id' and not a.attisdropped
      )
  loop
    checked := checked + 1;
    if not rec.relrowsecurity then
      missing_rls := missing_rls || rec.relname;
    end if;
    if not rec.has_policy and not (rec.relname = any (deny_all_ok)) then
      missing_policy := missing_policy || rec.relname;
    end if;
  end loop;

  if checked < 100 then
    raise exception 'sirf % tenant tables mile — audit poora nahi chala', checked;
  end if;

  if array_length(missing_rls, 1) > 0 then
    raise exception 'RLS band hai in tables par: %', array_to_string(missing_rls, ', ');
  end if;

  if array_length(missing_policy, 1) > 0 then
    raise exception 'policy nahi hai in tables par (deny-all list mein bhi nahi): %', array_to_string(missing_policy, ', ');
  end if;
end $$;

-- Tenant-scoped tables par SELECT policy tenant_id se bandhi honi chahiye.
do $$
declare
  rec record;
  loose text[] := '{}';
begin
  for rec in
    select c.relname, p.polname, pg_get_expr(p.polqual, p.polrelid) as qual
    from pg_policy p
    join pg_class c on c.oid = p.polrelid
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public'
      and p.polcmd in ('r', '*')
      and exists (
        select 1 from pg_attribute a
        where a.attrelid = c.oid and a.attname = 'tenant_id' and not a.attisdropped
      )
  loop
    -- qual khali = sab kuch dikhta hai (leak) — sirf tab theek jab table tenant-scoped na ho
    if rec.qual is null then
      loose := loose || (rec.relname || '.' || rec.polname);
    end if;
  end loop;

  if array_length(loose, 1) > 0 then
    raise exception 'ye policies bina condition ke sab dikhati hain: %', array_to_string(loose, ', ');
  end if;
end $$;

-- view security_invoker: koi view definer ke haq se data na dikhaye
do $$
declare
  rec record;
  unsafe text[] := '{}';
begin
  for rec in
    select c.relname, coalesce(array_to_string(c.reloptions, ','), '') as opts
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind = 'v'
  loop
    if position('security_invoker=true' in replace(rec.opts, ' ', '')) = 0
       and position('security_invoker=on' in replace(rec.opts, ' ', '')) = 0 then
      unsafe := unsafe || rec.relname;
    end if;
  end loop;

  if array_length(unsafe, 1) > 0 then
    raise exception 'views bina security_invoker: %', array_to_string(unsafe, ', ');
  end if;
end $$;
