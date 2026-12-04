-- 0026_website.sql
-- Phase 41: customer website — pages, section registry aur SEO.
--
-- Restaurant ka apna public page: hero, about, menu highlight, gallery, hours,
-- location, CTA, FAQ, text. Har page ka slug, SEO title/description aur OG image.
-- Sections ka tarteeb (position) DB mein gap-free rehta hai: upar/neeche karne par
-- poora page dobara 0..n-1 likha jata hai, is liye kabhi chhed nahi banta.
--
-- Public padhne ke sirf 2 RPC hain (published pages) — tables par anon policy
-- nahi hai, is liye draft ya doosre tenant ka data bahar nahi jata.

do $$
begin
  if to_regclass('public.tenants') is null then
    raise exception '0001_foundation.sql pehle chalayein — tenants mojood nahi'
      using hint = 'Migrations tarteeb se chalayein (0001 → 0026).';
  end if;
end
$$;

create table if not exists public.website_pages (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  slug text not null check (slug ~ '^[a-z0-9](?:[a-z0-9-]{0,48}[a-z0-9])?$'),
  title text not null check (length(btrim(title)) between 1 and 80),
  is_home boolean not null default false,
  status text not null default 'draft' check (status in ('draft', 'published')),
  seo_title text check (seo_title is null or length(btrim(seo_title)) between 1 and 70),
  seo_description text check (seo_description is null or length(btrim(seo_description)) between 1 and 180),
  og_image_url text check (og_image_url is null or og_image_url ~ '^https://'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  unique (tenant_id, id)
);

create unique index if not exists website_pages_slug_idx
  on public.website_pages (tenant_id, slug)
  where deleted_at is null;

create unique index if not exists website_pages_home_idx
  on public.website_pages (tenant_id)
  where is_home and deleted_at is null;

create trigger website_pages_updated_at before update on public.website_pages
  for each row execute function public.set_updated_at();

create table if not exists public.website_sections (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  page_id uuid not null,
  kind text not null check (kind in (
    'hero', 'about', 'menu_highlight', 'gallery', 'hours', 'location', 'cta', 'faq', 'text'
  )),
  position smallint not null default 0 check (position between 0 and 199),
  content jsonb not null default '{}'::jsonb check (jsonb_typeof(content) = 'object'),
  is_visible boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  unique (tenant_id, id),
  foreign key (tenant_id, page_id) references public.website_pages (tenant_id, id) on delete cascade
);

create index if not exists website_sections_page_idx
  on public.website_sections (tenant_id, page_id, position)
  where deleted_at is null;

create trigger website_sections_updated_at before update on public.website_sections
  for each row execute function public.set_updated_at();

alter table public.website_pages enable row level security;
alter table public.website_sections enable row level security;

drop policy if exists website_pages_staff on public.website_pages;
create policy website_pages_staff on public.website_pages for all
  using (tenant_id = public.auth_tenant_id() and public.auth_role() in ('owner', 'manager'))
  with check (tenant_id = public.auth_tenant_id() and public.auth_role() in ('owner', 'manager'));

drop policy if exists website_sections_staff on public.website_sections;
create policy website_sections_staff on public.website_sections for all
  using (tenant_id = public.auth_tenant_id() and public.auth_role() in ('owner', 'manager'))
  with check (tenant_id = public.auth_tenant_id() and public.auth_role() in ('owner', 'manager'));

create or replace function public.website_resequence(p_page uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_ids uuid[];
  v_i integer;
begin
  select array_agg(id order by position, created_at, id) into v_ids
  from public.website_sections
  where page_id = p_page and deleted_at is null;

  if v_ids is null then return; end if;

  for v_i in 1..array_length(v_ids, 1) loop
    update public.website_sections
    set position = (v_i - 1)::smallint
    where id = v_ids[v_i] and position <> (v_i - 1)::smallint;
  end loop;
end
$$;

create or replace function public.website_page_save(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_tenant uuid := (p ->> 'tenant_id')::uuid;
  v_id uuid := nullif(p ->> 'id', '')::uuid;
  v_slug text := lower(btrim(coalesce(p ->> 'slug', '')));
  v_title text := btrim(coalesce(p ->> 'title', ''));
  v_status text := coalesce(nullif(p ->> 'status', ''), 'draft');
  v_row public.website_pages;
begin
  if v_tenant is null then
    raise exception 'tenant_id required' using errcode = '22023';
  end if;
  if v_status not in ('draft', 'published') then
    raise exception 'invalid status: %', v_status using errcode = '22023';
  end if;

  if v_id is null then
    if v_slug = '' then
      raise exception 'slug required' using errcode = '22023';
    end if;
    if v_title = '' then
      raise exception 'title required' using errcode = '22023';
    end if;
    if exists (
      select 1 from public.website_pages
      where tenant_id = v_tenant and slug = v_slug and deleted_at is null
    ) then
      raise exception 'slug already used' using errcode = '23505';
    end if;

    insert into public.website_pages (
      tenant_id, slug, title, is_home, status, seo_title, seo_description, og_image_url
    ) values (
      v_tenant,
      v_slug,
      v_title,
      false,
      v_status,
      nullif(btrim(coalesce(p ->> 'seo_title', '')), ''),
      nullif(btrim(coalesce(p ->> 'seo_description', '')), ''),
      nullif(btrim(coalesce(p ->> 'og_image_url', '')), '')
    ) returning * into v_row;
  else
    select * into v_row from public.website_pages
    where tenant_id = v_tenant and id = v_id and deleted_at is null
    for update;

    if v_row.id is null then
      raise exception 'page not found' using errcode = 'P0002';
    end if;

    if p ? 'is_home' and coalesce((p ->> 'is_home')::boolean, false) then
      update public.website_pages
      set is_home = false
      where tenant_id = v_tenant and id <> v_row.id and is_home and deleted_at is null;
    end if;

    update public.website_pages
    set slug = coalesce(nullif(v_slug, ''), slug),
        title = coalesce(nullif(v_title, ''), title),
        status = v_status,
        is_home = case
          when p ? 'is_home' then coalesce((p ->> 'is_home')::boolean, false)
          else is_home
        end,
        seo_title = case
          when p ? 'seo_title' then nullif(btrim(coalesce(p ->> 'seo_title', '')), '')
          else seo_title
        end,
        seo_description = case
          when p ? 'seo_description' then nullif(btrim(coalesce(p ->> 'seo_description', '')), '')
          else seo_description
        end,
        og_image_url = case
          when p ? 'og_image_url' then nullif(btrim(coalesce(p ->> 'og_image_url', '')), '')
          else og_image_url
        end,
        updated_at = now()
    where id = v_row.id
    returning * into v_row;
  end if;

  if v_row.is_home then
    update public.website_pages
    set is_home = false
    where tenant_id = v_tenant and id <> v_row.id and is_home and deleted_at is null;
  end if;

  if not exists (
    select 1 from public.website_pages
    where tenant_id = v_tenant and is_home and deleted_at is null
  ) then
    update public.website_pages set is_home = true where id = v_row.id;
    v_row.is_home := true;
  end if;

  return jsonb_build_object('id', v_row.id, 'slug', v_row.slug, 'status', v_row.status, 'is_home', v_row.is_home);
end
$$;

create or replace function public.website_page_delete(p jsonb) returns boolean
language plpgsql security definer set search_path = public as $$
declare
  v_tenant uuid := (p ->> 'tenant_id')::uuid;
  v_row public.website_pages;
begin
  select * into v_row from public.website_pages
  where tenant_id = v_tenant and id = (p ->> 'id')::uuid and deleted_at is null
  for update;

  if v_row.id is null then
    raise exception 'page not found' using errcode = 'P0002';
  end if;
  if v_row.is_home then
    raise exception 'home page cannot be removed' using errcode = '22023';
  end if;

  update public.website_pages
  set deleted_at = now(), is_home = false, updated_at = now()
  where id = v_row.id;

  update public.website_sections
  set deleted_at = now(), updated_at = now()
  where page_id = v_row.id and deleted_at is null;

  return true;
end
$$;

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
  if v_kind not in ('hero', 'about', 'menu_highlight', 'gallery', 'hours', 'location', 'cta', 'faq', 'text') then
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

create or replace function public.website_section_update(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_tenant uuid := (p ->> 'tenant_id')::uuid;
  v_row public.website_sections;
  v_content jsonb := p -> 'content';
begin
  select * into v_row from public.website_sections
  where tenant_id = v_tenant and id = (p ->> 'id')::uuid and deleted_at is null
  for update;

  if v_row.id is null then
    raise exception 'section not found' using errcode = 'P0002';
  end if;
  if v_content is not null and jsonb_typeof(v_content) <> 'object' then
    raise exception 'content must be an object' using errcode = '22023';
  end if;

  update public.website_sections
  set content = coalesce(v_content, content),
      is_visible = case
        when p ? 'is_visible' then coalesce((p ->> 'is_visible')::boolean, true)
        else is_visible
      end,
      updated_at = now()
  where id = v_row.id
  returning * into v_row;

  return jsonb_build_object('id', v_row.id, 'kind', v_row.kind, 'is_visible', v_row.is_visible);
end
$$;

create or replace function public.website_section_move(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_tenant uuid := (p ->> 'tenant_id')::uuid;
  v_dir text := coalesce(nullif(p ->> 'direction', ''), 'up');
  v_row public.website_sections;
  v_ids uuid[];
  v_idx integer;
  v_tmp uuid;
  v_i integer;
begin
  if v_dir not in ('up', 'down') then
    raise exception 'invalid direction: %', v_dir using errcode = '22023';
  end if;

  select * into v_row from public.website_sections
  where tenant_id = v_tenant and id = (p ->> 'id')::uuid and deleted_at is null
  for update;

  if v_row.id is null then
    raise exception 'section not found' using errcode = 'P0002';
  end if;

  select array_agg(id order by position, created_at, id) into v_ids
  from public.website_sections
  where page_id = v_row.page_id and deleted_at is null;

  v_idx := array_position(v_ids, v_row.id);

  if v_dir = 'up' and v_idx > 1 then
    v_tmp := v_ids[v_idx - 1];
    v_ids[v_idx - 1] := v_ids[v_idx];
    v_ids[v_idx] := v_tmp;
  elsif v_dir = 'down' and v_idx < array_length(v_ids, 1) then
    v_tmp := v_ids[v_idx + 1];
    v_ids[v_idx + 1] := v_ids[v_idx];
    v_ids[v_idx] := v_tmp;
  end if;

  for v_i in 1..array_length(v_ids, 1) loop
    update public.website_sections
    set position = (v_i - 1)::smallint
    where id = v_ids[v_i] and position <> (v_i - 1)::smallint;
  end loop;

  select position into v_idx from public.website_sections where id = v_row.id;

  return jsonb_build_object('id', v_row.id, 'position', v_idx);
end
$$;

create or replace function public.website_section_remove(p jsonb) returns boolean
language plpgsql security definer set search_path = public as $$
declare
  v_tenant uuid := (p ->> 'tenant_id')::uuid;
  v_row public.website_sections;
begin
  select * into v_row from public.website_sections
  where tenant_id = v_tenant and id = (p ->> 'id')::uuid and deleted_at is null
  for update;

  if v_row.id is null then
    raise exception 'section not found' using errcode = 'P0002';
  end if;

  update public.website_sections
  set deleted_at = now(), updated_at = now()
  where id = v_row.id;

  perform public.website_resequence(v_row.page_id);

  return true;
end
$$;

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
