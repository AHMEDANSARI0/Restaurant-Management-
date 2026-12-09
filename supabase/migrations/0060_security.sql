-- 0060_security.sql
-- Phase 57 — security hardening.
--
-- Yahan:
--   1. `fiscal_sequences` par RLS (Phase 57 ke audit ne pakda: ye table bina RLS thi).
--   2. `profile_mfa` — owner/manager ke liye TOTP (2FA). Secret sirf service_role
--      padh sakta hai; anon/authenticated ko nahi dikhta.
--   3. `security_events` — append-only log (login fail, lock, mfa, quick switch,
--      rate limit). Audit log se alag rakha gaya hai taake security wali cheezein
--      business audit ke shor mein na gum hon.
--   4. `mfa_policy(tenant)` — kis tenant par 2FA lazmi hai (setting se).
--
-- Sab kuch idempotent hai (dobara chalane par kuch nahi tootta).

-- ---------- 1. RLS gap: fiscal_sequences ----------
alter table public.fiscal_sequences enable row level security;

do $$
begin
  if not exists (
    select 1 from pg_policy p
    where p.polrelid = 'public.fiscal_sequences'::regclass and p.polname = 'fiscal_sequences_select'
  ) then
    create policy fiscal_sequences_select on public.fiscal_sequences for select
      using (tenant_id = public.auth_tenant_id());
  end if;
end $$;

-- ---------- 2. profile_mfa ----------
-- Do tables: `profile_mfa` (halat — padhi ja sakti hai) aur `profile_mfa_secrets`
-- (asli TOTP secret + recovery hashes — koi policy nahi, yani deny-all, sirf
-- service_role). Ye jaan boojh kar alag hai: `supabase/grants.sql` authenticated
-- ko har table par ALL deta hai, is liye table grant par bharosa nahi kiya ja
-- sakta — asli rok RLS hai. Secret wali table par ek bhi policy na hone se
-- authenticated kuch bhi nahi padh/likh sakta.
create table if not exists public.profile_mfa (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  profile_id uuid not null references public.profiles (id) on delete cascade,
  enabled_at timestamptz,
  last_used_at timestamptz,
  failed_attempts integer not null default 0 check (failed_attempts >= 0),
  locked_until timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, profile_id)
);

create index if not exists profile_mfa_profile_idx on public.profile_mfa (tenant_id, profile_id);

drop trigger if exists profile_mfa_touch on public.profile_mfa;
create trigger profile_mfa_touch before update on public.profile_mfa
  for each row execute function public.set_updated_at();

alter table public.profile_mfa enable row level security;

do $$
begin
  if not exists (
    select 1 from pg_policy p
    where p.polrelid = 'public.profile_mfa'::regclass and p.polname = 'profile_mfa_select'
  ) then
    -- Apni row, ya owner/manager (kis ke paas 2FA lagi hai ye janna zaroori hai).
    create policy profile_mfa_select on public.profile_mfa for select
      using (
        tenant_id = public.auth_tenant_id()
        and (
          profile_id = public.auth_profile_id()
          or public.auth_role() in ('owner', 'manager')
        )
      );
  end if;
end $$;

-- insert/update/delete ki koi policy nahi -> authenticated ke liye band.
-- (Sirf select policy hai, is liye ye writes RLS se girte hain.)

create table if not exists public.profile_mfa_secrets (
  profile_id uuid primary key references public.profiles (id) on delete cascade,
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  secret text not null check (length(secret) between 8 and 128),
  recovery_hashes text[] not null default '{}',
  created_at timestamptz not null default now()
);

alter table public.profile_mfa_secrets enable row level security;
-- Jaan boojh kar koi policy nahi: deny-all. service_role (RLS bypass) hi padhta hai.

-- ---------- 3. security_events (append-only) ----------
create table if not exists public.security_events (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid references public.tenants (id) on delete cascade,
  branch_id uuid,
  profile_id uuid references public.profiles (id) on delete set null,
  kind text not null check (kind in (
    'login_ok', 'login_fail', 'pin_ok', 'pin_fail', 'pin_lock', 'idle_lock',
    'quick_switch', 'mfa_enrolled', 'mfa_ok', 'mfa_fail', 'rate_limited',
    'impersonate', 'permission_denied', 'rls_denied', 'settings_changed'
  )),
  detail jsonb not null default '{}'::jsonb,
  ip_hash text,
  created_at timestamptz not null default now(),
  unique (tenant_id, id)
);

create index if not exists security_events_lookup
  on public.security_events (tenant_id, created_at desc);

alter table public.security_events enable row level security;

