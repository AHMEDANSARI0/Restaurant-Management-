-- ============================================================
--  0051_site_cart_modifiers.sql
--  Phase 48.7 — website cart mein item modification (modifiers).
--
--  Masla: menu par "Extra cheese", "Teekha", "Half/Full" jaise options maujood thay
--  (POS inhein pehle se use karta tha) magar website ka cart sirf dish + variant
--  janta tha. Guest na choice kar sakta tha, na cart mein kisi line ko badal sakta tha.
--
--  Ab:
--    * `site_menu` har dish ke saath us ke modifier groups/options bhi deta hai.
--    * `site_place_order` har line par `modifier_option_ids` leta hai aur **khud**
--      check karta hai: option usi tenant ka, available, group usi dish se jura hua,
--      min/max select poora. Price delta server par judta hai (browser ki baat par
--      bharosa nahi) aur `order_item_modifiers` mein likha jata hai — KDS/bill par
--      wohi nazar aata hai jo guest ne chuna.
-- ============================================================

-- ---------- 0. site_menu: modifiers bhi ----------
create or replace function public.site_menu(
  p_tenant_slug text,
  p_diet text default null,
  p_free text default null,
  p_channel text default 'online'
)
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_tenant public.tenants;
  v_diet text := nullif(lower(btrim(coalesce(p_diet, ''))), '');
  v_free text := nullif(lower(btrim(coalesce(p_free, ''))), '');
  v_channel text := lower(btrim(coalesce(p_channel, 'online')));
  v_items jsonb;
begin
  select * into v_tenant from public.tenants where slug = lower(btrim(coalesce(p_tenant_slug, '')));
  if v_tenant.id is null or v_tenant.status in ('suspended', 'cancelled') then
    raise exception 'restaurant not found' using errcode = 'P0002';
  end if;

  if v_diet is not null and v_diet not in ('veg', 'vegan', 'gluten_free', 'jain') then
    raise exception 'diet filter is not valid' using errcode = '22023';
  end if;
  if v_free is not null and v_free not in (
    'gluten', 'dairy', 'nuts', 'peanuts', 'egg', 'soy', 'shellfish', 'fish', 'sesame', 'mustard'
  ) then
    raise exception 'allergen filter is not valid' using errcode = '22023';
  end if;
  if v_channel not in ('dine_in', 'takeaway', 'online', 'aggregator') then
    v_channel := 'online';
  end if;

  select coalesce(jsonb_agg(item order by category_sort, item_sort, name), '[]'::jsonb) into v_items
  from (
    select
      jsonb_build_object(
        'id', mi.id,
        'name', mi.name,
        'name_ur', mi.name_ur,
        'category', c.name,
        'category_ur', c.name_ur,
        'price_minor', public.menu_item_effective_price(mi.id, v_channel),
        'available', public.menu_item_available_now(mi.id),
        'photo', (
          select jsonb_build_object(
            'path', m.path,
            'sizes', m.sizes,
            'alt_en', m.alt_en,
            'alt_ur', m.alt_ur
          )
          from public.menu_item_media m
          where m.tenant_id = mi.tenant_id and m.item_id = mi.id and m.is_primary and m.is_active
          limit 1
        ),
        'tags', coalesce((
          select jsonb_agg(t.tag order by t.tag) from public.menu_item_tags t
          where t.tenant_id = mi.tenant_id and t.item_id = mi.id
        ), '[]'::jsonb),
        'allergens', coalesce((
          select jsonb_agg(a.allergen order by a.allergen) from public.menu_item_allergens a
          where a.tenant_id = mi.tenant_id and a.item_id = mi.id
        ), '[]'::jsonb),
        'variants', coalesce((
          select jsonb_agg(jsonb_build_object('id', v.id, 'name_en', v.name_en, 'name_ur', v.name_ur, 'price_minor', v.price_minor)
                           order by v.is_default desc, v.sort_order, v.created_at)
          from public.menu_item_variants v
          where v.tenant_id = mi.tenant_id and v.item_id = mi.id and v.is_active
        ), '[]'::jsonb),
        -- 48.7 — is dish ke choices (POS wale hi groups, magar sirf online-relevant)
        'modifiers', coalesce((
          select jsonb_agg(
                   jsonb_build_object(
                     'id', g.id,
                     'name', g.name,
                     'name_ur', g.name_ur,
                     'min_select', g.min_select,
                     'max_select', g.max_select,
                     'is_required', g.is_required,
                     'options', coalesce((
                       select jsonb_agg(
                                jsonb_build_object(
                                  'id', o.id,
                                  'name', o.name,
                                  'name_ur', o.name_ur,
                                  'price_delta_minor', o.price_delta_minor
                                ) order by o.sort_order, o.name
                              )
                       from public.modifier_options o
                       where o.tenant_id = g.tenant_id and o.group_id = g.id and o.is_available
                     ), '[]'::jsonb)
                   ) order by l.sort_order, g.name
                 )
          from public.item_modifier_groups l
          join public.modifier_groups g on g.id = l.group_id and g.tenant_id = l.tenant_id
          where l.tenant_id = mi.tenant_id and l.item_id = mi.id and g.is_active
        ), '[]'::jsonb)
      ) as item,
      c.sort_order as category_sort,
      mi.sort_order as item_sort,
      mi.name
    from public.menu_items mi
    join public.menu_categories c on c.id = mi.category_id and c.tenant_id = mi.tenant_id
    where mi.tenant_id = v_tenant.id
      and mi.is_active
      and c.is_active
      and (
        v_diet is null
        or exists (
          select 1 from public.menu_item_tags t
          where t.tenant_id = mi.tenant_id and t.item_id = mi.id and t.tag = v_diet
        )
      )
      and (
        v_free is null
        or not exists (
          select 1 from public.menu_item_allergens a
          where a.tenant_id = mi.tenant_id and a.item_id = mi.id and a.allergen = v_free
        )
      )
    order by c.sort_order, mi.sort_order, mi.name
    limit 200
  ) rows;

  return jsonb_build_object(
    'items', v_items,
    'count', jsonb_array_length(v_items),
    'diet', v_diet,
    'free', v_free,
    'channel', v_channel
  );
