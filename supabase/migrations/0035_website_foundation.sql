-- ============================================================
--  0035_website_foundation.sql
--  Phase 46.2 — website foundation (pack W0):
--    1) Section registry v2 — 11 canonical kinds (purane kinds bhi chalti rahengi)
--    2) Draft → preview → publish → rollback (version snapshot) + scheduled publish
--    3) Theme presets (fast food / desi-bbq / cafe) apply + contrast metadata
--  Run order: setup.sql -> 0001 .. 0035 -> this file.
-- ============================================================

-- ---------- 1. section kinds: union (purana + naya) ----------
do $$
begin
  if exists (
    select 1 from pg_constraint
    where conname = 'website_sections_kind_check' and conrelid = 'public.website_sections'::regclass
  ) then
    alter table public.website_sections drop constraint website_sections_kind_check;
  end if;

  if not exists (
    select 1 from pg_constraint
    where conname = 'website_sections_kind_check' and conrelid = 'public.website_sections'::regclass
  ) then
    alter table public.website_sections add constraint website_sections_kind_check check (kind in (
      'hero', 'about', 'menu_highlight', 'gallery', 'hours', 'location', 'cta', 'faq', 'text',
      'opening-hours', 'how-it-works', 'featured-dishes', 'menu-grid',
      'deals-and-combos', 'testimonials', 'location-map', 'contact', 'footer'
    ));
  end if;
end $$;

-- ---------- 1b. section_add: naye kinds bhi qabool ----------
create or replace function public.website_section_add(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_tenant uuid := (p ->> 'tenant_id')::uuid;
  v_page uuid := (p ->> 'page_id')::uuid;
  v_kind text := coalesce(nullif(p ->> 'kind', ''), 'text');
  v_content jsonb := coalesce(p -> 'content', '{}'::jsonb);
  v_pos smallint;
  v_row public.website_sections;
begin
  if not exists (
    select 1 from public.website_pages
    where tenant_id = v_tenant and id = v_page and deleted_at is null
  ) then
    raise exception 'page not found' using errcode = 'P0002';
  end if;

  if v_kind not in (
    'hero', 'about', 'menu_highlight', 'gallery', 'hours', 'location', 'cta', 'faq', 'text',
    'opening-hours', 'how-it-works', 'featured-dishes', 'menu-grid',
    'deals-and-combos', 'testimonials', 'location-map', 'contact', 'footer'
  ) then
    raise exception 'invalid section kind: %', v_kind using errcode = '22023';
  end if;

  if jsonb_typeof(v_content) <> 'object' then
    raise exception 'content must be an object' using errcode = '22023';
  end if;

  select coalesce(max(position) + 1, 0) into v_pos
  from public.website_sections
  where page_id = v_page and deleted_at is null;

  if v_pos > 199 then
    raise exception 'too many sections on this page' using errcode = '22023';
  end if;

  insert into public.website_sections (tenant_id, page_id, kind, position, content)
  values (v_tenant, v_page, v_kind, v_pos, v_content)
  returning * into v_row;

  return jsonb_build_object('id', v_row.id, 'kind', v_row.kind, 'position', v_row.position);
end
$$;

-- ---------- 2. pages: version + scheduled publish + theme + analytics ----------
alter table public.website_pages
  add column if not exists version integer not null default 0,
  add column if not exists publish_at timestamptz,
  add column if not exists theme_preset text,
  add column if not exists theme_mode text not null default 'light',
  add column if not exists analytics_id text,
  add column if not exists pixel_id text,
  add column if not exists consent_required boolean not null default true;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'website_pages_theme_mode_chk') then
    alter table public.website_pages add constraint website_pages_theme_mode_chk
      check (theme_mode in ('light', 'dark'));
  end if;

  if not exists (select 1 from pg_constraint where conname = 'website_pages_theme_preset_chk') then
    alter table public.website_pages add constraint website_pages_theme_preset_chk
      check (theme_preset is null or theme_preset in ('fast_food', 'desi_bbq', 'cafe'));
  end if;

  if not exists (select 1 from pg_constraint where conname = 'website_pages_analytics_chk') then
    alter table public.website_pages add constraint website_pages_analytics_chk
      check (analytics_id is null or analytics_id ~ '^[A-Za-z0-9_-]{4,64}$');
  end if;

  if not exists (select 1 from pg_constraint where conname = 'website_pages_pixel_chk') then
    alter table public.website_pages add constraint website_pages_pixel_chk
      check (pixel_id is null or pixel_id ~ '^[A-Za-z0-9_-]{4,64}$');
  end if;
