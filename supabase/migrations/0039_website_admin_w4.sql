-- 0039_website_admin_w4.sql
-- Phase 46.6 — website admin (pack W4).
--   * branding: logo / favicon / app icon / default social image
--   * dish ka recipe link (pack ki W4 list ka aakhri field)
--   * menu photo storage bucket
--   * owner ke push ke liye ek chhota helper (scheduled publish config)

-- ---------- 1. branding ----------
create table if not exists public.site_branding (
  tenant_id uuid primary key references public.tenants (id) on delete cascade,
  logo_url text check (logo_url is null or length(btrim(logo_url)) between 8 and 400),
  favicon_url text check (favicon_url is null or length(btrim(favicon_url)) between 8 and 400),
  app_icon_url text check (app_icon_url is null or length(btrim(app_icon_url)) between 8 and 400),
  social_image_url text check (social_image_url is null or length(btrim(social_image_url)) between 8 and 400),
  brand_color text check (brand_color is null or brand_color ~ '^#[0-9a-fA-F]{6}$'),
  updated_at timestamptz not null default now()
);

alter table public.site_branding enable row level security;

drop policy if exists site_branding_select on public.site_branding;
create policy site_branding_select on public.site_branding for select
  using (tenant_id = public.auth_tenant_id());

create or replace function public.site_branding_get(p jsonb)
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_tenant uuid := (p ->> 'tenant_id')::uuid;
  v_row public.site_branding;
begin
  select * into v_row from public.site_branding where tenant_id = v_tenant;

  return jsonb_build_object(
    'logo_url', v_row.logo_url,
    'favicon_url', v_row.favicon_url,
    'app_icon_url', v_row.app_icon_url,
    'social_image_url', v_row.social_image_url,
    'brand_color', v_row.brand_color
  );
end
$$;

create or replace function public.site_branding_save(p jsonb)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_tenant uuid := (p ->> 'tenant_id')::uuid;
  v_logo text := nullif(btrim(coalesce(p ->> 'logo_url', '')), '');
  v_favicon text := nullif(btrim(coalesce(p ->> 'favicon_url', '')), '');
  v_icon text := nullif(btrim(coalesce(p ->> 'app_icon_url', '')), '');
  v_social text := nullif(btrim(coalesce(p ->> 'social_image_url', '')), '');
  v_colour text := nullif(btrim(coalesce(p ->> 'brand_color', '')), '');
  v_url text;
begin
  if not exists (select 1 from public.tenants where id = v_tenant) then
    raise exception 'tenant not found' using errcode = 'P0002';
  end if;

  foreach v_url in array array[v_logo, v_favicon, v_icon, v_social] loop
    if v_url is not null and v_url !~* '^https://' then
      raise exception 'branding images must be https links' using errcode = '22023';
    end if;
  end loop;

  if v_colour is not null and v_colour !~ '^#[0-9a-fA-F]{6}$' then
    raise exception 'brand colour must look like #c2410c' using errcode = '22023';
  end if;

  insert into public.site_branding (
    tenant_id, logo_url, favicon_url, app_icon_url, social_image_url, brand_color, updated_at
  ) values (v_tenant, v_logo, v_favicon, v_icon, v_social, v_colour, now())
  on conflict (tenant_id) do update set
    logo_url = excluded.logo_url,
    favicon_url = excluded.favicon_url,
    app_icon_url = excluded.app_icon_url,
    social_image_url = excluded.social_image_url,
    brand_color = excluded.brand_color,
    updated_at = now();

  return public.site_branding_get(jsonb_build_object('tenant_id', v_tenant));
end
$$;

-- ---------- 2. recipe link (pack W4) ----------
alter table public.menu_items add column if not exists recipe_note text;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'menu_items_recipe_note_chk') then
    alter table public.menu_items add constraint menu_items_recipe_note_chk
      check (recipe_note is null or length(btrim(recipe_note)) between 1 and 300);
  end if;
end
$$;

-- "recipe mojood hai" — website/admin sirf ye batata hai, qeemat nahi chhedta
create or replace function public.menu_item_recipe_status(p_item uuid)
returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'item_id', p_item,
    'lines', (select count(*) from public.recipe_lines rl where rl.menu_item_id = p_item),
    'note', (select mi.recipe_note from public.menu_items mi where mi.id = p_item)
  );
$$;

-- ---------- 3. photo bucket ----------
insert into storage.buckets (id, name, public)
values ('menu-media', 'menu-media', true)
on conflict (id) do update set public = excluded.public;

-- Limit/MIME columns Supabase ke asli schema mein hote hain (test harness mein nahi) —
-- is liye alag, guard ke saath.
do $$
begin
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'storage' and table_name = 'buckets' and column_name = 'file_size_limit'
  ) then
    execute $sql$
      update storage.buckets
         set file_size_limit = 5242880,
             allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp', 'image/avif']
       where id = 'menu-media'
    $sql$;
  end if;
end
$$;

-- ---------- 4. grants ----------
revoke all on function public.site_branding_get(jsonb) from public;
revoke all on function public.site_branding_save(jsonb) from public;
revoke all on function public.menu_item_recipe_status(uuid) from public;

grant execute on function public.site_branding_get(jsonb) to anon, authenticated, service_role;
grant execute on function public.site_branding_save(jsonb) to authenticated, service_role;
grant execute on function public.menu_item_recipe_status(uuid) to authenticated, service_role;