end
$$;

-- ---------- 1. slots + OTP + modifiers ke saath site_place_order ----------
create or replace function public.site_place_order(p jsonb)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_slug text := lower(btrim(coalesce(p ->> 'slug', '')));
  v_tenant public.tenants;
  v_branch public.branches;
  v_settings public.ordering_settings;
  v_name text := btrim(coalesce(p ->> 'customer_name', ''));
  v_phone text := btrim(coalesce(p ->> 'customer_phone', ''));
  v_type text := coalesce(nullif(btrim(coalesce(p ->> 'order_type', '')), ''), 'takeaway');
  v_area text := btrim(coalesce(p ->> 'area', ''));
  v_address text := btrim(coalesce(p ->> 'address', ''));
  v_notes text := btrim(coalesce(p ->> 'notes', ''));
  v_items jsonb := coalesce(p -> 'items', '[]'::jsonb);
  v_lines jsonb := '[]'::jsonb;
  v_line jsonb;
  v_item public.menu_items;
  v_variant public.menu_item_variants;
  v_price bigint;
  v_qty integer;
  v_subtotal bigint := 0;
  v_fee bigint := 0;
  v_total bigint;
  v_quote jsonb;
  v_created record;
  v_label text;
  v_currency text;
  v_exponent smallint;
  v_tz text;
  v_business_date date;
  v_public_token uuid;
  v_count integer := 0;
  v_slot timestamptz;
  v_threshold bigint;
  v_challenge uuid;
  v_otp public.order_otp;
  v_otp_code text := btrim(coalesce(p ->> 'otp_code', ''));
  v_phone_hash text := btrim(coalesce(p ->> 'phone_hash', ''));
  -- 48.7 — per-line modifiers
  v_opt_raw jsonb;
  v_opt public.modifier_options;
  v_group public.modifier_groups;
  v_opt_id text;
  v_mods jsonb;
  v_mod_delta bigint;
  v_seen_ids jsonb;
  v_seen_groups jsonb;
  v_chosen integer;