end $$;

create index if not exists website_pages_due_publish_idx
  on public.website_pages (publish_at) where publish_at is not null and status = 'draft';

-- ---------- 3. version snapshots ----------
create table if not exists public.website_page_versions (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  page_id uuid,
  version integer not null check (version > 0),
  snapshot jsonb not null check (jsonb_typeof(snapshot) = 'object'),
  note text check (note is null or length(btrim(note)) between 1 and 200),
  published_by uuid references public.profiles (id) on delete set null,
  published_at timestamptz not null default now(),
  unique (tenant_id, id),
  unique (tenant_id, page_id, version),
  constraint website_page_versions_page_fk foreign key (tenant_id, page_id)
    references public.website_pages (tenant_id, id) on delete set null
);

create index if not exists website_page_versions_page_idx
  on public.website_page_versions (tenant_id, page_id, version desc);

-- ---------- 4. snapshot helper ----------
create or replace function public.website_page_snapshot(p_page uuid)
returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'page', jsonb_build_object(
      'slug', p.slug,
      'title', p.title,
      'is_home', p.is_home,
      'seo_title', p.seo_title,
      'seo_description', p.seo_description,
      'og_image_url', p.og_image_url,
      'theme_preset', p.theme_preset,
      'theme_mode', p.theme_mode
    ),
    'sections', coalesce((
      select jsonb_agg(jsonb_build_object(
        'kind', s.kind,
        'content', s.content,
        'position', s.position,
        'is_visible', s.is_visible
      ) order by s.position, s.created_at, s.id)
      from public.website_sections s
      where s.page_id = p.id and s.deleted_at is null
    ), '[]'::jsonb)
  )
  from public.website_pages p
  where p.id = p_page;
$$;

-- ---------- 5. publish / rollback / list / cron ----------
create or replace function public.website_publish(p jsonb)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_tenant uuid := (p ->> 'tenant_id')::uuid;
  v_page uuid := (p ->> 'page_id')::uuid;
  v_note text := nullif(btrim(coalesce(p ->> 'note', '')), '');
  v_by uuid := nullif(btrim(coalesce(p ->> 'published_by', '')), '')::uuid;
  v_at timestamptz := nullif(btrim(coalesce(p ->> 'publish_at', '')), '')::timestamptz;
  v_version integer;
  v_snapshot jsonb;
begin
  if not exists (select 1 from public.website_pages where id = v_page and tenant_id = v_tenant) then
    raise exception 'page not found' using errcode = 'P0002';
  end if;

  select coalesce(max(version), 0) + 1 into v_version
  from public.website_page_versions
  where tenant_id = v_tenant and page_id = v_page;

  v_snapshot := public.website_page_snapshot(v_page);

  insert into public.website_page_versions (tenant_id, page_id, version, snapshot, note, published_by)
  values (v_tenant, v_page, v_version, v_snapshot, v_note, v_by);

  if v_at is not null and v_at > now() then
    update public.website_pages
       set publish_at = v_at, version = v_version
     where id = v_page and tenant_id = v_tenant;

    return jsonb_build_object('version', v_version, 'status', 'scheduled', 'publish_at', v_at);
  end if;

  update public.website_pages
     set status = 'published', version = v_version, publish_at = null
   where id = v_page and tenant_id = v_tenant;

  return jsonb_build_object('version', v_version, 'status', 'published');
end;
$$;

create or replace function public.website_rollback(p jsonb)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_tenant uuid := (p ->> 'tenant_id')::uuid;
  v_page uuid := (p ->> 'page_id')::uuid;
  v_version integer := (p ->> 'version')::integer;
  v_snapshot jsonb;
  v_section jsonb;
  v_by uuid := nullif(btrim(coalesce(p ->> 'published_by', '')), '')::uuid;
  v_next integer;
