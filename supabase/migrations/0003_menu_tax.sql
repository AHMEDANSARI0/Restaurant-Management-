-- Phase 1: menu, modifiers and tax rates.
-- Every table is tenant-scoped, RLS-protected, and uses composite tenant FKs so a row
-- can never point at another tenant's parent.

-- ---------- tax rates ----------
create table public.tax_rates (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  name text not null,
  rate_bps integer not null check (rate_bps between 0 and 10000),
  is_inclusive boolean not null default false,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, id),
  unique (tenant_id, name)
);

-- ---------- menu categories ----------
create table public.menu_categories (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  name text not null,
  name_ur text,
  sort_order integer not null default 0,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, id)
);

-- ---------- menu items ----------
create table public.menu_items (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  category_id uuid not null,
  tax_rate_id uuid,
  name text not null,
  name_ur text,
  sku text,
  base_price_minor bigint not null check (base_price_minor >= 0),
  is_weighed boolean not null default false,
  is_available boolean not null default true,
  is_active boolean not null default true,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, id),
  unique (tenant_id, sku),
  foreign key (tenant_id, category_id)
    references public.menu_categories (tenant_id, id) on delete restrict,
  foreign key (tenant_id, tax_rate_id)
    references public.tax_rates (tenant_id, id) on delete restrict
);

-- ---------- modifier groups + options ----------
create table public.modifier_groups (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  name text not null,
  name_ur text,
  min_select integer not null default 0 check (min_select >= 0),
  max_select integer not null default 1 check (max_select >= 1),
  is_required boolean not null default false,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, id),
  check (max_select >= min_select)
);

create table public.modifier_options (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  group_id uuid not null,
  name text not null,
  name_ur text,
  price_delta_minor bigint not null default 0,
  is_available boolean not null default true,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, id),
  foreign key (tenant_id, group_id)
    references public.modifier_groups (tenant_id, id) on delete cascade
);

create table public.item_modifier_groups (
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  item_id uuid not null,
  group_id uuid not null,
  sort_order integer not null default 0,
  primary key (item_id, group_id),
  foreign key (tenant_id, item_id)
    references public.menu_items (tenant_id, id) on delete cascade,
  foreign key (tenant_id, group_id)
    references public.modifier_groups (tenant_id, id) on delete cascade
);

-- ---------- indexes ----------
create index menu_items_tenant_category_idx on public.menu_items (tenant_id, category_id) where is_active;
create index menu_items_tenant_available_idx on public.menu_items (tenant_id) where is_available and is_active;
create index menu_categories_tenant_sort_idx on public.menu_categories (tenant_id, sort_order) where is_active;
create index modifier_options_group_idx on public.modifier_options (tenant_id, group_id, sort_order);
create index item_modifier_groups_item_idx on public.item_modifier_groups (tenant_id, item_id);

-- ---------- updated_at triggers ----------
create trigger tax_rates_updated_at before update on public.tax_rates
  for each row execute function public.set_updated_at();
create trigger menu_categories_updated_at before update on public.menu_categories
  for each row execute function public.set_updated_at();
create trigger menu_items_updated_at before update on public.menu_items
  for each row execute function public.set_updated_at();
create trigger modifier_groups_updated_at before update on public.modifier_groups
  for each row execute function public.set_updated_at();
create trigger modifier_options_updated_at before update on public.modifier_options
  for each row execute function public.set_updated_at();

-- ---------- RLS ----------
alter table public.tax_rates enable row level security;
alter table public.menu_categories enable row level security;
alter table public.menu_items enable row level security;
alter table public.modifier_groups enable row level security;
alter table public.modifier_options enable row level security;
alter table public.item_modifier_groups enable row level security;

create policy tax_rates_all on public.tax_rates for all
  using (tenant_id = public.auth_tenant_id())
  with check (tenant_id = public.auth_tenant_id());

create policy menu_categories_all on public.menu_categories for all
  using (tenant_id = public.auth_tenant_id())
  with check (tenant_id = public.auth_tenant_id());

create policy menu_items_all on public.menu_items for all
  using (tenant_id = public.auth_tenant_id())
  with check (tenant_id = public.auth_tenant_id());

create policy modifier_groups_all on public.modifier_groups for all
  using (tenant_id = public.auth_tenant_id())
  with check (tenant_id = public.auth_tenant_id());

create policy modifier_options_all on public.modifier_options for all
  using (tenant_id = public.auth_tenant_id())
  with check (tenant_id = public.auth_tenant_id());

create policy item_modifier_groups_all on public.item_modifier_groups for all
  using (tenant_id = public.auth_tenant_id())
  with check (tenant_id = public.auth_tenant_id());

-- ---------- menu menu view for the POS (single round trip) ----------
create or replace view public.pos_menu as
select
  c.id as category_id,
  c.name as category_name,
  c.name_ur as category_name_ur,
  c.sort_order as category_sort,
  i.id as item_id,
  i.name as item_name,
  i.name_ur as item_name_ur,
  i.sku,
  i.base_price_minor,
  i.is_weighed,
  i.is_available,
  i.sort_order as item_sort,
  t.id as tax_rate_id,
  t.name as tax_name,
  t.rate_bps as tax_rate_bps,
  t.is_inclusive as tax_inclusive,
  i.tenant_id
from public.menu_categories c
join public.menu_items i
  on i.category_id = c.id and i.tenant_id = c.tenant_id and i.is_active
left join public.tax_rates t
  on t.id = i.tax_rate_id and t.tenant_id = i.tenant_id and t.is_active
where c.is_active;

comment on view public.pos_menu is
  'Read-only menu projection for the POS. Access goes through the service role with an explicit tenant filter.';
