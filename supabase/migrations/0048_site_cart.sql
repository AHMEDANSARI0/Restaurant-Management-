-- ============================================================
--  0048_site_cart.sql
--  Phase 48.3 — website se seedha order.
--
--  Pehle: guest sirf QR link `/m/<token>` se order kar sakta tha. Website par
--  cart tha hi nahi — dish dekh kar order karne ka koi raasta nahi.
--
--  Ab: `/site/<slug>` par cart banta hai, aur teen RPCs:
--    * site_order_context(slug)         — kya order ho sakta hai, areas, hours
--    * site_delivery_quote(slug, area, subtotal) — cart ke live delivery fee
--    * site_place_order(payload)        — asli order, server par price dobara
--                                          ginai jati hai (client ki price par
--                                          bharosa NAHI hota)
--
--  Honest note: payment yahan nahi hota — order "payment pending" khulta hai
--  aur cash/card rider par ya counter par liya jata hai (48.4 mein reference /
--  proof wala raasta aata hai).
-- ============================================================

-- ---------- 1. context ----------
create or replace function public.site_order_context(p_tenant_slug text)
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_tenant public.tenants;
  v_settings public.ordering_settings;
  v_branch public.branches;
  v_areas jsonb;
  v_currency text;
  v_exponent smallint;
begin
  select * into v_tenant from public.tenants where slug = lower(btrim(coalesce(p_tenant_slug, '')));
  if v_tenant.id is null or v_tenant.status in ('suspended', 'cancelled') then
    raise exception 'restaurant not found' using errcode = 'P0002';
  end if;

  select * into v_settings from public.ordering_settings where tenant_id = v_tenant.id;

  select * into v_branch from public.branches
   where tenant_id = v_tenant.id and is_active and online_ordering_enabled
   order by created_at
   limit 1;

  select coalesce(jsonb_agg(distinct z.name order by z.name), '[]'::jsonb) into v_areas
  from public.delivery_zones z
  where z.tenant_id = v_tenant.id and z.is_active and z.deleted_at is null;

  select coalesce(
           (select trim(both '"' from st.value::text)
            from public.settings st
            where st.tenant_id = v_tenant.id and st.scope = 'tenant' and st.key = 'currency'),
           'PKR'
         ) into v_currency;

  v_exponent := case v_currency when 'JPY' then 0 when 'KWD' then 3 else 2 end;

  return jsonb_build_object(
    'can_order', v_branch.id is not null and not coalesce(v_settings.busy_paused, false),
    'branch_name', v_branch.name,
    'online_ordering', coalesce(v_branch.online_ordering_enabled, false),
    'busy', coalesce(v_settings.busy_paused, false),
    'busy_note', v_settings.busy_note,
    'lead_time_minutes', coalesce(v_settings.lead_time_minutes, 20),
    'areas', v_areas,
    'delivers', jsonb_array_length(v_areas) > 0,
    'currency', v_currency,
    'currency_exponent', v_exponent
  );
end
$$;

-- ---------- 2. cart ka delivery quote (server par se, client se nahi) ----------
create or replace function public.site_delivery_quote(
  p_tenant_slug text,
  p_area text,
  p_subtotal_minor bigint
)
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_check jsonb;
  v_subtotal bigint := greatest(coalesce(p_subtotal_minor, 0), 0);
  v_fee bigint;
  v_min bigint;
  v_free bigint;
  v_in_zone boolean;
begin
  v_check := public.site_delivery_check(p_tenant_slug, p_area);

  v_in_zone := (v_check ->> 'in_zone')::boolean;
  v_fee := coalesce((v_check ->> 'fee_minor')::bigint, 0);
  v_min := coalesce((v_check ->> 'min_order_minor')::bigint, 0);
  v_free := (v_check ->> 'free_delivery_minor')::bigint;

  -- free delivery threshold subtotal par lagti hai
  if v_in_zone is true and v_free is not null and v_subtotal >= v_free then
    v_fee := 0;
  end if;

  return jsonb_build_object(
    'in_zone', v_in_zone,
    'fee_minor', case when v_in_zone is true then v_fee else 0 end,
    'min_order_minor', v_min,
    'meets_minimum', v_subtotal >= v_min,
    'free_delivery_minor', v_free,
    'eta_minutes', (v_check ->> 'eta_minutes')::integer,
    'zone_name', v_check ->> 'zone_name',
    'areas', coalesce(v_check -> 'areas', '[]'::jsonb)
  );
end
$$;

-- ---------- 3. asli order ----------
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

  select coalesce(
           (select trim(both '"' from st.value::text)
            from public.settings st
            where st.tenant_id = v_tenant.id and st.scope = 'tenant' and st.key = 'currency'),
           'PKR'
         ) into v_currency;

  v_exponent := case v_currency when 'JPY' then 0 when 'KWD' then 3 else 2 end;

  -- business date tenant ki timezone se (settings na ho to Asia/Karachi)
  select coalesce(
           (select trim(both '"' from st.value::text)
            from public.settings st
            where st.tenant_id = v_tenant.id and st.scope = 'tenant' and st.key = 'timezone'),
           'Asia/Karachi'
         ) into v_tz;
  v_business_date := (now() at time zone v_tz)::date;

  -- har line ka price server par nikala jata hai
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

    v_subtotal := v_subtotal + (v_price * v_qty);
    v_lines := v_lines || jsonb_build_array(jsonb_build_object(
      'menu_item_id', v_item.id,
      'name', v_label,
      'unit_price_minor', v_price,
      'quantity_milli', v_qty * 1000,
      'gross_minor', v_price * v_qty,
      'discount_minor', 0,
      'tax_inclusive', true,
      'tax_minor', 0,
      'total_minor', v_price * v_qty
    ));
    v_count := v_count + 1;
  end loop;

  if v_count = 0 then
    raise exception 'cart is empty' using errcode = '22023';
  end if;

  -- delivery fee/limits zone se (wahi quote jo cart ne dikhaya)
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

  -- yahan `create_order` seedha bulaya jata hai (create_public_order delivery ke liye
  -- lat/lng maangta hai — website par guest se coordinates nahi liye jate; area-based
  -- quote upar ho chuka hai, aur fee bhi wahi lagti hai jo cart ne dikhayi).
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
         delivery_address = case when v_type = 'delivery' then v_address else null end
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
    'lines', v_count
  );
end
$$;

-- ---------- 4. grants ----------
revoke all on function public.site_order_context(text) from public;
revoke all on function public.site_delivery_quote(text, text, bigint) from public;
revoke all on function public.site_place_order(jsonb) from public;

grant execute on function public.site_order_context(text) to anon, authenticated, service_role;
grant execute on function public.site_delivery_quote(text, text, bigint) to anon, authenticated, service_role;
grant execute on function public.site_place_order(jsonb) to anon, authenticated, service_role;
