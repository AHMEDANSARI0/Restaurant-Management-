-- ============================================================
--  PRIVILEGES (GRANTS) — sirf ek dafa chalani hai
--  Supabase → SQL Editor → poora paste karein → Run
--
--  Kab zaroorat parti hai:
--    API error: 403 / code 42501
--    "Grant the required privileges to the current role with: GRANT SELECT ON public.tenants..."
--  Matlab connection theek hai, magar anon/authenticated/service_role ko
--  tables ka access nahi mila (naye Supabase projects mein default privileges
--  kabhi kabhi set nahi hote).
--
--  Ye file sirf PRIVILEGES deti hai. Data phir bhi RLS policies se protected
--  rehta hai (har tenant sirf apna data dekhta hai) — ye sirf "darwaza kholna" hai,
--  "kamra" nahi. Dobara chalane par bhi kuch nahi bigadta.
-- ============================================================

grant usage on schema public to anon, authenticated, service_role;

grant all privileges on all tables in schema public to anon, authenticated, service_role;
grant all privileges on all sequences in schema public to anon, authenticated, service_role;
grant execute on all functions in schema public to anon, authenticated, service_role;

-- Aage jo nayi tables/functions banengi un par bhi khud-ba-khud ye privileges lagengi
alter default privileges in schema public grant all privileges on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all privileges on sequences to anon, authenticated, service_role;
alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;

-- Check: har table par service_role ka SELECT mojood hai?
select t.tablename,
       has_table_privilege('service_role', 'public.' || t.tablename, 'SELECT') as service_role_select,
       has_table_privilege('authenticated', 'public.' || t.tablename, 'SELECT') as authenticated_select
from pg_tables t
where t.schemaname = 'public'
order by t.tablename;
