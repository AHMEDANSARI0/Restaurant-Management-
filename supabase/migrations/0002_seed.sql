-- 0002_seed.sql
-- Development-only seed data. NEVER run in production.
-- Creates: plans, 2 tenants (demo + test-b for RLS tests), branches, permissions,
-- system roles, themes, feature flags, settings, subscriptions, demo PIN staff.

-- ---------- plans ----------
insert into public.plans (name, price_minor, currency, features) values
  ('Trial', 0, 'PKR', '{"trial": true, "maxBranches": 1}'::jsonb),
  ('Basic', 499900, 'PKR', '{"maxBranches": 3, "onlineOrdering": true}'::jsonb),
  ('Pro', 999900, 'PKR', '{"maxBranches": 20, "onlineOrdering": true, "api": true, "widget": true}'::jsonb)
on conflict (name) do nothing;

-- ---------- tenants ----------
insert into public.tenants (id, slug, name, status, is_demo, trial_ends_at) values
  ('11111111-1111-1111-1111-111111111111', 'demo', 'Demo Restaurant', 'active', true, now() + interval '90 days'),
  ('22222222-2222-2222-2222-222222222222', 'test-b', 'Test Restaurant B', 'active', false, now() + interval '90 days')
on conflict (slug) do nothing;

-- ---------- branches ----------
insert into public.branches (id, tenant_id, name, timezone, business_day_cutoff) values
  ('a1111111-1111-1111-1111-111111111111', '11111111-1111-1111-1111-111111111111', 'Main Branch', 'Asia/Karachi', '05:00'),
  ('a2222222-2222-2222-2222-222222222222', '22222222-2222-2222-2222-222222222222', 'Main Branch', 'Asia/Karachi', '05:00')
on conflict do nothing;

-- ---------- permissions ----------
insert into public.permissions (key, description) values
  ('reports.view', 'View reports'),
  ('reports.export', 'Export reports'),
  ('order.create', 'Create orders'),
  ('order.void', 'Void orders'),
  ('order.discount', 'Apply discounts'),
  ('order.refund', 'Refund orders'),
  ('order.price_change', 'Change item price'),
  ('order.cancel', 'Cancel orders'),
  ('drawer.open', 'Open cash drawer'),
  ('drawer.close', 'Close cash drawer'),
  ('menu.edit', 'Edit menu'),
  ('menu.price_edit', 'Edit menu prices'),
  ('cost.view', 'View item costs'),
  ('data.export', 'Export tenant data'),
  ('settings.edit', 'Edit settings'),
  ('staff.manage', 'Manage staff'),
  ('inventory.adjust', 'Adjust inventory'),
  ('inventory.view', 'View inventory'),
  ('customers.view', 'View customers'),
  ('customers.edit', 'Edit customers'),
  ('tables.manage', 'Manage tables'),
  ('delivery.assign', 'Assign deliveries'),
  ('payments.confirm', 'Confirm payments'),
  ('shifts.manage', 'Manage shifts'),
  ('attendance.view', 'View attendance')
on conflict (key) do nothing;

-- ---------- system roles (templates, tenant_id null) ----------
insert into public.roles (tenant_id, name, is_system) values
  (null, 'owner', true),
  (null, 'manager', true),
  (null, 'cashier', true),
  (null, 'waiter', true),
  (null, 'kitchen', true),
  (null, 'rider', true),
  (null, 'customer', true),
  (null, 'platform_admin', true)
on conflict do nothing;

-- role_permissions: owner + platform_admin get all; manager gets all except cost.view is included (owner choice)
insert into public.role_permissions (role_id, permission_id)
select r.id, p.id
from public.roles r cross join public.permissions p
where r.name in ('owner', 'platform_admin') and r.tenant_id is null
on conflict do nothing;

insert into public.role_permissions (role_id, permission_id)
select r.id, p.id
from public.roles r join public.permissions p on p.key in (
  'reports.view','reports.export','order.create','order.void','order.discount',
  'order.refund','order.price_change','order.cancel','drawer.open','drawer.close',
  'menu.edit','menu.price_edit','data.export','settings.edit','staff.manage',
  'inventory.adjust','inventory.view','customers.view','customers.edit',
  'tables.manage','delivery.assign','payments.confirm','shifts.manage','attendance.view'
)
where r.name = 'manager' and r.tenant_id is null
on conflict do nothing;

insert into public.role_permissions (role_id, permission_id)
select r.id, p.id
from public.roles r join public.permissions p on p.key in (
  'order.create','order.discount','drawer.open','drawer.close',
  'customers.view','customers.edit','payments.confirm'
)
where r.name = 'cashier' and r.tenant_id is null
on conflict do nothing;

insert into public.role_permissions (role_id, permission_id)
select r.id, p.id
from public.roles r join public.permissions p on p.key in (
  'order.create','customers.view','tables.manage'
)
where r.name = 'waiter' and r.tenant_id is null
on conflict do nothing;

insert into public.role_permissions (role_id, permission_id)
select r.id, p.id
from public.roles r join public.permissions p on p.key = 'order.create'
where r.name = 'kitchen' and r.tenant_id is null
on conflict do nothing;

