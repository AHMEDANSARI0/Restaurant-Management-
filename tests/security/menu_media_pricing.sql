-- Phase 46.1 — menu media + pricing + extras + reviews + contact inbox.
-- Run order: setup.sql -> 0001 .. 0034 -> this file.

create or replace function pg_temp.chai_order(p_key text)
returns uuid
language plpgsql
as $$
declare
  v_id uuid;
begin
  select order_id into v_id from public.create_order(
    jsonb_build_object(
      'tenant_id', '11111111-1111-1111-1111-111111111111',
      'branch_id', 'a1111111-1111-1111-1111-111111111111',
      'business_date', current_date,
      'client_order_id', gen_random_uuid(),
      'idempotency_key', p_key,
      'order_type', 'dine_in',
      'currency', 'PKR',
      'currency_exponent', 2,
      'tax_mode', 'inclusive',
      'subtotal_minor', 25000,
      'tax_minor', 0,
      'total_minor', 25000,
      'lines', jsonb_build_array(
        jsonb_build_object(
          'menu_item_id', 'cc000000-0000-0000-0000-000000000001',
          'name', 'Chai',
          'unit_price_minor', 25000,
          'quantity_milli', 1000,
          'gross_minor', 25000,
          'tax_inclusive', true,
          'tax_minor', 0,
          'total_minor', 25000
        )
      )
    )
  );
  return v_id;
end;
$$;

do $$
declare
  v_tenant uuid := '11111111-1111-1111-1111-111111111111';
  v_other uuid := '22222222-2222-2222-2222-222222222222';
  v_item uuid := 'cc000000-0000-0000-0000-000000000001';
  v_order uuid;
  v_json jsonb;
  v_media uuid;
  v_variant uuid;
  v_window uuid;
  v_review uuid;
  v_msg uuid;
  v_price bigint;
  v_count int;
