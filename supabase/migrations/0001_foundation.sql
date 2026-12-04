-- 0001_foundation.sql
-- Restaurant SaaS foundation: multi-tenancy, auth, settings, audit, devices, api keys, number blocks.
-- Every table is tenant-scoped; RLS enforces isolation in the database (not only app code).

create extension if not exists pgcrypto;

create or replace function public.set_updated_at() returns trigger
language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- ---------- plans ----------
create table public.plans (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  price_minor integer not null default 0,
  currency text not null default 'PKR',
  features jsonb not null default '{}'::jsonb,
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

-- ---------- tenants ----------
create table public.tenants (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  name text not null,
  status text not null default 'trial'
    check (status in ('trial', 'active', 'suspended', 'cancelled')),
  plan_id uuid references public.plans(id),
  is_demo boolean not null default false,
  is_training boolean not null default false,
  trial_ends_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ---------- branches ----------
create table public.branches (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  name text not null,
  timezone text not null default 'Asia/Karachi',
  business_day_cutoff time not null default '05:00',
  address jsonb not null default '{}'::jsonb,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, id)
);

-- ---------- profiles (staff + owners; PIN staff have no auth_user_id) ----------
create table public.profiles (
  id uuid primary key default gen_random_uuid(),
  auth_user_id uuid unique,
  tenant_id uuid references public.tenants(id) on delete cascade,
  branch_id uuid,
  role text not null check (role in (
    'owner', 'manager', 'cashier', 'waiter', 'kitchen', 'rider', 'customer', 'platform_admin'
  )),
  full_name text not null,
  phone text,
  pin_hash text,
  is_active boolean not null default true,
  failed_pin_attempts integer not null default 0,
  locked_until timestamptz,
  last_login_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, id),
  foreign key (tenant_id, branch_id)
    references public.branches(tenant_id, id) on delete cascade
);

-- ---------- roles & permissions ----------
create table public.roles (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid references public.tenants(id) on delete cascade,
  name text not null,
  is_system boolean not null default false,
  created_at timestamptz not null default now(),
  unique (tenant_id, id)
);

create table public.permissions (
  id uuid primary key default gen_random_uuid(),
  key text not null unique,
  description text not null
);

create table public.role_permissions (
  role_id uuid not null references public.roles(id) on delete cascade,
  permission_id uuid not null references public.permissions(id) on delete cascade,
  primary key (role_id, permission_id)
);

-- ---------- audit log (append-only) ----------
create table public.audit_log (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  actor_id uuid references public.profiles(id),
  action text not null,
  entity_type text not null,
  entity_id text,
  before jsonb,
  after jsonb,
  ip text,
  user_agent text,
  correlation_id text,
  created_at timestamptz not null default now()
);
create index audit_log_tenant_created_idx on public.audit_log (tenant_id, created_at desc);
create index audit_log_actor_idx on public.audit_log (actor_id);

-- ---------- feature flags ----------
create table public.feature_flags (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  key text not null,
  enabled boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, key)
);

-- ---------- settings (current published) + versions (draft/publish/rollback) ----------
create table public.settings (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  scope text not null check (scope in ('tenant', 'branch', 'order_type')),
  scope_id text not null default '',
  key text not null,
  value jsonb not null,
  version integer not null default 1,
  updated_at timestamptz not null default now(),
  unique (tenant_id, scope, scope_id, key)
);

create table public.settings_versions (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  scope text not null check (scope in ('tenant', 'branch', 'order_type')),
  scope_id text not null default '',
  key text not null,
  version integer not null,
  value jsonb not null,
  status text not null check (status in ('draft', 'published')),
  created_by uuid references public.profiles(id),
  published_at timestamptz,
  created_at timestamptz not null default now(),
  unique (tenant_id, scope, scope_id, key, version)
);

