-- ============================================================
--  0050_site_slot_otp.sql
--  Phase 48.6 — website order par time slot + risk-based OTP.
--
--  Pehle: `/m/<token>` (QR) par slot aur OTP dono thay, magar website ke
--  checkout se order in dono ko chhoota hua nikal jata tha — customer bina
--  waqt chune, aur bina OTP (jab raqam barhi ho) order laga deta tha.
--
--  Ab `site_place_order`:
--    * `requested_for` (slot) leta hai — maazi ya 14 din se aage ka waqt mana,
--      aur order par `orders.requested_for` likhta hai.
--    * OTP **khud DB mein** check karta hai (sirf UI par nahi):
--      raqam `ordering_settings.otp_threshold_minor` se barhi ho to verified
--      challenge lazmi hai — warna order nahi banta. Code aik dafa chalta hai,
--      ghalat code par attempt ginti barhti hai (brute force ka rukh band).
--
--  `public_order_status` ab slot bhi wapas karta hai, taake guest ko
--  "aap ka order 8:30 par tayyar hoga" nazar aaye.
-- ============================================================

-- ---------- 1. slot + OTP gate ke saath site_place_order ----------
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
revoke all on function public.site_place_order(jsonb) from public;
revoke all on function public.public_order_status(uuid) from public;

grant execute on function public.site_place_order(jsonb) to anon, authenticated, service_role;
grant execute on function public.public_order_status(uuid) to anon, authenticated, service_role;