begin
  select * into v_tenant from public.tenants where slug = v_slug;
  if v_tenant.id is null or v_tenant.status in ('suspended', 'cancelled') then
    raise exception 'restaurant not found' using errcode = 'P0002';
  end if;

  select * into v_settings from public.ordering_settings where tenant_id = v_tenant.id;
  if coalesce(v_settings.busy_paused, false) then
    raise exception 'kitchen is paused right now' using errcode = '23514';
  end if;

  select * into v_branch from public.branches
   where tenant_id = v_tenant.id and is_active and online_ordering_enabled
   order by created_at
   limit 1;

  if v_branch.id is null then
    raise exception 'online ordering is turned off for this restaurant' using errcode = '23514';
  end if;

  if v_type not in ('delivery', 'takeaway', 'pickup', 'dine_in') then
    raise exception 'unknown order type %', v_type using errcode = '22023';
  end if;

  if length(v_name) < 2 then
    raise exception 'a name is required for online orders' using errcode = '23514';
  end if;

  if length(regexp_replace(v_phone, '\D', '', 'g')) < 7 then
    raise exception 'a phone number is required for online orders' using errcode = '23514';
  end if;

  if jsonb_typeof(v_items) <> 'array' or jsonb_array_length(v_items) = 0 then
    raise exception 'cart is empty' using errcode = '22023';
  end if;

  if jsonb_array_length(v_items) > 40 then
    raise exception 'too many lines in one order (max 40)' using errcode = '22023';
  end if;

  if v_type = 'delivery' then
    if length(v_address) < 6 then
      raise exception 'a delivery address is required' using errcode = '23514';
    end if;
    if v_area = '' then
      raise exception 'a delivery area is required' using errcode = '23514';
    end if;
  end if;

  -- slot: maazi ya 14 din se aage nahi
  v_slot := public.public_order_slot_check(nullif(btrim(coalesce(p ->> 'requested_for', '')), '')::timestamptz);

  select coalesce(
           (select trim(both '"' from st.value::text)
            from public.settings st
            where st.tenant_id = v_tenant.id and st.scope = 'tenant' and st.key = 'currency'),
           'PKR'
         ) into v_currency;

  v_exponent := case v_currency when 'JPY' then 0 when 'KWD' then 3 else 2 end;

  select coalesce(
           (select trim(both '"' from st.value::text)
            from public.settings st
            where st.tenant_id = v_tenant.id and st.scope = 'tenant' and st.key = 'timezone'),
           'Asia/Karachi'
         ) into v_tz;
  v_business_date := (now() at time zone v_tz)::date;

  for v_line in select * from jsonb_array_elements(v_items) loop
    continue when (v_line ->> 'itemId') is null and (v_line ->> 'item_id') is null;

    v_qty := coalesce((coalesce(v_line ->> 'quantity', v_line ->> 'qty'))::integer, 0);
    if v_qty < 1 or v_qty > 99 then
      raise exception 'quantity must be between 1 and 99' using errcode = '22023';
    end if;

    select * into v_item from public.menu_items
     where id = coalesce(v_line ->> 'itemId', v_line ->> 'item_id')::uuid
       and tenant_id = v_tenant.id
       and is_active;

    if v_item.id is null or not public.menu_item_available_now(v_item.id) then
      raise exception 'a dish in the cart is not available right now' using errcode = '23514';
    end if;

    v_price := public.menu_item_effective_price(v_item.id, 'online');
    v_label := v_item.name;

    if nullif(btrim(coalesce(v_line ->> 'variantId', v_line ->> 'variant_id', '')), '') is not null then
      select * into v_variant from public.menu_item_variants
       where id = (coalesce(v_line ->> 'variantId', v_line ->> 'variant_id'))::uuid
         and tenant_id = v_tenant.id
         and item_id = v_item.id
         and is_active;

      if v_variant.id is null then
        raise exception 'variant is not valid for this dish' using errcode = '22023';
      end if;

      v_price := v_variant.price_minor;
      v_label := v_item.name || ' — ' || v_variant.name_en;
    end if;

    -- ---------- 48.7 modifiers (choice) ----------
    v_mods := '[]'::jsonb;
    v_mod_delta := 0;
    v_seen_ids := '[]'::jsonb;
    v_seen_groups := '{}'::jsonb;

    for v_opt_raw in
      select * from jsonb_array_elements(
        case
          when jsonb_typeof(coalesce(v_line -> 'modifier_option_ids', 'null'::jsonb)) = 'array'
            then coalesce(v_line -> 'modifier_option_ids', '[]'::jsonb)
          when jsonb_typeof(coalesce(v_line -> 'modifiers', 'null'::jsonb)) = 'array'
            then coalesce(v_line -> 'modifiers', '[]'::jsonb)
          else '[]'::jsonb
        end
      )
    loop
      v_opt_id := case
        when jsonb_typeof(v_opt_raw) = 'string' then trim(both '"' from v_opt_raw::text)
        else coalesce(
          nullif(btrim(coalesce(v_opt_raw ->> 'optionId', '')), ''),
          nullif(btrim(coalesce(v_opt_raw ->> 'option_id', '')), ''),
          nullif(btrim(coalesce(v_opt_raw ->> 'modifier_option_id', '')), ''),
          nullif(btrim(coalesce(v_opt_raw ->> 'id', '')), '')
        )
      end;

      continue when v_opt_id is null or v_opt_id = '';

      if v_seen_ids ? v_opt_id then
        raise exception 'the same option was selected twice' using errcode = '22023';
      end if;

      select * into v_opt from public.modifier_options
       where id = v_opt_id::uuid and tenant_id = v_tenant.id and is_available;

      if v_opt.id is null then
        raise exception 'a selected option is not available right now' using errcode = '23514';
      end if;

      select * into v_group from public.modifier_groups
       where id = v_opt.group_id and tenant_id = v_tenant.id and is_active;

      if v_group.id is null then
        raise exception 'a selected option is not available right now' using errcode = '23514';
      end if;

      if not exists (
        select 1 from public.item_modifier_groups l
         where l.tenant_id = v_tenant.id and l.item_id = v_item.id and l.group_id = v_group.id
      ) then
        raise exception 'a selected option does not belong to this dish' using errcode = '22023';
      end if;

      v_seen_ids := v_seen_ids || jsonb_build_array(v_opt_id);
      v_seen_groups := jsonb_set(
        v_seen_groups,
        array[v_group.id::text],
        to_jsonb(coalesce((v_seen_groups ->> v_group.id::text)::integer, 0) + 1)
      );
      v_mod_delta := v_mod_delta + coalesce(v_opt.price_delta_minor, 0);
      v_mods := v_mods || jsonb_build_array(jsonb_build_object(
        'modifier_option_id', v_opt.id,
        'name', v_opt.name,
        'price_delta_minor', coalesce(v_opt.price_delta_minor, 0),
        'quantity', 1
      ));
    end loop;

    -- har group ke min/max (required choice chhoot na jaye)
    for v_group in
      select g.* from public.item_modifier_groups l
        join public.modifier_groups g on g.id = l.group_id and g.tenant_id = l.tenant_id
       where l.tenant_id = v_tenant.id and l.item_id = v_item.id and g.is_active
    loop
      v_chosen := coalesce((v_seen_groups ->> v_group.id::text)::integer, 0);
      if v_chosen < v_group.min_select then
        raise exception 'a required choice is missing for %', v_group.name using errcode = '23514';
      end if;
      if v_chosen > v_group.max_select then
        raise exception 'too many choices for %', v_group.name using errcode = '22023';
      end if;
    end loop;

    v_subtotal := v_subtotal + ((v_price + v_mod_delta) * v_qty);
    v_lines := v_lines || jsonb_build_array(jsonb_build_object(
      'menu_item_id', v_item.id,
      'name', v_label,
      'unit_price_minor', v_price,
      'quantity_milli', v_qty * 1000,
      'gross_minor', (v_price + v_mod_delta) * v_qty,
      'discount_minor', 0,
      'tax_inclusive', true,
      'tax_minor', 0,
      'total_minor', (v_price + v_mod_delta) * v_qty,
      'modifiers', v_mods
    ));
    v_count := v_count + 1;
  end loop;

  if v_count = 0 then
    raise exception 'cart is empty' using errcode = '22023';
  end if;

  if v_type = 'delivery' then
    v_quote := public.site_delivery_quote(v_slug, v_area, v_subtotal);
    if (v_quote ->> 'in_zone')::boolean is false then
      raise exception 'we do not deliver to this area' using errcode = '23514';
    end if;
    if (v_quote ->> 'meets_minimum')::boolean is false then
      raise exception 'order is below the minimum for this area' using errcode = '23514';
    end if;
    v_fee := coalesce((v_quote ->> 'fee_minor')::bigint, 0);
  end if;

  v_total := v_subtotal + v_fee;

  -- ---------- OTP gate (raqam barhi ho to lazmi) ----------
  v_threshold := coalesce(v_settings.otp_threshold_minor, 500000);
  if v_threshold > 0 and v_total >= v_threshold then
    v_challenge := nullif(btrim(coalesce(p ->> 'otp_challenge_id', '')), '')::uuid;

    if v_challenge is null or v_otp_code = '' then
      raise exception 'otp is required for this amount' using errcode = '23514';
    end if;

    select * into v_otp from public.order_otp
     where id = v_challenge and tenant_id = v_tenant.id;

    if v_otp.id is null then
      raise exception 'otp challenge not found' using errcode = 'P0002';
    end if;
    if v_otp.consumed_at is not null then
      raise exception 'otp code already used' using errcode = '22023';
    end if;
    if v_otp.expires_at < now() then
      raise exception 'otp code expired' using errcode = '22023';
    end if;
    if v_otp.attempts >= 5 then
      raise exception 'too many otp attempts' using errcode = '22023';
    end if;
    -- phone hash laazmi hai: warna koi bhi challenage ka code doosre number par laga deta.
    if v_phone_hash = '' or v_otp.phone_hash <> v_phone_hash then
      raise exception 'otp was issued for another number' using errcode = '22023';
    end if;

    if v_otp.code_hash <> md5(v_otp_code) then
      update public.order_otp set attempts = attempts + 1 where id = v_challenge;
      raise exception 'otp code is wrong' using errcode = '22023';
    end if;

    update public.order_otp
       set consumed_at = now(), attempts = attempts + 1
     where id = v_challenge;
  end if;

  select * into v_created from public.create_order(jsonb_build_object(
    'tenant_id', v_tenant.id,
    'branch_id', v_branch.id,
    'business_date', v_business_date,
    'order_type', v_type,
    'status', 'sent_to_kitchen',
    'source', 'website',
    'customer_name', v_name,
    'customer_phone', v_phone,
    'table_label', null,
    'notes', nullif(
      concat_ws(' | ',
        nullif(v_notes, ''),
        case when v_type = 'delivery' then 'Area: ' || v_area end,
        case when v_type = 'delivery' then 'Address: ' || v_address end
      ), ''),
    'currency', v_currency,
    'currency_exponent', v_exponent,
    'tax_mode', 'inclusive',
    'subtotal_minor', v_subtotal,
    'discount_minor', 0,
    'service_charge_minor', 0,
    'tax_minor', 0,
    'tip_minor', 0,
    'rounding_minor', 0,
    'total_minor', v_total,
    'client_order_id', gen_random_uuid(),
    'idempotency_key', gen_random_uuid(),
    'lines', v_lines
  )) c;

  update public.orders
     set public_token = gen_random_uuid(),
         delivery_fee_minor = v_fee,
         delivery_address = case when v_type = 'delivery' then v_address else null end,
         requested_for = v_slot
   where id = v_created.order_id
  returning public_token into v_public_token;

  return jsonb_build_object(
    'order_id', v_created.order_id,
    'order_number', v_created.order_number,
    'public_token', v_public_token,
    'subtotal_minor', v_subtotal,
    'delivery_fee_minor', v_fee,
    'total_minor', v_total,
    'currency', v_currency,
    'order_type', v_type,
    'requested_for', v_slot,
    'lines', v_count
  );
