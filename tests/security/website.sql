-- Phase 41 — customer website: pages, sections, SEO.
-- Run order: setup.sql -> 0001 .. 0026 -> this file.

do $$
declare
  v_tenant uuid := '11111111-1111-1111-1111-111111111111';
  v_other uuid;
  v_home uuid;
  v_about uuid;
  v_s1 uuid;
  v_s2 uuid;
  v_s3 uuid;
  v_page jsonb;
  v_public jsonb;
  v_sitemap jsonb;
  v_positions smallint[];
  v_count integer;
  v_tenant_slug text;
begin
  select slug into v_tenant_slug from public.tenants where id = v_tenant;
  if v_tenant_slug is null then
    raise exception 'seed tenant mojood nahi';
  end if;

  -- 0. saaf shuruaat
  delete from public.website_sections where tenant_id in (v_tenant, '99999999-9999-9999-9999-999999999999');
  delete from public.website_pages where tenant_id in (v_tenant, '99999999-9999-9999-9999-999999999999');

  -- 1. pehla page khud home ban jata hai
  v_page := public.website_page_save(jsonb_build_object(
    'tenant_id', v_tenant,
    'slug', 'home',
    'title', 'Biryani House',
    'status', 'published',
    'seo_description', 'Slow cooked biryani on Tariq Road'
  ));
  v_home := (v_page ->> 'id')::uuid;
  if not (v_page ->> 'is_home')::boolean then
    raise exception 'pehla page home nahi bana';
  end if;

  -- 2. doosra page draft rehta hai
  v_page := public.website_page_save(jsonb_build_object(
    'tenant_id', v_tenant,
    'slug', 'about',
    'title', 'About us',
    'status', 'draft'
  ));
  v_about := (v_page ->> 'id')::uuid;
  if (v_page ->> 'is_home')::boolean then
    raise exception 'doosra page bhi home ban gaya';
  end if;

  v_public := public.website_page_get(v_tenant_slug, 'about');
  if v_public is not null then
    raise exception 'draft page public ko nazar aya';
  end if;

  -- 3. sections tarteeb se lagte hain
  v_s1 := (public.website_section_add(jsonb_build_object(
    'tenant_id', v_tenant, 'page_id', v_home, 'kind', 'hero',
    'content', jsonb_build_object('heading', 'Biryani House', 'body', 'Slow cooked', 'imageUrl', 'https://cdn.test/hero.jpg')
  )) ->> 'id')::uuid;
  v_s2 := (public.website_section_add(jsonb_build_object(
    'tenant_id', v_tenant, 'page_id', v_home, 'kind', 'about',
    'content', jsonb_build_object('heading', 'Our story', 'body', 'Since 1998')
  )) ->> 'id')::uuid;
  v_s3 := (public.website_section_add(jsonb_build_object(
    'tenant_id', v_tenant, 'page_id', v_home, 'kind', 'location',
    'content', jsonb_build_object('heading', 'Find us', 'body', '12 Tariq Road', 'phone', '03001234567')
  )) ->> 'id')::uuid;

  select array_agg(position order by position) into v_positions
  from public.website_sections where page_id = v_home and deleted_at is null;

  if v_positions <> array[0, 1, 2]::smallint[] then
    raise exception 'shuru ki positions ghalat hain: %', v_positions;
  end if;

  -- 4. neeche wala section upar — positions phir bhi 0,1,2
  perform public.website_section_move(jsonb_build_object('tenant_id', v_tenant, 'id', v_s3, 'direction', 'up'));

  select position into v_count from public.website_sections where id = v_s3;
  if v_count <> 1 then
    raise exception 'move up ke baad position 1 nahi hui: %', v_count;
  end if;

  select array_agg(position order by position) into v_positions
  from public.website_sections where page_id = v_home and deleted_at is null;
  if v_positions <> array[0, 1, 2]::smallint[] then
    raise exception 'move ke baad chhed ban gaya: %', v_positions;
  end if;

  -- 5. sab se neeche wala neeche — kuch nahi badalta
  perform public.website_section_move(jsonb_build_object('tenant_id', v_tenant, 'id', v_s2, 'direction', 'down'));
  select array_agg(position order by position) into v_positions
  from public.website_sections where page_id = v_home and deleted_at is null;
  if v_positions <> array[0, 1, 2]::smallint[] then
    raise exception 'bottom move ne positions tor di: %', v_positions;
  end if;

  -- 6. chhupaya hua section public ko nahi milta
  perform public.website_section_update(jsonb_build_object('tenant_id', v_tenant, 'id', v_s3, 'is_visible', false));

  v_public := public.website_page_get(v_tenant_slug, null);
  if (v_public ->> 'page') is null then
    raise exception 'home page public mein nahi mila';
  end if;

  select count(*) into v_count from jsonb_array_elements(v_public -> 'sections');
  if v_count <> 2 then
    raise exception 'hidden section public mein chala gaya: %', v_count;
  end if;

  if (v_public -> 'page' ->> 'slug') <> 'home' then
    raise exception 'nag slug home nahi hai';
  end if;

  -- 7. dikha dene par wapas 3
  perform public.website_section_update(jsonb_build_object('tenant_id', v_tenant, 'id', v_s3, 'is_visible', true));
  v_public := public.website_page_get(v_tenant_slug, null);
  select count(*) into v_count from jsonb_array_elements(v_public -> 'sections');
  if v_count <> 3 then
    raise exception 'show ke baad 3 sections nahi: %', v_count;
  end if;

  -- 8. content object hi ho sakta hai
  begin
    perform public.website_section_update(jsonb_build_object(
      'tenant_id', v_tenant, 'id', v_s1, 'content', jsonb_build_array('nope')
    ));
    raise exception 'array content qabool ho gaya';
  exception when sqlstate '22023' then null;
  end;

  -- 9. ghalat kind mana
  begin
    perform public.website_section_add(jsonb_build_object(
      'tenant_id', v_tenant, 'page_id', v_home, 'kind', 'carousel'
    ));
    raise exception 'ghalat kind qabool ho gayi';
  exception when sqlstate '22023' then null;
  end;

  -- 10. wahi slug dobara mana
  begin
    perform public.website_page_save(jsonb_build_object(
      'tenant_id', v_tenant, 'slug', 'about', 'title', 'About again'
    ));
    raise exception 'duplicate slug qabool ho gayi';
  exception when sqlstate '23505' then null;
  end;

  -- 11. home page delete nahi hota
  begin
    perform public.website_page_delete(jsonb_build_object('tenant_id', v_tenant, 'id', v_home));
    raise exception 'home page delete ho gaya';
  exception when sqlstate '22023' then null;
  end;

  -- 12. gair-home page delete + slug wapas free
  perform public.website_section_add(jsonb_build_object(
    'tenant_id', v_tenant, 'page_id', v_about, 'kind', 'text',
    'content', jsonb_build_object('heading', 'Hello', 'body', 'Some words')
  ));
  perform public.website_page_save(jsonb_build_object(
    'tenant_id', v_tenant, 'id', v_about, 'slug', 'about', 'title', 'About us', 'status', 'published'
  ));

  v_public := public.website_page_get(v_tenant_slug, 'about');
  if v_public is null then
    raise exception 'publish ke baad page public mein nahi';
  end if;

  perform public.website_page_delete(jsonb_build_object('tenant_id', v_tenant, 'id', v_about));

  v_public := public.website_page_get(v_tenant_slug, 'about');
  if v_public is not null then
    raise exception 'delete ke baad page public mein reh gaya';
  end if;

  v_page := public.website_page_save(jsonb_build_object(
    'tenant_id', v_tenant, 'slug', 'about', 'title', 'About us again', 'status', 'published'
  ));
  v_about := (v_page ->> 'id')::uuid;
  if v_about is null then
    raise exception 'delete ke baad slug dobara use nahi hui';
  end if;

  -- 13. doosre tenant ka page is tenant ke saath nahi milta
  insert into public.tenants (id, slug, name)
  values ('99999999-9999-9999-9999-999999999999', 'zzz-other', 'Other Kitchen')
  on conflict (id) do nothing;

  perform public.website_page_save(jsonb_build_object(
    'tenant_id', '99999999-9999-9999-9999-999999999999',
    'slug', 'home',
    'title', 'Other Kitchen',
    'status', 'published'
  ));

  v_public := public.website_page_get(v_tenant_slug, null);
  if (v_public -> 'page' ->> 'title') = 'Other Kitchen' then
    raise exception 'doosre tenant ka page is tenant mein aa gaya';
  end if;

  select count(*) into v_count from jsonb_array_elements(v_public -> 'pages');
  if v_count <> 2 then
    raise exception 'is tenant ke pages ki tadaad ghalat: %', v_count;
  end if;

  -- 14. sitemap sirf published pages deta hai
  perform public.website_page_save(jsonb_build_object(
    'tenant_id', v_tenant, 'slug', 'hidden-draft', 'title', 'Draft page', 'status', 'draft'
  ));

  v_sitemap := public.website_sitemap(v_tenant_slug);
  select count(*) into v_count from jsonb_array_elements(v_sitemap -> 'pages');
  if v_count <> 2 then
    raise exception 'sitemap mein draft aa gaya: %', v_count;
  end if;

  if public.website_sitemap('no-such-restaurant') is not null then
    raise exception 'ghalat slug ke liye sitemap bana';
  end if;

  -- 15. home switch: sirf aik home
  perform public.website_page_save(jsonb_build_object(
    'tenant_id', v_tenant, 'id', v_about, 'slug', 'about', 'title', 'About us again',
    'status', 'published', 'is_home', true
  ));

  select count(*) into v_count from public.website_pages
  where tenant_id = v_tenant and is_home and deleted_at is null;
  if v_count <> 1 then
    raise exception 'home pages aik se ziyada: %', v_count;
  end if;

  -- 16. section remove hone par positions phir bhi gap-free
  perform public.website_section_remove(jsonb_build_object('tenant_id', v_tenant, 'id', v_s2));

  select array_agg(position order by position) into v_positions
  from public.website_sections where page_id = v_home and deleted_at is null;
  if v_positions <> array[0, 1]::smallint[] then
    raise exception 'remove ke baad positions ghalat: %', v_positions;
  end if;

  delete from public.website_sections where tenant_id = '99999999-9999-9999-9999-999999999999';
  delete from public.website_pages where tenant_id = '99999999-9999-9999-9999-999999999999';
  delete from public.website_sections where tenant_id = v_tenant;
  delete from public.website_pages where tenant_id = v_tenant;

  raise notice 'website suite pass';
end
$$;