-- ---------- themes ----------
create table public.themes (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  name text not null,
  tokens jsonb not null,
  is_active boolean not null default false,
  version integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index themes_one_active_per_tenant
  on public.themes (tenant_id) where is_active;

-- ---------- devices (POS/KDS binding) ----------
create table public.devices (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  branch_id uuid not null,
  name text not null,
  device_token_hash text not null unique,
  is_registered boolean not null default false,
  last_seen_at timestamptz,
  created_at timestamptz not null default now(),
  foreign key (tenant_id, branch_id)
    references public.branches(tenant_id, id) on delete cascade
);

-- ---------- api keys (tenant-scoped public API) ----------
create table public.api_keys (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  name text not null,
  key_hash text not null unique,
  key_prefix text not null,
  is_active boolean not null default true,
  last_used_at timestamptz,
  created_at timestamptz not null default now()
);

-- ---------- order number blocks (offline-safe serial numbering) ----------
create table public.order_number_blocks (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  branch_id uuid not null,
  business_date date not null,
  device_id uuid references public.devices(id),
  start_number integer not null,
  end_number integer not null,
  released_from integer,
  created_at timestamptz not null default now(),
  foreign key (tenant_id, branch_id)
    references public.branches(tenant_id, id) on delete cascade,
  check (end_number >= start_number)
);

-- ---------- subscriptions ----------
create table public.subscriptions (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  plan_id uuid not null references public.plans(id),
  status text not null default 'trial'
    check (status in ('trial', 'active', 'past_due', 'suspended', 'cancelled')),
  trial_ends_at timestamptz,
  current_period_end timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ---------- helpers (after tables: they reference profiles) ----------
create or replace function public.auth_tenant_id() returns uuid
language sql stable security definer set search_path = public as $$
  select tenant_id from public.profiles where auth_user_id = auth.uid();
$$;

create or replace function public.auth_role() returns text
language sql stable security definer set search_path = public as $$
  select role from public.profiles where auth_user_id = auth.uid();
$$;

create or replace function public.is_platform_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.profiles
    where auth_user_id = auth.uid() and role = 'platform_admin'
  );
$$;

-- ---------- updated_at triggers ----------
create trigger trg_tenants_updated before update on public.tenants
  for each row execute function public.set_updated_at();
create trigger trg_branches_updated before update on public.branches
  for each row execute function public.set_updated_at();
create trigger trg_profiles_updated before update on public.profiles
  for each row execute function public.set_updated_at();
create trigger trg_feature_flags_updated before update on public.feature_flags
  for each row execute function public.set_updated_at();
create trigger trg_settings_updated before update on public.settings
  for each row execute function public.set_updated_at();
create trigger trg_themes_updated before update on public.themes
  for each row execute function public.set_updated_at();
create trigger trg_subscriptions_updated before update on public.subscriptions
  for each row execute function public.set_updated_at();

-- ---------- RLS ----------
alter table public.plans enable row level security;
alter table public.tenants enable row level security;
alter table public.branches enable row level security;
alter table public.profiles enable row level security;
alter table public.roles enable row level security;
alter table public.permissions enable row level security;
alter table public.role_permissions enable row level security;
alter table public.audit_log enable row level security;
alter table public.feature_flags enable row level security;
alter table public.settings enable row level security;
alter table public.settings_versions enable row level security;
alter table public.themes enable row level security;
alter table public.devices enable row level security;
alter table public.api_keys enable row level security;
alter table public.order_number_blocks enable row level security;
alter table public.subscriptions enable row level security;

-- plans: readable by any authenticated user (subscription display); writes via service role only
create policy plans_select on public.plans for select
  using (auth.role() = 'authenticated');

-- tenants: own tenant only (platform admin via service role in app)
create policy tenants_select on public.tenants for select
  using (id = public.auth_tenant_id());

-- tenant-scoped tables: full access within own tenant
create policy branches_all on public.branches for all
  using (tenant_id = public.auth_tenant_id())
  with check (tenant_id = public.auth_tenant_id());

create policy profiles_select on public.profiles for select
  using (tenant_id = public.auth_tenant_id() or public.is_platform_admin());

create policy profiles_update on public.profiles for update
  using (
    tenant_id = public.auth_tenant_id()
    and (auth_user_id = auth.uid() or public.auth_role() in ('owner', 'manager'))
  )
  with check (tenant_id = public.auth_tenant_id());

create policy roles_select on public.roles for select
  using (tenant_id = public.auth_tenant_id() or tenant_id is null);

create policy roles_all on public.roles for all
  using (tenant_id = public.auth_tenant_id())
  with check (tenant_id = public.auth_tenant_id());

create policy permissions_select on public.permissions for select
  using (auth.role() = 'authenticated');

create policy role_permissions_select on public.role_permissions for select
  using (
    exists (
      select 1 from public.roles r
      where r.id = role_permissions.role_id
        and (r.tenant_id = public.auth_tenant_id() or r.tenant_id is null)
    )
  );

create policy audit_select on public.audit_log for select
  using (
    tenant_id = public.auth_tenant_id()
    and public.auth_role() in ('owner', 'manager')
  );

create policy feature_flags_all on public.feature_flags for all
  using (tenant_id = public.auth_tenant_id())
  with check (tenant_id = public.auth_tenant_id());

create policy settings_all on public.settings for all
  using (tenant_id = public.auth_tenant_id())
  with check (tenant_id = public.auth_tenant_id());

create policy settings_versions_all on public.settings_versions for all
  using (tenant_id = public.auth_tenant_id())
  with check (tenant_id = public.auth_tenant_id());

create policy themes_all on public.themes for all
  using (tenant_id = public.auth_tenant_id())
  with check (tenant_id = public.auth_tenant_id());

create policy devices_all on public.devices for all
  using (tenant_id = public.auth_tenant_id())
  with check (tenant_id = public.auth_tenant_id());

create policy api_keys_all on public.api_keys for all
  using (tenant_id = public.auth_tenant_id())
  with check (tenant_id = public.auth_tenant_id());

create policy order_number_blocks_all on public.order_number_blocks for all
  using (tenant_id = public.auth_tenant_id())
  with check (tenant_id = public.auth_tenant_id());

create policy subscriptions_all on public.subscriptions for all
  using (tenant_id = public.auth_tenant_id())
  with check (tenant_id = public.auth_tenant_id());

-- ---------- storage buckets + tenant-isolated policies ----------
insert into storage.buckets (id, name, public)
values
  ('menu-images', 'menu-images', true),
  ('brand-assets', 'brand-assets', true),
  ('proofs', 'proofs', false)
on conflict (id) do nothing;

create policy storage_public_read on storage.objects for select
  using (bucket_id in ('menu-images', 'brand-assets'));

create policy storage_tenant_all on storage.objects for all
  using (
    bucket_id in ('menu-images', 'brand-assets', 'proofs')
    and (storage.foldername(name))[1] = public.auth_tenant_id()::text
  )
  with check (
    bucket_id in ('menu-images', 'brand-assets', 'proofs')
    and (storage.foldername(name))[1] = public.auth_tenant_id()::text
  );