do $$
begin
  if not exists (
    select 1 from pg_policy p
    where p.polrelid = 'public.security_events'::regclass and p.polname = 'security_events_select'
  ) then
    create policy security_events_select on public.security_events for select
      using (
        tenant_id = public.auth_tenant_id()
        and public.auth_role() in ('owner', 'manager')
      );
  end if;
end $$;

revoke insert, update, delete on public.security_events from authenticated, anon;
grant select on public.security_events to authenticated;

create or replace function public.security_events_append_only() returns trigger
language plpgsql
as $$
begin
  raise exception 'security_events append-only hai' using errcode = '23514';
end;
$$;

drop trigger if exists security_events_no_update on public.security_events;
create trigger security_events_no_update before update or delete on public.security_events
  for each row execute function public.security_events_append_only();

-- ---------- 4. mfa policy ----------
create or replace function public.mfa_required(p_tenant uuid) returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(
    (select (value ->> 'required')::boolean
       from public.settings
      where tenant_id = p_tenant and key = 'security.mfa'),
    false
  );
$$;

revoke all on function public.mfa_required(uuid) from public;
grant execute on function public.mfa_required(uuid) to service_role, authenticated;

-- ---------- 5. record security event (service_role only) ----------
create or replace function public.record_security_event(p_event jsonb) returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
begin
  insert into public.security_events (tenant_id, branch_id, profile_id, kind, detail, ip_hash)
  values (
    nullif(p_event ->> 'tenant_id', '')::uuid,
    nullif(p_event ->> 'branch_id', '')::uuid,
    nullif(p_event ->> 'profile_id', '')::uuid,
    p_event ->> 'kind',
    coalesce(p_event -> 'detail', '{}'::jsonb),
    nullif(p_event ->> 'ip_hash', '')
  )
  returning id into v_id;

  return v_id;
end;
$$;

revoke all on function public.record_security_event(jsonb) from public;
grant execute on function public.record_security_event(jsonb) to service_role;

-- ---------- 6. Views: security_invoker ----------
-- Audit ne pakda: ye views bina `security_invoker` ke bane the — aise view owner
-- (postgres) ke haq se chalta hai, yani RLS bypass. Har view ab caller ke haq se
-- chalega. (App inhe service_role client se padhti hai, jo RLS bypass karta hai —
-- is liye behaviour same rehta hai, magar authenticated/anon ke liye leak band.)
do $$
declare
  v text;
  v_views text[] := array[
    'pos_menu', 'kds_tickets', 'order_payment_status', 'inventory_stock_view',
    'order_item_paid', 'order_course_status', 'orders_sale'
  ];
begin
  foreach v in array v_views loop
    if exists (select 1 from pg_views where schemaname = 'public' and viewname = v) then
      execute format('alter view public.%I set (security_invoker = true)', v);
    end if;
  end loop;
end $$;

-- ---------- 7. Permission check (DB sach) ----------
-- Role -> permission key. Tenant apne role bana sakta hai, is liye tenant ke
-- roles pehle dekhe jaate hain, warna global (tenant_id null) role.
create or replace function public.has_permission(
  p_tenant uuid,
  p_role text,
  p_key text
) returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
      from public.role_permissions rp
      join public.roles r on r.id = rp.role_id
      join public.permissions p on p.id = rp.permission_id
     where p.key = p_key
       and r.name = p_role
       and (r.tenant_id is null or r.tenant_id = p_tenant)
  );
$$;

revoke all on function public.has_permission(uuid, text, text) from public;
grant execute on function public.has_permission(uuid, text, text) to service_role, authenticated;

-- Ek hi call mein poora matrix (settings screen ke liye).
create or replace function public.role_permission_keys(p_tenant uuid)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(
    jsonb_object_agg(t.role_name, t.keys),
    '{}'::jsonb
  )
  from (
    select r.name as role_name, jsonb_agg(p.key order by p.key) as keys
      from public.roles r
      join public.role_permissions rp on rp.role_id = r.id
      join public.permissions p on p.id = rp.permission_id
     where r.tenant_id is null or r.tenant_id = p_tenant
     group by r.name
  ) t;
$$;

revoke all on function public.role_permission_keys(uuid) from public;
grant execute on function public.role_permission_keys(uuid) to service_role, authenticated;

-- ---------- 8. Security settings ke default ----------
insert into public.settings (tenant_id, scope, scope_id, key, value, version) values
  ('11111111-1111-1111-1111-111111111111', 'tenant', '', 'security.mfa', 'false', 1),
  ('11111111-1111-1111-1111-111111111111', 'tenant', '', 'privacy.mask_pii', 'true', 1)
on conflict do nothing;
