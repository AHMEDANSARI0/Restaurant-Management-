-- Tenant isolation matrix for the foundation schema.
-- Run order: setup.sql -> 0001_foundation.sql -> 0002_seed.sql -> this file.
-- Every check raises an exception on failure, so the CI step fails on any regression.
-- Role switches use session-level SET ROLE / RESET ROLE so the file behaves the same
-- under psql and under a programmatic runner.

grant select, insert, update, delete on all tables in schema public to authenticated, anon;
grant execute on all functions in schema public to authenticated, anon;

insert into public.profiles (auth_user_id, tenant_id, role, full_name)
values
  ('d0000000-0000-0000-0000-000000000001', '11111111-1111-1111-1111-111111111111', 'owner', 'Demo Owner'),
  ('b0000000-0000-0000-0000-000000000001', '22222222-2222-2222-2222-222222222222', 'owner', 'B Owner');

-- Seed sanity
do $$
declare n integer;
begin
  select count(*) into n from public.plans;
  if n <> 3 then raise exception 'expected 3 plans, found %', n; end if;

  select count(*) into n from public.permissions;
  if n <> 25 then raise exception 'expected 25 permissions, found %', n; end if;

  select count(*) into n from public.themes where is_active;
  if n <> 1 then raise exception 'expected 1 active theme, found %', n; end if;
end
$$;

-- 1. Tenant A reads only its own branches
set role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"d0000000-0000-0000-0000-000000000001","role":"authenticated"}', false);
do $$
declare n integer;
begin
  -- Phase 13 ke baad demo tenant par 2 branches hain (MAIN + Gulshan)
  select count(*) into n from public.branches;
  if n <> 2 then raise exception 'tenant A should see 2 branches, saw %', n; end if;

  select count(*) into n from public.branches
  where tenant_id <> '11111111-1111-1111-1111-111111111111';
  if n <> 0 then raise exception 'tenant A leaked % foreign branches', n; end if;
end
$$;
reset role;

-- 2. Tenant B reads only its own branches
set role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"b0000000-0000-0000-0000-000000000001","role":"authenticated"}', false);
do $$
declare n integer;
begin
  select count(*) into n from public.branches;
  if n <> 1 then raise exception 'tenant B should see 1 branch, saw %', n; end if;

  select count(*) into n from public.branches
  where tenant_id <> '22222222-2222-2222-2222-222222222222';
  if n <> 0 then raise exception 'tenant B leaked % foreign branches', n; end if;
end
$$;
reset role;

-- 3. Tenant A cannot insert into tenant B
set role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"d0000000-0000-0000-0000-000000000001","role":"authenticated"}', false);
do $$
begin
  begin
    insert into public.branches (tenant_id, name)
    values ('22222222-2222-2222-2222-222222222222', 'Injected branch');
    raise exception 'cross-tenant insert was allowed';
  exception
    when insufficient_privilege then null;
    when unique_violation then null;
    when foreign_key_violation then null;
    when check_violation then null;
  end;
end
$$;
reset role;

-- 4. Tenant A cannot update tenant B rows
set role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"d0000000-0000-0000-0000-000000000001","role":"authenticated"}', false);
do $$
declare affected integer;
begin
  update public.branches set name = 'Hijacked'
  where tenant_id = '22222222-2222-2222-2222-222222222222';

  get diagnostics affected = row_count;
  if affected <> 0 then raise exception 'cross-tenant update touched % rows', affected; end if;
end
$$;
reset role;

-- 5. Anonymous sees nothing
set role anon;
select set_config('request.jwt.claims', '{}', false);
do $$
declare n integer;
begin
  select count(*) into n from public.branches;
  if n <> 0 then raise exception 'anon read % branches', n; end if;
end
$$;
reset role;

-- 6. Composite FK blocks cross-tenant references
do $$
begin
  begin
    insert into public.profiles (tenant_id, branch_id, role, full_name)
    values ('11111111-1111-1111-1111-111111111111',
            'a2222222-2222-2222-2222-222222222222', 'cashier', 'Cross Tenant');
    raise exception 'composite FK did not block cross-tenant branch reference';
  exception
    when foreign_key_violation then null;
  end;
end
$$;

-- 7. Profiles cannot be read across tenants
set role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"d0000000-0000-0000-0000-000000000001","role":"authenticated"}', false);
do $$
declare n integer;
begin
  select count(*) into n from public.profiles
  where tenant_id = '22222222-2222-2222-2222-222222222222';
  if n <> 0 then raise exception 'profile leak across tenants: % rows', n; end if;
end
$$;
reset role;

select 'RLS isolation matrix passed' as result;
