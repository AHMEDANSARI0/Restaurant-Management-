-- Phase 46.2 — website foundation: publish / rollback / scheduled publish / theme presets.
-- Run order: setup.sql -> 0001 .. 0035 -> this file.

do $$
declare
  v_tenant uuid := '11111111-1111-1111-1111-111111111111';
  v_other uuid := '22222222-2222-2222-2222-222222222222';
  v_page uuid;
  v_json jsonb;
  v_section jsonb;
  v_count int;
  v_version int;
begin
  -- 1. page bana (draft)
  v_json := public.website_page_save(jsonb_build_object(
    'tenant_id', v_tenant,
    'slug', 'w0-home',
    'title', 'W0 Home',
    'status', 'draft'
  ));
  v_page := (v_json ->> 'id')::uuid;
  if v_page is null then
    raise exception 'page save nahi hui';
  end if;

  -- 2. naya kind (how-it-works) ab qabool hai
  v_json := public.website_section_add(jsonb_build_object(
    'tenant_id', v_tenant,
    'page_id', v_page,
    'kind', 'how-it-works',
    'content', jsonb_build_object('heading', 'Kaise order karein', 'body', E'Dish chunein\\nOrder bhejein\\nTayyar hone par le lein')
  ));
  if (v_json ->> 'kind') <> 'how-it-works' then
    raise exception 'naya kind save nahi hua: %', v_json;
  end if;

  -- 3. purana kind bhi chalta rahe
  v_json := public.website_section_add(jsonb_build_object(
    'tenant_id', v_tenant,
    'page_id', v_page,
    'kind', 'hero',
    'content', jsonb_build_object('heading', 'Garrison Biryani')
  ));
  if v_json ->> 'id' is null then
    raise exception 'purana kind toot gaya';
  end if;

  -- 4. galat kind mana
  begin
    perform public.website_section_add(jsonb_build_object(
      'tenant_id', v_tenant, 'page_id', v_page, 'kind', 'rocket', 'content', '{}'::jsonb
    ));
    raise exception 'ghalat kind qabool ho gaya';
  exception
    when sqlstate '22023' then null;
  end;

  -- 5. publish -> version 1 + status published
  v_json := public.website_publish(jsonb_build_object(
    'tenant_id', v_tenant, 'page_id', v_page, 'note', 'pehla publish'
  ));
  if (v_json ->> 'version')::int <> 1 or (v_json ->> 'status') <> 'published' then
    raise exception 'pehla publish ghalat: %', v_json;
  end if;

  if (select status from public.website_pages where id = v_page) <> 'published' then
    raise exception 'page published nahi hua';
  end if;

  -- 6. version list
  v_json := public.website_version_list(jsonb_build_object('tenant_id', v_tenant, 'page_id', v_page));
  if jsonb_array_length(v_json) <> 1 then
    raise exception 'version list ghalat: %', v_json;
  end if;
  if (v_json -> 0 ->> 'sections')::int <> 2 then
    raise exception 'snapshot mein sections ghalat: %', v_json;
  end if;

  -- 7. sections badlein, dobara publish -> version 2
  delete from public.website_sections where page_id = v_page;
  perform public.website_section_add(jsonb_build_object(
    'tenant_id', v_tenant, 'page_id', v_page, 'kind', 'footer',
    'content', jsonb_build_object('heading', 'Garrison', 'phones', '03001234567')
  ));
  v_json := public.website_publish(jsonb_build_object('tenant_id', v_tenant, 'page_id', v_page));
  if (v_json ->> 'version')::int <> 2 then
    raise exception 'doosra publish ghalat: %', v_json;
  end if;

  select count(*) into v_count from public.website_sections where page_id = v_page and deleted_at is null;
  if v_count <> 1 then
    raise exception 'sections delete karne ke baad ginti ghalat: %', v_count;
  end if;

  -- 8. rollback v1 -> sections wapas (2), status published, naya version 3
  v_json := public.website_rollback(jsonb_build_object(
    'tenant_id', v_tenant, 'page_id', v_page, 'version', 1
  ));
  if (v_json ->> 'restored_from')::int <> 1 then
    raise exception 'rollback source ghalat: %', v_json;
  end if;
  v_version := (v_json ->> 'version')::int;

  select count(*) into v_count from public.website_sections where page_id = v_page and deleted_at is null;
  if v_count <> 2 then
    raise exception 'rollback ke baad sections ghalat: %', v_count;
  end if;

  if not exists (
    select 1 from public.website_sections
    where page_id = v_page and kind = 'how-it-works' and deleted_at is null
  ) then
    raise exception 'rollback ne how-it-works wapas nahi kiya';
  end if;

  if v_version <> 3 then
    raise exception 'rollback ke baad version ghalat: %', v_version;
  end if;

  -- 9. ghair-mojood version par rollback mana
  begin
    perform public.website_rollback(jsonb_build_object(
      'tenant_id', v_tenant, 'page_id', v_page, 'version', 99
    ));
    raise exception 'ghair-mojood version par rollback chala';
  exception
    when sqlstate 'P0002' then null;
  end;

  -- 10. scheduled publish: aage ka waqt -> draft + publish_at
  v_json := public.website_publish(jsonb_build_object(
    'tenant_id', v_tenant,
    'page_id', v_page,
    'publish_at', (now() + interval '2 hours')::text
  ));
  if (v_json ->> 'status') <> 'scheduled' then
    raise exception 'scheduled publish ghalat: %', v_json;
  end if;

  -- 11. abhi due nahi -> 0 publish
  v_json := public.website_publish_due(jsonb_build_object('tenant_id', v_tenant));
  if (v_json ->> 'published')::int <> 0 then
    raise exception 'jaldi publish ho gaya: %', v_json;
  end if;

  -- 12. waqt guzar gaya -> cron publish karta hai
  update public.website_pages
     set status = 'draft', publish_at = now() - interval '1 minute'
   where id = v_page;

  v_json := public.website_publish_due(jsonb_build_object('tenant_id', v_tenant));
  if (v_json ->> 'published')::int <> 1 then
    raise exception 'due publish nahi hua: %', v_json;
  end if;

  if (select status from public.website_pages where id = v_page) <> 'published' then
    raise exception 'due publish ke baad status ghalat';
  end if;

  -- ---------- theme presets ----------
  -- 13. preset apply (light)
  v_json := public.theme_preset_apply(jsonb_build_object(
    'tenant_id', v_tenant,
    'preset', 'desi_bbq',
    'mode', 'light',
    'tokens', jsonb_build_object(
      'colors', jsonb_build_object('primary', '#166534', 'background', '#fffdf7'),
      'radius', '0.5rem',
      'fontSans', 'Noto Nastaliq Urdu'
    )
  ));
  if (v_json ->> 'preset') <> 'desi_bbq' then
    raise exception 'preset apply ghalat: %', v_json;
  end if;

  select count(*) into v_count from public.themes where tenant_id = v_tenant and is_active;
  if v_count <> 1 then
    raise exception 'aik waqt par aik hi active theme honi chahiye: %', v_count;
  end if;

  -- 14. doosra preset lagane par purana inactive
  perform public.theme_preset_apply(jsonb_build_object(
    'tenant_id', v_tenant,
    'preset', 'fast_food',
    'mode', 'dark',
    'tokens', jsonb_build_object('colors', jsonb_build_object('primary', '#fb923c'), 'radius', '1rem', 'fontSans', 'system-ui')
  ));

  select count(*) into v_count from public.themes where tenant_id = v_tenant and is_active;
  if v_count <> 1 then
    raise exception 'purana active theme band nahi hua: %', v_count;
  end if;

  select count(*) into v_count from public.themes where tenant_id = v_tenant;
  if v_count < 2 then
    raise exception 'theme history rehni chahiye: %', v_count;
  end if;

  -- 15. ghalat preset / mode / tokens mana
  begin
    perform public.theme_preset_apply(jsonb_build_object(
      'tenant_id', v_tenant, 'preset', 'neon', 'mode', 'light',
      'tokens', jsonb_build_object('colors', '{}'::jsonb)
    ));
    raise exception 'ghalat preset qabool ho gaya';
  exception
    when sqlstate '22023' then null;
  end;

  begin
    perform public.theme_preset_apply(jsonb_build_object(
      'tenant_id', v_tenant, 'preset', 'cafe', 'mode', 'sepia',
      'tokens', jsonb_build_object('colors', '{}'::jsonb)
    ));
    raise exception 'ghalat mode qabool ho gaya';
  exception
    when sqlstate '22023' then null;
  end;

  begin
    perform public.theme_preset_apply(jsonb_build_object(
      'tenant_id', v_tenant, 'preset', 'cafe', 'mode', 'light'
    ));
    raise exception 'tokens ke baghair preset qabool ho gaya';
  exception
    when sqlstate '22023' then null;
  end;

  -- 16. versions delete nahi hoti
  delete from public.website_page_versions where tenant_id = v_tenant;
  select count(*) into v_count from public.website_page_versions where tenant_id = v_tenant;
  if v_count < 4 then
    raise exception 'version history delete ho gayi: %', v_count;
  end if;

  -- 17. doosre tenant ko kuch nahi dikhta
  v_json := public.website_version_list(jsonb_build_object('tenant_id', v_other, 'page_id', v_page));
  if jsonb_array_length(v_json) <> 0 then
    raise exception 'doosre tenant ko versions dikh gaye';
  end if;

  select count(*) into v_count from public.themes where tenant_id = v_other;
  if v_count <> 0 then
    raise exception 'doosre tenant ko themes dikh gayi';
  end if;

  -- 18. snapshot helper page ko sahi pakadta hai
  v_json := public.website_page_snapshot(v_page);
  if (v_json -> 'page' ->> 'slug') <> 'w0-home' then
    raise exception 'snapshot ghalat: %', v_json;
  end if;
  if jsonb_array_length(v_json -> 'sections') < 1 then
    raise exception 'snapshot mein sections nahi';
  end if;
end
$$;
