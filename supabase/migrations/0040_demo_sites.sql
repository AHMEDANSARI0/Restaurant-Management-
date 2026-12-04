-- ============================================================
--  0040_demo_sites.sql
--  Phase 46.7 — demo tenants (pack W5 ka demo hissa):
--    * 3 demo sites: demo (desi restaurant), demo-desi (BBQ), demo-cafe (cafe)
--    * har site: home page + sections + branding + 3-4 menu items
--    * demo_site_reset(): owner demo ke baad site ko wapas asli shakal par le aaye
--  Idempotent: dobara chalane par duplicate nahi banti.
-- ============================================================

-- ---------- 1. demo tenants ----------
insert into public.tenants (id, slug, name, status, is_demo, trial_ends_at) values
  ('77777777-7777-7777-7777-777777777777', 'demo-desi', 'Demo Desi BBQ', 'active', true, now() + interval '90 days'),
  ('88888888-8888-8888-8888-888888888888', 'demo-cafe', 'Demo Cafe', 'active', true, now() + interval '90 days')
on conflict (slug) do nothing;

insert into public.branches (id, tenant_id, name, timezone, business_day_cutoff) values
  ('b7777777-7777-7777-7777-777777777777', '77777777-7777-7777-7777-777777777777', 'BBQ Branch', 'Asia/Karachi', '05:00'),
  ('b8888888-8888-8888-8888-888888888888', '88888888-8888-8888-8888-888888888888', 'Cafe Branch', 'Asia/Karachi', '04:00')
on conflict do nothing;

insert into public.settings (tenant_id, scope, scope_id, key, value, version) values
  ('77777777-7777-7777-7777-777777777777', 'tenant', '', 'currency', '"PKR"', 1),
  ('77777777-7777-7777-7777-777777777777', 'tenant', '', 'tax_mode', '"exclusive"', 1),
  ('88888888-8888-8888-8888-888888888888', 'tenant', '', 'currency', '"PKR"', 1),
  ('88888888-8888-8888-8888-888888888888', 'tenant', '', 'tax_mode', '"exclusive"', 1)
on conflict do nothing;