insert into public.role_permissions (role_id, permission_id)
select r.id, p.id
from public.roles r join public.permissions p on p.key = 'delivery.assign'
where r.name = 'rider' and r.tenant_id is null
on conflict do nothing;

-- ---------- demo PIN staff (PIN: 1234) ----------
insert into public.profiles (id, tenant_id, branch_id, role, full_name, phone, pin_hash) values
  ('b1111111-1111-1111-1111-111111111111', '11111111-1111-1111-1111-111111111111', 'a1111111-1111-1111-1111-111111111111', 'cashier', 'Demo Cashier', '+923001234567', crypt('1234', gen_salt('bf'))),
  ('b2222222-2222-2222-2222-222222222222', '22222222-2222-2222-2222-222222222222', 'a2222222-2222-2222-2222-222222222222', 'cashier', 'Test Cashier B', '+923007654321', crypt('1234', gen_salt('bf')))
on conflict do nothing;

-- ---------- themes (Classic + Modern for demo tenant) ----------
insert into public.themes (tenant_id, name, tokens, is_active) values
  ('11111111-1111-1111-1111-111111111111', 'Classic', '{
    "colors": {"primary": "#b45309", "primaryForeground": "#ffffff", "secondary": "#78716c", "background": "#fffbeb", "foreground": "#1c1917", "card": "#ffffff", "cardForeground": "#1c1917", "muted": "#f5f5f4", "mutedForeground": "#57534e", "accent": "#f59e0b", "accentForeground": "#1c1917", "border": "#e7e5e4", "input": "#e7e5e4", "ring": "#b45309", "destructive": "#dc2626", "destructiveForeground": "#ffffff"},
    "radius": "0.625rem", "fontSans": "system-ui, sans-serif", "fontHeading": "system-ui, sans-serif"
  }'::jsonb, true),
  ('11111111-1111-1111-1111-111111111111', 'Modern', '{
    "colors": {"primary": "#0ea5e9", "primaryForeground": "#082f49", "secondary": "#334155", "background": "#0f172a", "foreground": "#f1f5f9", "card": "#1e293b", "cardForeground": "#f1f5f9", "muted": "#1e293b", "mutedForeground": "#94a3b8", "accent": "#38bdf8", "accentForeground": "#082f49", "border": "#334155", "input": "#334155", "ring": "#38bdf8", "destructive": "#ef4444", "destructiveForeground": "#ffffff"},
    "radius": "0.375rem", "fontSans": "system-ui, sans-serif", "fontHeading": "system-ui, sans-serif"
  }'::jsonb, false)
on conflict do nothing;

-- ---------- feature flags ----------
insert into public.feature_flags (tenant_id, key, enabled) values
  ('11111111-1111-1111-1111-111111111111', 'online_ordering', true),
  ('11111111-1111-1111-1111-111111111111', 'qr_ordering', true),
  ('11111111-1111-1111-1111-111111111111', 'loyalty', false),
  ('22222222-2222-2222-2222-222222222222', 'online_ordering', true)
on conflict do nothing;

-- ---------- settings (published) + versions ----------
insert into public.settings (tenant_id, scope, scope_id, key, value, version) values
  ('11111111-1111-1111-1111-111111111111', 'tenant', '', 'currency', '"PKR"', 1),
  ('11111111-1111-1111-1111-111111111111', 'tenant', '', 'tax_mode', '"exclusive"', 1),
  ('11111111-1111-1111-1111-111111111111', 'tenant', '', 'pos_idle_timeout_minutes', '15', 1),
  ('11111111-1111-1111-1111-111111111111', 'tenant', '', 'pin_lockout_attempts', '5', 1),
  ('11111111-1111-1111-1111-111111111111', 'tenant', '', 'pin_lockout_minutes', '15', 1),
  ('11111111-1111-1111-1111-111111111111', 'branch', 'a1111111-1111-1111-1111-111111111111', 'business_day_cutoff', '"05:00"', 1),
  ('11111111-1111-1111-1111-111111111111', 'branch', 'a1111111-1111-1111-1111-111111111111', 'timezone', '"Asia/Karachi"', 1),
  ('11111111-1111-1111-1111-111111111111', 'branch', 'a1111111-1111-1111-1111-111111111111', 'online_ordering_enabled', 'true', 1)
on conflict do nothing;

insert into public.settings_versions (tenant_id, scope, scope_id, key, version, value, status, published_at) values
  ('11111111-1111-1111-1111-111111111111', 'tenant', '', 'currency', 1, '"PKR"', 'published', now()),
  ('11111111-1111-1111-1111-111111111111', 'tenant', '', 'tax_mode', 1, '"exclusive"', 'published', now()),
  ('11111111-1111-1111-1111-111111111111', 'branch', 'a1111111-1111-1111-1111-111111111111', 'business_day_cutoff', 1, '"05:00"', 'published', now())
on conflict do nothing;

-- ---------- subscriptions ----------
insert into public.subscriptions (tenant_id, plan_id, status, trial_ends_at)
select '11111111-1111-1111-1111-111111111111', id, 'trial', now() + interval '90 days'
from public.plans where name = 'Trial'
on conflict do nothing;