begin
  select snapshot into v_snapshot
  from public.website_page_versions
  where tenant_id = v_tenant and page_id = v_page and version = v_version;

  if v_snapshot is null then
    raise exception 'version not found' using errcode = 'P0002';
  end if;

  update public.website_pages
     set title = v_snapshot -> 'page' ->> 'title',
         seo_title = v_snapshot -> 'page' ->> 'seo_title',
         seo_description = v_snapshot -> 'page' ->> 'seo_description',
         og_image_url = v_snapshot -> 'page' ->> 'og_image_url',
         theme_preset = v_snapshot -> 'page' ->> 'theme_preset',
         theme_mode = coalesce(v_snapshot -> 'page' ->> 'theme_mode', 'light'),
         status = 'published',
         publish_at = null
   where id = v_page and tenant_id = v_tenant;

  update public.website_sections
     set deleted_at = now()
   where page_id = v_page and tenant_id = v_tenant and deleted_at is null;

  for v_section in select * from jsonb_array_elements(v_snapshot -> 'sections')
  loop
    insert into public.website_sections (tenant_id, page_id, kind, content, position, is_visible)
    values (
      v_tenant,
      v_page,
      v_section ->> 'kind',
      coalesce(v_section -> 'content', '{}'::jsonb),
      coalesce((v_section ->> 'position')::smallint, 0),
      coalesce((v_section ->> 'is_visible')::boolean, true)
    );
  end loop;

  select coalesce(max(version), 0) + 1 into v_next
  from public.website_page_versions
  where tenant_id = v_tenant and page_id = v_page;

  insert into public.website_page_versions (tenant_id, page_id, version, snapshot, note, published_by)
  values (v_tenant, v_page, v_next, v_snapshot, 'rollback to v' || v_version, v_by);

  update public.website_pages
     set version = v_next
   where id = v_page and tenant_id = v_tenant;

  return jsonb_build_object('version', v_next, 'restored_from', v_version, 'status', 'published');
end;
$$;

create or replace function public.website_version_list(p jsonb)
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_tenant uuid := (p ->> 'tenant_id')::uuid;
  v_page uuid := (p ->> 'page_id')::uuid;
begin
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'version', version,
      'note', note,
      'published_at', published_at,
      'sections', jsonb_array_length(coalesce(snapshot -> 'sections', '[]'::jsonb))
    ) order by version desc)
    from public.website_page_versions
    where tenant_id = v_tenant and page_id = v_page
  ), '[]'::jsonb);
end;
$$;

create or replace function public.website_publish_due(p jsonb)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_tenant uuid := (p ->> 'tenant_id')::uuid;
  v_page public.website_pages;
  v_count integer := 0;
begin
  for v_page in
    select * from public.website_pages
    where tenant_id = v_tenant
      and status = 'draft'
      and publish_at is not null
      and publish_at <= now()
      and deleted_at is null
    order by publish_at
  loop
    update public.website_pages set status = 'published', publish_at = null where id = v_page.id;
    v_count := v_count + 1;
  end loop;

  return jsonb_build_object('published', v_count);
end;
$$;

-- ---------- 5b. public page: theme + analytics fields ----------
create or replace function public.website_page_get(p_tenant_slug text, p_slug text default null)
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_tenant public.tenants;
  v_page public.website_pages;
  v_pages jsonb;
  v_sections jsonb;
begin
  select * into v_tenant from public.tenants where slug = lower(btrim(coalesce(p_tenant_slug, '')));
  if v_tenant.id is null then return null; end if;

  if coalesce(btrim(p_slug), '') = '' then
    select * into v_page from public.website_pages
    where tenant_id = v_tenant.id and is_home and status = 'published' and deleted_at is null;
  else
    select * into v_page from public.website_pages
    where tenant_id = v_tenant.id and slug = lower(btrim(p_slug))
      and status = 'published' and deleted_at is null;
  end if;

  if v_page.id is null then return null; end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'slug', slug, 'title', title, 'is_home', is_home
  ) order by is_home desc, title), '[]'::jsonb) into v_pages
  from public.website_pages
  where tenant_id = v_tenant.id and status = 'published' and deleted_at is null;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', id, 'kind', kind, 'content', content, 'position', position
  ) order by position, created_at, id), '[]'::jsonb) into v_sections
  from public.website_sections
  where page_id = v_page.id and is_visible and deleted_at is null;

  return jsonb_build_object(
    'tenant', jsonb_build_object('name', v_tenant.name, 'slug', v_tenant.slug),
    'page', jsonb_build_object(
      'slug', v_page.slug,
      'title', v_page.title,
      'is_home', v_page.is_home,
      'seo_title', v_page.seo_title,
      'seo_description', v_page.seo_description,
      'og_image_url', v_page.og_image_url,
      'theme_preset', v_page.theme_preset,
      'theme_mode', v_page.theme_mode,
      'analytics_id', v_page.analytics_id,
      'pixel_id', v_page.pixel_id,
      'updated_at', v_page.updated_at
    ),
    'pages', v_pages,
    'sections', v_sections
  );
end
$$;

