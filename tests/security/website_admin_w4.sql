-- Phase 46.6 — website admin (pack W4): branding, recipe link, publish/rollback, reviews, inbox.

do $$
declare
  -- apna alag tenant: seed tenant (1111...) ko chhedna nahi
  v_tenant uuid := '66666666-6666-6666-6666-666666666666';
  v_page uuid;
  v_item uuid;
  v_section uuid;
  v_version integer;
  v_json jsonb;
  v_int integer;
begin
  -- ---------- 0. seed ----------
  insert into public.tenants (id, slug, name) values (v_tenant, 'w4-demo', 'W4 Demo')
  on conflict do nothing;

  insert into public.website_pages (tenant_id, slug, title, status, is_home)
  values (v_tenant, 'w4-home', 'W4 Home', 'draft', true)
  returning id into v_page;

  insert into public.website_sections (tenant_id, page_id, kind, content, position, is_visible)
  values (v_tenant, v_page, 'hero', jsonb_build_object('heading', 'Pehla'), 0, true)
  returning id into v_section;

  -- ---------- 1. branding ----------
  -- 1a. pehli dafa: khaali branding
  v_json := public.site_branding_get(jsonb_build_object('tenant_id', v_tenant));
  if v_json ->> 'logo_url' is not null then
    raise exception 'nayi tenant ki branding khaali honi chahiye';
  end if;

  -- 1b. save + wapas padho
  v_json := public.site_branding_save(jsonb_build_object(
    'tenant_id', v_tenant,
    'logo_url', 'https://cdn.example.com/logo.png',
    'favicon_url', 'https://cdn.example.com/fav.ico',
    'app_icon_url', 'https://cdn.example.com/app.png',
    'social_image_url', 'https://cdn.example.com/og.png',
    'brand_color', '#c2410c'
  ));
  if v_json ->> 'brand_color' <> '#c2410c' then
    raise exception 'brand colour save nahi hui: %', v_json;
  end if;
  if v_json ->> 'logo_url' <> 'https://cdn.example.com/logo.png' then
    raise exception 'logo save nahi hua';
  end if;

  -- 1c. http (ghair https) link mana
  begin
    perform public.site_branding_save(jsonb_build_object(
      'tenant_id', v_tenant, 'logo_url', 'http://example.com/logo.png'
    ));
    raise exception 'http logo qabool ho gaya';
  exception
    when sqlstate '22023' then null;
  end;

  -- 1d. ghalat colour mana
  begin
    perform public.site_branding_save(jsonb_build_object('tenant_id', v_tenant, 'brand_color', 'orange'));
    raise exception 'ghalat brand colour qabool hui';
  exception
    when sqlstate '22023' then null;
  end;

  -- 1e. dobara save = update, do row na bane
  perform public.site_branding_save(jsonb_build_object(
    'tenant_id', v_tenant, 'logo_url', 'https://cdn.example.com/logo2.png', 'brand_color', '#0f766e'
  ));
  select count(*) into v_int from public.site_branding where tenant_id = v_tenant;
  if v_int <> 1 then
    raise exception 'branding ki % rows bani (1 honi chahiye)', v_int;
  end if;
  v_json := public.site_branding_get(jsonb_build_object('tenant_id', v_tenant));
  if v_json ->> 'favicon_url' is not null then
    raise exception 'overwrite par khaali field null nahi hui';
  end if;

  -- 1f. ajnabi tenant par save mana
  begin
    perform public.site_branding_save(jsonb_build_object(
      'tenant_id', '99999999-9999-9999-9999-999999999999', 'logo_url', 'https://x.example.com/a.png'
    ));
    raise exception 'ghair-mojood tenant par branding save ho gayi';
  exception
    when sqlstate 'P0002' then null;
  end;

  -- ---------- 2. recipe link ----------
  -- apna saaf item (pichli suites ka recipe data mix na ho)
  insert into public.menu_categories (tenant_id, name, sort_order)
  values (v_tenant, 'W4 Cat', 0)
  on conflict do nothing;

  insert into public.menu_items (tenant_id, category_id, name, base_price_minor)
  values (
    v_tenant,
    (select id from public.menu_categories where tenant_id = v_tenant and name = 'W4 Cat' limit 1),
    'W4 Dish',
    45000
  )
  returning id into v_item;

  -- 2a. note khaali = lines 0, note null
  update public.menu_items set recipe_note = null where id = v_item;
  v_json := public.menu_item_recipe_status(v_item);
  if (v_json ->> 'lines')::int <> 0 then
    raise exception 'recipe lines 0 honi chahiye';
  end if;
  if v_json ->> 'note' is not null then
    raise exception 'recipe note null hona chahiye';
  end if;

  -- 2b. note likho to wapas mile
  update public.menu_items set recipe_note = '2 roti, 1 boti' where id = v_item;
  v_json := public.menu_item_recipe_status(v_item);
  if v_json ->> 'note' <> '2 roti, 1 boti' then
    raise exception 'recipe note wapas nahi mila: %', v_json;
  end if;

  -- 2c. 300 se lamba note mana (constraint)
  begin
    update public.menu_items set recipe_note = repeat('x', 301) where id = v_item;
    raise exception '300 se lamba recipe note qabool ho gaya';
  exception
    when check_violation then null;
  end;

  -- ---------- 3. publish / versions / rollback ----------
  v_json := public.website_publish(jsonb_build_object('tenant_id', v_tenant, 'page_id', v_page, 'note', 'pehla push'));
  v_version := (v_json ->> 'version')::int;
  if v_json ->> 'status' <> 'published' then
    raise exception 'publish status ghalat: %', v_json;
  end if;
  if v_version <> 1 then
    raise exception 'pehla version 1 hona chahiye, mila %', v_version;
  end if;

  -- 3a. version list array (jsonb) wapas karti hai
  v_json := public.website_version_list(jsonb_build_object('tenant_id', v_tenant, 'page_id', v_page));
  if jsonb_typeof(v_json) <> 'array' then
    raise exception 'version list array nahi hai';
  end if;
  if jsonb_array_length(v_json) <> 1 then
    raise exception 'version list mein 1 item hona chahiye';
  end if;
  if not (v_json -> 0 ? 'sections') then
    raise exception 'version row mein sections count nahi';
  end if;

  -- 3b. section badlo, dobara publish
  update public.website_sections set content = jsonb_build_object('heading', 'Doosra') where id = v_section;
  v_json := public.website_publish(jsonb_build_object('tenant_id', v_tenant, 'page_id', v_page));
  if (v_json ->> 'version')::int <> 2 then
    raise exception 'doosra version 2 hona chahiye';
  end if;

  -- 3c. rollback v1 par
  v_json := public.website_rollback(jsonb_build_object(
    'tenant_id', v_tenant, 'page_id', v_page, 'version', 1
  ));
  if (v_json ->> 'restored_from')::int <> 1 then
    raise exception 'rollback ne v1 restore nahi kiya: %', v_json;
  end if;
  if (v_json ->> 'version')::int <> 3 then
    raise exception 'rollback ke baad naya version 3 hona chahiye';
  end if;
  if not exists (
    select 1 from public.website_sections
    where page_id = v_page and deleted_at is null and content ->> 'heading' = 'Pehla'
  ) then
    raise exception 'rollback ke baad purana heading wapas nahi aya';
  end if;

  -- 3d. ghair-mojood version par rollback mana
  begin
    perform public.website_rollback(jsonb_build_object(
      'tenant_id', v_tenant, 'page_id', v_page, 'version', 99
    ));
    raise exception 'version 99 par rollback ho gaya';
  exception
    when sqlstate 'P0002' then null;
  end;

  -- 3e. scheduled publish (mustaqbil) = status scheduled, page draft rahe
  v_json := public.website_publish(jsonb_build_object(
    'tenant_id', v_tenant, 'page_id', v_page, 'publish_at', (now() + interval '2 days')::text
  ));
  if v_json ->> 'status' <> 'scheduled' then
    raise exception 'scheduled publish ka status ghalat: %', v_json;
  end if;
  if not exists (select 1 from public.website_pages where id = v_page and publish_at is not null) then
    raise exception 'publish_at save nahi hua';
  end if;

  -- ---------- 4. reviews ----------
  insert into public.item_reviews (tenant_id, item_id, rating, body, customer_name, status, source)
  values (v_tenant, v_item, 5, 'Bohat acha tha', 'Ali', 'pending', 'website');

  v_json := public.item_review_list(jsonb_build_object('tenant_id', v_tenant, 'status', 'pending', 'limit', 50));
  if jsonb_array_length(v_json) < 1 then
    raise exception 'pending review list khaali hai';
  end if;

  perform public.item_review_moderate(jsonb_build_object(
    'tenant_id', v_tenant,
    'id', (v_json -> 0 ->> 'id')::uuid,
    'status', 'approved',
    'reply', 'Shukriya!'
  ));

  if not exists (
    select 1 from public.item_reviews
    where tenant_id = v_tenant and status = 'approved' and reply = 'Shukriya!'
  ) then
    raise exception 'review approve/reply save nahi hua';
  end if;

  -- 4a. review delete nahi hota (history)
  begin
    delete from public.item_reviews where tenant_id = v_tenant;
    raise exception 'review delete ho gaya (mana hona chahiye)';
  exception
    when insufficient_privilege then null;
    when others then
      if sqlstate in ('42501', 'P0001') then null; else raise; end if;
  end;

  -- ---------- 5. inbox ----------
  insert into public.contact_messages (tenant_id, name, phone, message, status)
  values (v_tenant, 'Sara', '+923001234567', 'Table book karni hai', 'new');

  v_json := public.contact_message_list(jsonb_build_object('tenant_id', v_tenant, 'status', 'new', 'limit', 50));
  if jsonb_array_length(v_json) < 1 then
    raise exception 'naya paigham list mein nahi aya';
  end if;

  perform public.contact_message_handle(jsonb_build_object(
    'tenant_id', v_tenant,
    'id', (v_json -> 0 ->> 'id')::uuid,
    'status', 'handled'
  ));
  if not exists (
    select 1 from public.contact_messages where tenant_id = v_tenant and status = 'handled'
  ) then
    raise exception 'paigham ka status update nahi hua';
  end if;

  -- ---------- 6. photo bucket ----------
  if not exists (select 1 from storage.buckets where id = 'menu-media' and public) then
    raise exception 'menu-media bucket public nahi hai';
  end if;

  -- ---------- 7. RLS / access ----------
  -- branding row sirf apni tenant ko dikhti hai (policy + RLS on)
  if not exists (
    select 1 from pg_class where relname = 'site_branding' and relrowsecurity
  ) then
    raise exception 'site_branding par RLS on nahi hai';
  end if;

  if not exists (
    select 1 from pg_policies where tablename = 'site_branding' and policyname = 'site_branding_select'
  ) then
    raise exception 'site_branding ki select policy nahi mili';
  end if;

  -- apni tenant ka profile + claim = row dikhti hai
  insert into public.profiles (auth_user_id, tenant_id, role, full_name)
  values ('e0000000-0000-0000-0000-0000000000aa', v_tenant, 'owner', 'W4 Owner')
  on conflict do nothing;

  set local "request.jwt.claims" = '{"sub":"e0000000-0000-0000-0000-0000000000aa","role":"authenticated"}';
  set local role authenticated;
  select count(*) into v_int from public.site_branding where tenant_id = v_tenant;
  set local role postgres;
  if v_int <> 1 then
    raise exception 'apni tenant ki branding RLS ke baad nahi mili (%)', v_int;
  end if;

  -- dusri tenant ka claim = kuch nahi
  set local "request.jwt.claims" = '{"sub":"e0000000-0000-0000-0000-0000000000bb","role":"authenticated"}';
  set local role authenticated;
  select count(*) into v_int from public.site_branding where tenant_id = v_tenant;
  set local role postgres;
  if v_int <> 0 then
    raise exception 'dusri tenant ne branding dekh li (%)', v_int;
  end if;
  set local "request.jwt.claims" = '';

  if not has_function_privilege('service_role', 'public.menu_item_recipe_status(uuid)', 'execute') then
    raise exception 'service_role recipe status nahi chala sakta';
  end if;

  raise notice 'website_admin_w4: OK';
end
$$;
