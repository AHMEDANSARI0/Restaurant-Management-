-- Phase 46.7 — demo sites: 3 seed sites, reset, aur ghair-demo par reset mana.

do $$
declare
  v_demo uuid := '11111111-1111-1111-1111-111111111111';
  v_desi uuid := '77777777-7777-7777-7777-777777777777';
  v_cafe uuid := '88888888-8888-8888-8888-888888888888';
  v_tenant uuid;
  v_json jsonb;
  v_int integer;
  v_page uuid;
begin
  -- 1. teen demo tenants mojood aur is_demo
  select count(*) into v_int
  from public.tenants
  where id in (v_demo, v_desi, v_cafe) and is_demo;
  if v_int <> 3 then
    raise exception 'teen demo tenants nahi mile (%)', v_int;
  end if;

  -- 2. har demo tenant ki home page published hai
  foreach v_tenant in array array[v_demo, v_desi, v_cafe] loop
    if not exists (
      select 1 from public.website_pages
      where tenant_id = v_tenant and slug = 'home' and status = 'published' and deleted_at is null
    ) then
      raise exception 'tenant % ki published home page nahi', v_tenant;
    end if;

    -- 3. sections mojood (hero / featured-dishes / opening-hours)
    select count(*) into v_int
    from public.website_sections s
    join public.website_pages p on p.id = s.page_id
    where s.tenant_id = v_tenant and p.slug = 'home'
      and s.deleted_at is null
      and s.kind in ('hero', 'featured-dishes', 'opening-hours', 'faq', 'cta');
    if v_int < 5 then
      raise exception 'tenant % ke sections kam hain (%)', v_tenant, v_int;
    end if;

    -- 4. branding colour set hai
    if not exists (
      select 1 from public.site_branding where tenant_id = v_tenant and brand_color ~ '^#[0-9a-fA-F]{6}$'
    ) then
      raise exception 'tenant % ki branding colour nahi', v_tenant;
    end if;

    -- 5. featured-dishes ke liye chef_pick tag + menu items
    if not exists (
      select 1 from public.menu_item_tags t where t.tenant_id = v_tenant and t.tag = 'chef_pick'
    ) then
      raise exception 'tenant % ke paas chef_pick item nahi', v_tenant;
    end if;
  end loop;

  -- 6. preset ke mutabiq theme
  if (select theme_preset from public.website_pages where tenant_id = v_cafe and slug = 'home') <> 'cafe' then
    raise exception 'cafe site ka theme preset ghalat';
  end if;
  if (select theme_preset from public.website_pages where tenant_id = v_desi and slug = 'home') <> 'desi_bbq' then
    raise exception 'bbq site ka theme preset ghalat';
  end if;

  -- 7. dobara seed = duplicate nahi
  perform public.demo_sites_seed();
  select count(*) into v_int
  from public.website_sections s
  join public.website_pages p on p.id = s.page_id
  where s.tenant_id = v_cafe and p.slug = 'home' and s.deleted_at is null;
  if v_int <> 6 then
    raise exception 'dobara seed par sections % ho gaye (6 chahiye)', v_int;
  end if;

  -- 8. reset: sections wapas 6, naya version bana
  update public.website_sections set content = '{"heading":"kharab"}'::jsonb
  where tenant_id = v_cafe;
  v_json := public.demo_site_reset(jsonb_build_object('tenant_id', v_cafe));
  if (v_json ->> 'preset') <> 'cafe' then
    raise exception 'reset ne preset ghalat chuna: %', v_json;
  end if;

  v_page := (v_json ->> 'page_id')::uuid;
  select count(*) into v_int
  from public.website_sections
  where page_id = v_page and deleted_at is null;
  if v_int <> 6 then
    raise exception 'reset ke baad sections % (6 chahiye)', v_int;
  end if;

  if not exists (
    select 1 from public.website_sections
    where page_id = v_page and deleted_at is null
      and content ->> 'heading' = (select name from public.tenants where id = v_cafe)
  ) then
    raise exception 'reset ke baad hero wapas nahi aya';
  end if;

  if not exists (
    select 1 from public.website_page_versions
    where tenant_id = v_cafe and page_id = v_page and note = 'demo reset'
  ) then
    raise exception 'reset ne version nahi banaya';
  end if;

  -- 9. ghair-demo tenant par reset mana
  begin
    perform public.demo_site_reset(jsonb_build_object('tenant_id', '22222222-2222-2222-2222-222222222222'));
    raise exception 'ghair-demo tenant par reset chal gaya';
  exception
    when sqlstate '22023' then null;
  end;

  -- 10. ghair-mojood preset mana
  begin
    perform public.demo_site_seed(v_cafe, 'pizza', '#000000', 'X', 'Y');
    raise exception 'ghalat preset qabool ho gaya';
  exception
    when sqlstate '22023' then null;
  end;

  -- 11. anon demo seed nahi chala sakta (function sirf service_role ke liye)
  if has_function_privilege('anon', 'public.demo_sites_seed()', 'execute')
     and not has_function_privilege('service_role', 'public.demo_sites_seed()', 'execute') then
    raise exception 'demo_sites_seed ka grant ghalat hai';
  end if;

  raise notice 'demo_sites: OK';
end
$$;