create or replace function public.website_sitemap(p_tenant_slug text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_tenant public.tenants;
  v_pages jsonb;
begin
  select * into v_tenant from public.tenants where slug = lower(btrim(coalesce(p_tenant_slug, '')));
  if v_tenant.id is null then return null; end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'slug', slug, 'is_home', is_home, 'updated_at', updated_at
  ) order by is_home desc, title), '[]'::jsonb) into v_pages
  from public.website_pages
  where tenant_id = v_tenant.id and status = 'published' and deleted_at is null;

  return jsonb_build_object(
    'tenant', jsonb_build_object('name', v_tenant.name, 'slug', v_tenant.slug),
    'pages', v_pages
  );
end
$$;

revoke all on function public.website_page_save(jsonb) from public;
revoke all on function public.website_page_delete(jsonb) from public;
revoke all on function public.website_section_add(jsonb) from public;
revoke all on function public.website_section_update(jsonb) from public;
revoke all on function public.website_section_move(jsonb) from public;
revoke all on function public.website_section_remove(jsonb) from public;
revoke all on function public.website_resequence(uuid) from public;

grant execute on function public.website_page_save(jsonb) to authenticated, service_role;
grant execute on function public.website_page_delete(jsonb) to authenticated, service_role;
grant execute on function public.website_section_add(jsonb) to authenticated, service_role;
grant execute on function public.website_section_update(jsonb) to authenticated, service_role;
grant execute on function public.website_section_move(jsonb) to authenticated, service_role;
grant execute on function public.website_section_remove(jsonb) to authenticated, service_role;
grant execute on function public.website_page_get(text, text) to authenticated, anon, service_role;
grant execute on function public.website_sitemap(text) to authenticated, anon, service_role;

grant execute on function public.website_page_get(text, text) to authenticated, anon, service_role;

-- ---------- 6. theme presets ----------
create or replace function public.theme_preset_apply(p jsonb)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_tenant uuid := (p ->> 'tenant_id')::uuid;
  v_preset text := coalesce(nullif(btrim(coalesce(p ->> 'preset', '')), ''), 'cafe');
  v_mode text := coalesce(nullif(btrim(coalesce(p ->> 'mode', '')), ''), 'light');
  v_tokens jsonb := p -> 'tokens';
  v_name text := coalesce(nullif(btrim(coalesce(p ->> 'name', '')), ''), v_preset);
  v_id uuid;
begin
  if v_preset not in ('fast_food', 'desi_bbq', 'cafe') then
    raise exception 'theme preset is not valid' using errcode = '22023';
  end if;

  if v_mode not in ('light', 'dark') then
    raise exception 'theme mode is not valid' using errcode = '22023';
  end if;

  if v_tokens is null or jsonb_typeof(v_tokens) <> 'object' then
    raise exception 'theme tokens are required' using errcode = '22023';
  end if;

  if not exists (select 1 from public.tenants where id = v_tenant) then
    raise exception 'tenant not found' using errcode = 'P0002';
  end if;

  update public.themes set is_active = false where tenant_id = v_tenant and is_active;

  insert into public.themes (tenant_id, name, tokens, is_active, version)
  values (v_tenant, v_name || ' (' || v_mode || ')', v_tokens, true, 1)
  returning id into v_id;

  return jsonb_build_object('theme_id', v_id, 'preset', v_preset, 'mode', v_mode);
end;
$$;

-- ---------- 7. RLS + no delete ----------
alter table public.website_page_versions enable row level security;

drop policy if exists website_page_versions_all on public.website_page_versions;
create policy website_page_versions_all on public.website_page_versions for all
  using (tenant_id = public.auth_tenant_id())
  with check (tenant_id = public.auth_tenant_id());

drop rule if exists website_page_versions_no_delete on public.website_page_versions;
create rule website_page_versions_no_delete as on delete to public.website_page_versions do instead nothing;

-- ---------- 8. grants ----------
revoke all on function public.website_publish(jsonb) from public;
revoke all on function public.website_rollback(jsonb) from public;
revoke all on function public.website_version_list(jsonb) from public;
revoke all on function public.website_publish_due(jsonb) from public;
revoke all on function public.theme_preset_apply(jsonb) from public;

grant execute on function public.website_publish(jsonb) to service_role;
grant execute on function public.website_rollback(jsonb) to service_role;
grant execute on function public.website_version_list(jsonb) to service_role;
grant execute on function public.website_publish_due(jsonb) to service_role;
grant execute on function public.theme_preset_apply(jsonb) to service_role;
grant execute on function public.website_page_snapshot(uuid) to service_role;
grant execute on function public.website_section_add(jsonb) to service_role;