end
$$;

-- ---------- 2. public_order_status: slot bhi ----------
create or replace function public.public_order_status(p_token uuid)
returns jsonb
language sql stable security definer set search_path = public
as $$
  select jsonb_build_object(
    'order_number', o.order_number,
    'status', o.status,
    'order_type', o.order_type,
    'table_label', o.table_label,
    'currency', o.currency,
    'currency_exponent', o.currency_exponent,
    'total_minor', o.total_minor,
    'placed_at', o.created_at,
    'requested_for', o.requested_for,
    'branch_name', b.name,
    'tenant_name', t.name,
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
        'name', i.name,
        'quantity_milli', i.quantity_milli,
        'total_minor', i.total_minor
      ) order by i.line_no)
      from public.order_items i
      where i.order_id = o.id
    ), '[]'::jsonb)
  )
  from public.orders o
  join public.branches b on b.id = o.branch_id
  join public.tenants t on t.id = o.tenant_id
  where o.public_token = p_token;
$$;

-- ---------- 3. grants (signature waise hi hai) ----------
revoke all on function public.site_menu(text, text, text, text) from public;
revoke all on function public.site_place_order(jsonb) from public;
revoke all on function public.public_order_status(uuid) from public;

grant execute on function public.site_menu(text, text, text, text) to anon, authenticated, service_role;
grant execute on function public.site_place_order(jsonb) to anon, authenticated, service_role;
grant execute on function public.public_order_status(uuid) to anon, authenticated, service_role;