begin
  -- 1. base price se shuru (seed Chai)
  v_price := public.menu_item_effective_price(v_item, 'dine_in');
  if v_price <> 45000 then
    raise exception 'base price ghalat: %', v_price;
  end if;

  -- 2. extras save: description dono zaban, prep time, featured, refill policy
  v_json := public.menu_item_meta_save(jsonb_build_object(
    'tenant_id', v_tenant,
    'item_id', v_item,
    'description_en', 'Slow brewed doodh patti',
    'description_ur', 'Doodh patti chai',
    'prep_time_minutes', 7,
    'is_featured', true,
    'refill_policy', 'free_limited',
    'refill_limit', 2,
    'calories_kcal', 120
  ));
  if (v_json ->> 'available_now')::boolean is not true then
    raise exception 'item available nahi dikh raha: %', v_json;
  end if;
  if (v_json -> 'refill' ->> 'limit')::int <> 2 then
    raise exception 'refill limit ghalat: %', v_json;
  end if;

  -- 3. limited refill bina limit mana
  begin
    perform public.menu_item_meta_save(jsonb_build_object(
      'tenant_id', v_tenant, 'item_id', v_item, 'refill_policy', 'free_limited'
    ));
    raise exception 'limit ke baghair free_limited qabool ho gaya';
  exception
    when sqlstate '22023' then null;
  end;

  -- 4. discounted refill bina percent mana
  begin
    perform public.menu_item_meta_save(jsonb_build_object(
      'tenant_id', v_tenant, 'item_id', v_item, 'refill_policy', 'discounted'
    ));
    raise exception 'percent ke baghair discounted qabool ho gaya';
  exception
    when sqlstate '22023' then null;
  end;

  -- 5. photo: alt en + ur lazmi
  begin
    perform public.menu_item_media_save(jsonb_build_object(
      'tenant_id', v_tenant,
      'item_id', v_item,
      'path', 'menu/demo/chai-1.jpg',
      'alt_en', 'Chai in a cup'
    ));
    raise exception 'urdu alt ke baghair photo qabool ho gayi';
  exception
    when sqlstate '22023' then null;
  end;

  -- 6. photo save (primary)
  v_json := public.menu_item_media_save(jsonb_build_object(
    'tenant_id', v_tenant,
    'item_id', v_item,
    'path', 'menu/demo/chai-1.jpg',
    'sizes', jsonb_build_object('400', 'chai-400.webp', '800', 'chai-800.webp', '1600', 'chai-1600.webp'),
    'blur_hash', 'L6Pj0^jE.AyE_3t7t7R**0o#DgR4',
    'alt_en', 'Chai in a cup',
    'alt_ur', 'Cup mein chai',
    'is_primary', true
  ));
  v_media := (v_json ->> 'id')::uuid;
  if v_media is null then
    raise exception 'photo save nahi hui';
  end if;

  -- 7. 6 photos mana (max 5)
  for v_count in 1..4 loop
    perform public.menu_item_media_save(jsonb_build_object(
      'tenant_id', v_tenant,
      'item_id', v_item,
      'path', 'menu/demo/chai-' || v_count || '.jpg',
      'alt_en', 'Chai photo ' || v_count,
      'alt_ur', 'Chai tasveer ' || v_count,
      'position', v_count
    ));
  end loop;

  begin
    perform public.menu_item_media_save(jsonb_build_object(
      'tenant_id', v_tenant,
      'item_id', v_item,
      'path', 'menu/demo/chai-6.jpg',
      'alt_en', 'Sixth photo',
      'alt_ur', 'Chhati tasveer'
    ));
    raise exception '5 se zyada photo qabool ho gayi';
  exception
    when sqlstate '22023' then null;
  end;

  -- 8. photo remove = deactivate (delete nahi)
  perform public.menu_item_media_remove(jsonb_build_object('tenant_id', v_tenant, 'id', v_media));
  select count(*) into v_count
    from public.menu_item_media
   where tenant_id = v_tenant and item_id = v_item and is_active;
  if v_count <> 4 then
    raise exception 'photo deactivate ghalat: % active', v_count;
  end if;

  -- 9. variant (Full) default bane -> price Full ho jaye
  v_json := public.menu_item_variant_save(jsonb_build_object(
    'tenant_id', v_tenant,
    'item_id', v_item,
    'name_en', 'Full',
    'name_ur', 'Poora',
    'price_minor', 55000,
    'is_default', true
  ));
  v_variant := (v_json ->> 'id')::uuid;
  v_price := public.menu_item_effective_price(v_item, 'dine_in');
  if v_price <> 55000 then
    raise exception 'default variant price lagu nahi hui: %', v_price;
  end if;

  -- 10. Half variant default nahi -> price wahi rahe
  perform public.menu_item_variant_save(jsonb_build_object(
    'tenant_id', v_tenant,
    'item_id', v_item,
    'name_en', 'Half',
    'name_ur', 'Aadha',
    'price_minor', 30000,
    'sort_order', 1
  ));
  v_price := public.menu_item_effective_price(v_item, 'dine_in');
  if v_price <> 55000 then
    raise exception 'ghair-default variant ne price badal di: %', v_price;
  end if;

  -- 11. negative variant price mana
  begin
    perform public.menu_item_variant_save(jsonb_build_object(
      'tenant_id', v_tenant, 'item_id', v_item, 'name_en', 'Bad', 'price_minor', -5
    ));
    raise exception 'negative variant price qabool ho gayi';
  exception
    when sqlstate '22023' then null;
  end;

  -- 12. channel price online Rs 350 (dine-in 320 rahe)
  v_json := public.menu_item_channel_save(jsonb_build_object(
    'tenant_id', v_tenant, 'item_id', v_item, 'channel', 'online', 'price_minor', 60000
  ));
  if public.menu_item_effective_price(v_item, 'online') <> 60000 then
    raise exception 'online channel price lagu nahi hui';
  end if;
  if public.menu_item_effective_price(v_item, 'dine_in') <> 55000 then
    raise exception 'dine-in price channel se badal gayi';
  end if;

  -- 13. galat channel mana
  begin
    perform public.menu_item_channel_save(jsonb_build_object(
      'tenant_id', v_tenant, 'item_id', v_item, 'channel', 'telepathy', 'price_minor', 100
    ));
    raise exception 'ghalat channel qabool ho gaya';
  exception
    when sqlstate '22023' then null;
  end;

  -- 14. tags + allergens
  v_json := public.menu_item_tags_save(jsonb_build_object(
    'tenant_id', v_tenant,
    'item_id', v_item,
    'tags', jsonb_build_array('veg', 'chef_pick'),
    'allergens', jsonb_build_array('dairy')
  ));
  if jsonb_array_length(v_json -> 'tags') <> 2 then
    raise exception 'tags save nahi hue: %', v_json;
  end if;

  begin
    perform public.menu_item_tags_save(jsonb_build_object(
      'tenant_id', v_tenant, 'item_id', v_item, 'tags', jsonb_build_array('halal')
    ));
    raise exception 'ghalat tag qabool ho gaya';
  exception
    when sqlstate '22023' then null;
  end;

  -- 15. availability window: sirf 8am-11am, aur 3 baje band
  v_json := public.menu_item_availability_save(jsonb_build_object(
    'tenant_id', v_tenant,
    'item_id', v_item,
    'start_time', '08:00',
    'end_time', '11:00'
  ));
  v_window := (v_json ->> 'id')::uuid;

  if public.menu_item_available_now(v_item, current_date + time '09:00') is not true then
    raise exception 'window ke andar item band dikh raha hai';
  end if;
  if public.menu_item_available_now(v_item, current_date + time '15:00') is not false then
    raise exception 'window ke bahar item chalu dikh raha hai';
  end if;

  -- 16. sold_out_until ne bhi band karna hai
  perform public.menu_item_meta_save(jsonb_build_object(
    'tenant_id', v_tenant, 'item_id', v_item, 'sold_out_until', (current_date + 2)::text
  ));
  if public.menu_item_available_now(v_item, current_date + time '09:00') is not false then
    raise exception 'sold out hone ke baad item chalu dikh raha hai';
  end if;

  -- 17. galat availability window (start >= end) mana
  begin
    perform public.menu_item_availability_save(jsonb_build_object(
      'tenant_id', v_tenant, 'item_id', v_item, 'start_time', '18:00', 'end_time', '09:00'
    ));
    raise exception 'ulta window qabool ho gaya';
  exception
    when sqlstate '22023' then null;
  end;

  -- ---------- reviews ----------
  -- 18. bina order review mana
  begin
    perform public.item_review_create(jsonb_build_object(
      'tenant_id', v_tenant, 'item_id', v_item, 'rating', 5
    ));
    raise exception 'bina order review qabool ho gaya';
  exception
    when sqlstate '22023' then null;
  end;

  -- 19. mukammal order par review — pending banta hai
  v_order := pg_temp.chai_order('review-key-1');
  perform public.transition_order_status(v_order, 'sent_to_kitchen');
  perform public.transition_order_status(v_order, 'ready');
  perform public.transition_order_status(v_order, 'served');

  v_json := public.item_review_create(jsonb_build_object(
    'tenant_id', v_tenant,
    'item_id', v_item,
    'order_id', v_order,
    'rating', 5,
    'body', 'Chai zabardast thi',
    'customer_name', 'Bilal'
  ));
  v_review := (v_json ->> 'id')::uuid;
  if (v_json ->> 'status') <> 'pending' then
    raise exception 'naya review pending nahi: %', v_json;
  end if;

  -- 20. wahi order + item dobara -> update, duplicate nahi
  perform public.item_review_create(jsonb_build_object(
    'tenant_id', v_tenant,
    'item_id', v_item,
    'order_id', v_order,
    'rating', 4
  ));
  select count(*) into v_count
    from public.item_reviews
   where tenant_id = v_tenant and order_id = v_order and item_id = v_item;
  if v_count <> 1 then
    raise exception 'duplicate review ban gaya: %', v_count;
  end if;

  -- 21. summary: 5 se kam par published false
  v_json := public.item_rating_summary(v_item);
  if (v_json ->> 'published')::boolean is not false then
    raise exception '1 review par rating publish ho gayi: %', v_json;
  end if;

  -- 22. approve karne ke baad count/average
  perform public.item_review_moderate(jsonb_build_object(
    'tenant_id', v_tenant, 'id', v_review, 'status', 'approved', 'reply', 'Shukriya!'
  ));
  v_json := public.item_rating_summary(v_item);
  if (v_json ->> 'count')::int <> 1 or (v_json ->> 'average')::numeric <> 4.00 then
    raise exception 'summary ghalat: %', v_json;
  end if;

  -- 23. galat review status mana
  begin
    perform public.item_review_moderate(jsonb_build_object(
      'tenant_id', v_tenant, 'id', v_review, 'status', 'deleted'
    ));
    raise exception 'ghalat review status qabool ho gaya';
  exception
    when sqlstate '22023' then null;
  end;

  -- 24. review delete nahi hota
  delete from public.item_reviews where tenant_id = v_tenant;
  select count(*) into v_count from public.item_reviews where tenant_id = v_tenant;
  if v_count <> 1 then
    raise exception 'review delete ho gaya (rehna chahiye): %', v_count;
  end if;

  -- 25. review list admin ke liye
  v_json := public.item_review_list(jsonb_build_object('tenant_id', v_tenant));
  if jsonb_array_length(v_json) <> 1 then
    raise exception 'review list ghalat: %', v_json;
  end if;

  -- ---------- contact inbox ----------
  -- 26. contact message bana
  v_json := public.contact_message_create(jsonb_build_object(
    'tenant_id', v_tenant,
    'name', 'Sana',
    'phone', '0300-1234567',
    'message', 'Kal shaam 8 baje 4 logon ki table chahiye'
  ));
  v_msg := (v_json ->> 'id')::uuid;

  if (select phone from public.contact_messages where id = v_msg) <> '03001234567' then
    raise exception 'phone normalize nahi hua: %',
      (select phone from public.contact_messages where id = v_msg);
  end if;

  -- 27. chhota message mana
  begin
    perform public.contact_message_create(jsonb_build_object(
      'tenant_id', v_tenant, 'name', 'Ali', 'phone', '03001234567', 'message', 'hi'
    ));
    raise exception 'chhota message qabool ho gaya';
  exception
    when sqlstate '22023' then null;
  end;

  -- 28. handle + forward
  perform public.contact_message_handle(jsonb_build_object(
    'tenant_id', v_tenant, 'id', v_msg, 'status', 'handled', 'forwarded_to', 'whatsapp'
  ));
  select count(*) into v_count
    from public.contact_messages
   where tenant_id = v_tenant and status = 'handled' and forwarded_to = 'whatsapp';
  if v_count <> 1 then
    raise exception 'contact message handle nahi hua';
  end if;

  -- 29. contact message delete nahi hota
  delete from public.contact_messages where tenant_id = v_tenant;
  select count(*) into v_count from public.contact_messages where tenant_id = v_tenant;
  if v_count <> 1 then
    raise exception 'contact message delete ho gaya: %', v_count;
  end if;

  -- 30. doosre tenant ko kuch nahi dikhta
  v_json := public.contact_message_list(jsonb_build_object('tenant_id', v_other));
  if jsonb_array_length(v_json) <> 0 then
    raise exception 'doosre tenant ko contact messages dikh gaye';
  end if;

  v_json := public.item_review_list(jsonb_build_object('tenant_id', v_other));
  if jsonb_array_length(v_json) <> 0 then
    raise exception 'doosre tenant ko reviews dikh gaye';
  end if;

  if public.menu_item_effective_price(v_item, 'dine_in') <> 55000 then
    raise exception 'aakhir mein price ghalat ho gayi';
  end if;
end
$$;