-- ---------- 2. helper: ek demo site ka poora seed ----------
-- p_tenant  = tenant id
-- p_preset  = 'desi' | 'bbq' | 'cafe'
-- p_colour  = brand colour (#rrggbb)
-- Ye function sirf seed data likhta hai; publish call nahi karta (page seed se hi published hai).
create or replace function public.demo_site_seed(
  p_tenant uuid,
  p_preset text,
  p_colour text,
  p_brand text,
  p_tagline text
)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_page uuid;
  v_home jsonb;
  v_about jsonb;
  v_hours jsonb;
  v_faq jsonb;
  v_cta jsonb;
  v_category uuid;
begin
  if p_preset not in ('desi', 'bbq', 'cafe') then
    raise exception 'unknown demo preset: %', p_preset using errcode = '22023';
  end if;

  -- 2a. home page (published, version 1)
  select id into v_page
  from public.website_pages
  where tenant_id = p_tenant and slug = 'home' and deleted_at is null;

  if v_page is null then
    insert into public.website_pages (
      tenant_id, slug, title, is_home, status, version, theme_preset, theme_mode,
      seo_title, seo_description
    ) values (
      p_tenant, 'home', p_brand, true, 'published', 1,
      case p_preset when 'bbq' then 'desi_bbq' when 'cafe' then 'cafe' else 'fast_food' end,
      'light', p_brand, p_tagline
    )
    returning id into v_page;
  end if;

  -- 2b. sections (content keys wahi jo site-view.tsx padhta hai)
  v_home := jsonb_build_object('heading', p_brand, 'body', p_tagline);
  v_about := jsonb_build_object(
    'heading', 'Hamari kahani',
    'body', 'Chhoti si kitchen se shuru hua safar — aaj bhi har dish taaza banti hai, roz.'
  );
  v_hours := jsonb_build_object(
    'heading', 'Khulne ke auqaat',
    'body', case p_preset
      when 'cafe' then 'Subah 8 baje se raat 11 baje tak' || E'\n' || 'Nashta 8:00 — 11:30' || E'\n' || 'Coffee bar 8:00 — 23:00'
      when 'bbq' then 'Shaam 5 baje se raat 1 baje tak' || E'\n' || 'Live BBQ counter 6:00 — 00:30'
      else 'Dopahar 12 baje se raat 12 baje tak' || E'\n' || 'Friday special 1:00 — 15:00'
    end,
    'note', 'Aakhri order band hone se 30 minute pehle.'
  );
  v_faq := jsonb_build_object(
    'heading', 'Aam sawal',
    'body', 'Table reserve hoti hai?' || E'\n' || 'Haan — WhatsApp par naam likhwa lein.' || E'\n'
      || 'Card chalta hai?' || E'\n' || 'Haan, card, JazzCash aur cash teenon.'
  );
  v_cta := jsonb_build_object(
    'heading', 'Ghar mangwa lein?',
    'body', 'Online order 15 minute mein taiyar.',
    'ctaLabel', 'Order karein',
    'ctaHref', 'menu'
  );

  if not exists (
    select 1 from public.website_sections where page_id = v_page and deleted_at is null
  ) then
    insert into public.website_sections (tenant_id, page_id, kind, position, content, is_visible) values
      (p_tenant, v_page, 'hero', 0, v_home, true),
      (p_tenant, v_page, 'featured-dishes', 1, jsonb_build_object('heading', 'Sab se pasandeeda'), true),
      (p_tenant, v_page, 'about', 2, v_about, true),
      (p_tenant, v_page, 'opening-hours', 3, v_hours, true),
      (p_tenant, v_page, 'faq', 4, v_faq, true),
      (p_tenant, v_page, 'cta', 5, v_cta, true);
  end if;

  -- 2c. branding
  insert into public.site_branding (tenant_id, brand_color, updated_at)
  values (p_tenant, p_colour, now())
  on conflict (tenant_id) do update set brand_color = excluded.brand_color, updated_at = now();

  -- 2d. chhota menu (featured-dishes section isi se bharta hai)
  select id into v_category
  from public.menu_categories
  where tenant_id = p_tenant and name = 'Demo Menu'
  limit 1;

  if v_category is null then
    insert into public.menu_categories (tenant_id, name, sort_order, is_active)
    values (p_tenant, 'Demo Menu', 0, true)
    returning id into v_category;
  end if;

  if not exists (select 1 from public.menu_items where tenant_id = p_tenant and is_active) then
    insert into public.menu_items (tenant_id, category_id, name, base_price_minor, is_available)
    values
      (p_tenant, v_category,
       case p_preset when 'cafe' then 'Cappuccino' when 'bbq' then 'Chicken Tikka' else 'Chicken Karahi' end,
       45000, true),
      (p_tenant, v_category,
       case p_preset when 'cafe' then 'Club Sandwich' when 'bbq' then 'Seekh Kabab (4 pcs)' else 'Mutton Biryani' end,
       65000, true),
      (p_tenant, v_category,
       case p_preset when 'cafe' then 'Chocolate Brownie' when 'bbq' then 'Naan (2 pcs)' else 'Naan (2 pcs)' end,
       25000, true);
  end if;

  -- 2e. pehle item par "chef pick" tag (section ko dikhane ke liye)
  insert into public.menu_item_tags (tenant_id, item_id, tag)
  select p_tenant, mi.id, 'chef_pick'
  from public.menu_items mi
  where mi.tenant_id = p_tenant and mi.is_active
  order by mi.created_at
  limit 1
  on conflict do nothing;

  return jsonb_build_object('tenant_id', p_tenant, 'page_id', v_page, 'preset', p_preset);
end
$$;

-- ---------- 3. teen demo sites ----------
create or replace function public.demo_sites_seed()
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_out jsonb := '[]'::jsonb;
begin
  v_out := v_out || jsonb_build_array(public.demo_site_seed(
    '11111111-1111-1111-1111-111111111111', 'desi', '#c2410c',
    'Demo Restaurant', 'Ghar jaisa khana, shehar ke dil mein.'
  ));

  if exists (select 1 from public.tenants where id = '77777777-7777-7777-7777-777777777777') then
    v_out := v_out || jsonb_build_array(public.demo_site_seed(
      '77777777-7777-7777-7777-777777777777', 'bbq', '#7c2d12',
      'Demo Desi BBQ', 'Koyla, dhuwan aur asli BBQ ka maza.'
    ));
  end if;

  if exists (select 1 from public.tenants where id = '88888888-8888-8888-8888-888888888888') then
    v_out := v_out || jsonb_build_array(public.demo_site_seed(
      '88888888-8888-8888-8888-888888888888', 'cafe', '#0f766e',
      'Demo Cafe', 'Coffee, nashta aur thori si khamoshi.'
    ));
  end if;

  return jsonb_build_object('sites', v_out);
end
$$;

-- ---------- 4. reset ----------
-- Owner demo ke dauraan site kharab kar de to ek click mein wapas.
-- Sirf demo tenants par chalta hai; asli tenant ka data kabhi nahi chhedta.
create or replace function public.demo_site_reset(p jsonb)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_tenant uuid := (p ->> 'tenant_id')::uuid;
  v_preset text := nullif(btrim(coalesce(p ->> 'preset', '')), '');
  v_colour text := coalesce(nullif(btrim(coalesce(p ->> 'colour', '')), ''), '#c2410c');
  v_brand text;
  v_tagline text := coalesce(nullif(btrim(coalesce(p ->> 'tagline', '')), ''), 'Ghar jaisa khana.');
  v_page uuid;
begin
  if not exists (select 1 from public.tenants where id = v_tenant and is_demo) then
    raise exception 'demo reset sirf demo tenant par chalta hai' using errcode = '22023';
  end if;

  -- brand khaali ho to tenant ka naam (site purane naam par wapas)
  v_brand := coalesce(nullif(btrim(coalesce(p ->> 'brand', '')), ''), (select name from public.tenants where id = v_tenant));

  if v_preset is null then
    select case slug when 'demo-cafe' then 'cafe' when 'demo-desi' then 'bbq' else 'desi' end
      into v_preset
    from public.tenants where id = v_tenant;
  end if;

  -- sections soft-delete (history delete nahi — versions rehne dein)
  update public.website_sections
     set deleted_at = now()
   where tenant_id = v_tenant
     and deleted_at is null
     and page_id in (select id from public.website_pages where tenant_id = v_tenant and slug = 'home');

  perform public.demo_site_seed(v_tenant, v_preset, v_colour, v_brand, v_tagline);

  select id into v_page
  from public.website_pages where tenant_id = v_tenant and slug = 'home' and deleted_at is null;

  -- naya published version (taake rollback list mein demo reset bhi nazar aaye)
  perform public.website_publish(jsonb_build_object(
    'tenant_id', v_tenant, 'page_id', v_page, 'note', 'demo reset'
  ));

  return jsonb_build_object('tenant_id', v_tenant, 'page_id', v_page, 'preset', v_preset);
end
$$;

-- ---------- 5. grants ----------
revoke all on function public.demo_site_seed(uuid, text, text, text, text) from public;
revoke all on function public.demo_sites_seed() from public;
revoke all on function public.demo_site_reset(jsonb) from public;

grant execute on function public.demo_site_seed(uuid, text, text, text, text) to service_role;
grant execute on function public.demo_sites_seed() to service_role;
grant execute on function public.demo_site_reset(jsonb) to authenticated, service_role;

-- ---------- 6. seed ab (migration ke waqt hi) ----------
do $$
begin
  perform public.demo_sites_seed();
end $$;
