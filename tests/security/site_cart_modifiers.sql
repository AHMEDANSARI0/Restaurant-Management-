-- Phase 48.7 — website cart: item modification (modifiers) server par check + price.

do $$
declare
  v_tenant uuid := 'f0000000-0000-0000-0000-000000000001';
  v_branch uuid := 'f0000000-0000-0000-0000-000000000002';
  v_cat uuid := 'f0000000-0000-0000-0000-000000000003';
  v_item uuid := 'f0000000-0000-0000-0000-000000000004';
  v_other uuid := 'f0000000-0000-0000-0000-000000000005';
  v_spice uuid := 'f0000000-0000-0000-0000-000000000010';
  v_extra uuid := 'f0000000-0000-0000-0000-000000000011';
  v_opt_teekha uuid := 'f0000000-0000-0000-0000-000000000021';
  v_opt_cheese uuid := 'f0000000-0000-0000-0000-000000000022';
  v_opt_drink uuid := 'f0000000-0000-0000-0000-000000000023';
  v_out jsonb;
  v_order uuid;
  v_menu jsonb;
  v_names text;
begin
  insert into public.tenants (id, slug, name, status)
  values (v_tenant, 'mod-suite', 'Mod Suite', 'active');

  insert into public.branches (id, tenant_id, name, public_token, online_ordering_enabled)
  values (v_branch, v_tenant, 'Main', 'f0000000-0000-0000-0000-0000000000aa', true);

  insert into public.menu_categories (id, tenant_id, name) values (v_cat, v_tenant, 'Karahi');
  insert into public.menu_items (id, tenant_id, category_id, name, base_price_minor)
  values (v_item, v_tenant, v_cat, 'Karahi', 100000),
         (v_other, v_tenant, v_cat, 'Naan', 3000);

  insert into public.modifier_groups (id, tenant_id, name, min_select, max_select, is_required)
  values (v_spice, v_tenant, 'Spice', 1, 1, true),
         (v_extra, v_tenant, 'Extras', 0, 1, false);

  insert into public.modifier_options (id, tenant_id, group_id, name, price_delta_minor)
  values (v_opt_teekha, v_tenant, v_spice, 'Teekha', 0),
         (v_opt_cheese, v_tenant, v_extra, 'Extra cheese', 15000),
         (v_opt_drink, v_tenant, v_extra, 'Raita', 5000);

  insert into public.item_modifier_groups (tenant_id, item_id, group_id)
  values (v_tenant, v_item, v_spice), (v_tenant, v_item, v_extra);

  -- ---------- 1. site_menu options bhi deta hai ----------
  v_menu := public.site_menu('mod-suite', null, null, 'online');
  if jsonb_array_length(v_menu -> 'items' -> 0 -> 'modifiers') < 1 then
    raise exception 'site_menu mein modifiers nahi aaye: %', v_menu;
  end if;
  if not exists (
    select 1 from jsonb_array_elements(v_menu -> 'items' -> 0 -> 'modifiers') g
    where g ->> 'name' = 'Spice'
      and (g ->> 'min_select')::integer = 1
      and jsonb_array_length(g -> 'options') = 1
  ) then
    raise exception 'Spice group ghalat: %', v_menu -> 'items' -> 0 -> 'modifiers';
  end if;

  -- jis dish se koi group jura hi nahi, us par khaali list
  if jsonb_array_length(v_menu -> 'items' -> 1 -> 'modifiers') <> 0 then
    raise exception 'Naan par bhi modifiers aa gaye: %', v_menu -> 'items' -> 1;
  end if;

  -- ---------- 2. required choice ke baghair order mana ----------
  begin
    perform public.site_place_order(jsonb_build_object(
      'slug', 'mod-suite', 'customer_name', 'Ali', 'customer_phone', '03001234567',
      'order_type', 'takeaway',
      'items', jsonb_build_array(jsonb_build_object('itemId', v_item, 'quantity', 1))
    ));
    raise exception 'required choice ke baghair order ban gaya';
  exception
    when others then
      if sqlerrm not like '%required choice%' then
        raise exception 'ghalat wajah: %', sqlerrm;
      end if;
  end;

  -- ---------- 3. sahi choice: price delta server par judta hai ----------
  v_out := public.site_place_order(jsonb_build_object(
    'slug', 'mod-suite', 'customer_name', 'Ali', 'customer_phone', '03001234567',
    'order_type', 'takeaway',
    'items', jsonb_build_array(jsonb_build_object(
      'itemId', v_item, 'quantity', 2,
      'modifier_option_ids', jsonb_build_array(v_opt_teekha, v_opt_cheese)
    ))
  ));
  -- (100000 + 15000) × 2 = 230000
  if (v_out ->> 'total_minor')::bigint <> 230000 then
    raise exception 'modifier ka price nahi juda: %', v_out;
  end if;

  v_order := (v_out ->> 'order_id')::uuid;
  select string_agg(m.name, ',' order by m.name) into v_names
  from public.order_item_modifiers m
  where m.tenant_id = v_tenant and m.order_item_id in (
    select id from public.order_items where tenant_id = v_tenant and order_id = v_order
  );
  if v_names <> 'Extra cheese,Teekha' then
    raise exception 'modifiers order par likhe nahi gaye: %', v_names;
  end if;
  if (select count(*) from public.order_item_modifiers m where m.tenant_id = v_tenant) <> 2 then
    raise exception 'modifier rows ki ginti ghalat';
  end if;

  -- ---------- 4. doosri dish ka option mana ----------
  begin
    perform public.site_place_order(jsonb_build_object(
      'slug', 'mod-suite', 'customer_name', 'Sara', 'customer_phone', '03009999999',
      'order_type', 'takeaway',
      'items', jsonb_build_array(jsonb_build_object(
        'itemId', v_other, 'quantity', 1,
        'modifier_option_ids', jsonb_build_array(v_opt_teekha)
      ))
    ));
    raise exception 'doosri dish ka option qabool ho gaya';
  exception
    when others then
      if sqlerrm not like '%does not belong%' then
        raise exception 'ghalat wajah: %', sqlerrm;
      end if;
  end;

  -- ---------- 5. max_select se zyada mana ----------
  begin
    perform public.site_place_order(jsonb_build_object(
      'slug', 'mod-suite', 'customer_name', 'Sara', 'customer_phone', '03009999999',
      'order_type', 'takeaway',
      'items', jsonb_build_array(jsonb_build_object(
        'itemId', v_item, 'quantity', 1,
        'modifier_option_ids', jsonb_build_array(v_opt_teekha, v_opt_cheese, v_opt_drink)
      ))
    ));
    raise exception 'max_select se zyada options qabool ho gaye';
  exception
    when others then
      if sqlerrm not like '%too many choices%' then
        raise exception 'ghalat wajah: %', sqlerrm;
      end if;
  end;

  -- ---------- 6. aik hi option do dafa mana ----------
  begin
    perform public.site_place_order(jsonb_build_object(
      'slug', 'mod-suite', 'customer_name', 'Sara', 'customer_phone', '03009999999',
      'order_type', 'takeaway',
      'items', jsonb_build_array(jsonb_build_object(
        'itemId', v_item, 'quantity', 1,
        'modifier_option_ids', jsonb_build_array(v_opt_teekha, v_opt_teekha)
      ))
    ));
    raise exception 'aik hi option do dafa chala';
  exception
    when others then
      if sqlerrm not like '%selected twice%' then
        raise exception 'ghalat wajah: %', sqlerrm;
      end if;
  end;

  -- ---------- 7. unavailable option mana ----------
  update public.modifier_options set is_available = false where id = v_opt_drink;
  begin
    perform public.site_place_order(jsonb_build_object(
      'slug', 'mod-suite', 'customer_name', 'Sara', 'customer_phone', '03009999999',
      'order_type', 'takeaway',
      'items', jsonb_build_array(jsonb_build_object(
        'itemId', v_item, 'quantity', 1,
        'modifier_option_ids', jsonb_build_array(v_opt_teekha, v_opt_drink)
      ))
    ));
    raise exception 'unavailable option qabool ho gaya';
  exception
    when others then
      if sqlerrm not like '%not available%' then
        raise exception 'ghalat wajah: %', sqlerrm;
      end if;
  end;

  -- ---------- 8. modifiers na bhejne par bhi purana raasta chalta hai ----------
  -- (required group na ho to)
  delete from public.item_modifier_groups where item_id = v_item and group_id = v_spice;
  v_out := public.site_place_order(jsonb_build_object(
    'slug', 'mod-suite', 'customer_name', 'Nadia', 'customer_phone', '03551234567',
    'order_type', 'takeaway',
    'items', jsonb_build_array(jsonb_build_object('itemId', v_other, 'quantity', 3))
  ));
  if (v_out ->> 'total_minor')::bigint <> 9000 then
    raise exception 'bina modifier wala order ghalat: %', v_out;
  end if;

  raise notice 'site_cart_modifiers: OK';
end
$$;
