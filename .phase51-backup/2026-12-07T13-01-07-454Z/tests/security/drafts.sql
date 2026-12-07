-- drafts.sql
-- Phase 51 (M2): server draft, row_version, lock lease, void rules, append-only events.
--
-- Sabit karta hai:
--   1. Draft + lines banti hain, row_version barhta hai.
--   2. Galat version par save 409 (40001) deta hai — silent overwrite nahi.
--   3. Lock lease: dusra device block hota hai, lease khatam hone par mil jata hai.
--   4. Void bina reason ke mana, reason ke sath hota hai aur event likhta hai.
--   5. Line events append-only (update/delete fail).
--   6. Stale draft archive hota hai, delete nahi.
--   7. RLS: bina session kuch nahi dikhta.

set local role postgres;

-- ---------- fixtures ----------
insert into public.order_drafts (id, tenant_id, branch_id, order_type, device_id, created_by)
values (
  '77777777-7777-7777-7777-777777777701',
  '11111111-1111-1111-1111-111111111111',
  'a1111111-1111-1111-1111-111111111111',
  'dine_in',
  'device-A',
  (select id from public.profiles where tenant_id = '11111111-1111-1111-1111-111111111111' limit 1)
)
on conflict do nothing;

insert into public.order_draft_lines (id, draft_id, tenant_id, seq, name, unit_price_minor, quantity_milli)
values (
  '88888888-8888-8888-8888-888888888801',
  '77777777-7777-7777-7777-777777777701',
  '11111111-1111-1111-1111-111111111111',
  1,
  'Chicken Karahi',
  185000,
  1000
)
on conflict do nothing;

-- ---------- 1. version increments ----------
do $$
declare
  v_first integer;
  v_second integer;
begin
  v_first := public.draft_save_guard('77777777-7777-7777-7777-777777777701', 1);
  if v_first <> 2 then
    raise exception 'drafts: pehla save version 2 hona chahiye, mila %', v_first;
  end if;

  v_second := public.draft_save_guard('77777777-7777-7777-7777-777777777701', 2);
  if v_second <> 3 then
    raise exception 'drafts: doosra save version 3 hona chahiye, mila %', v_second;
  end if;
end
$$;

-- ---------- 2. stale version rejected ----------
do $$
begin
  begin
    perform public.draft_save_guard('77777777-7777-7777-7777-777777777701', 1);
    raise exception 'drafts: purana version accept ho gaya (conflict hona chahiye)';
  exception
    when serialization_failure then null; -- 40001
  end;
end
$$;

-- ---------- 3. lock lease ----------
do $$
declare
  v_acquired boolean;
  v_holder text;
begin
  select acquired, holder_device into v_acquired, v_holder
    from public.draft_lock('77777777-7777-7777-7777-777777777701', 'device-A', 120);
  if v_acquired is not true then
    raise exception 'drafts: pehle device ko lock milna chahiye tha';
  end if;

  select acquired, holder_device into v_acquired, v_holder
    from public.draft_lock('77777777-7777-7777-7777-777777777701', 'device-B', 120);
  if v_acquired is not false or v_holder is distinct from 'device-A' then
    raise exception 'drafts: doosre device ko block hona chahiye tha (acquired=%, holder=%)', v_acquired, v_holder;
  end if;

  -- lease khatam: device-B ko mil jana chahiye
  update public.order_drafts
     set lock_expires_at = now() - interval '1 minute'
   where id = '77777777-7777-7777-7777-777777777701';

  select acquired into v_acquired
    from public.draft_lock('77777777-7777-7777-7777-777777777701', 'device-B', 120);
  if v_acquired is not true then
    raise exception 'drafts: lease khatam hone par lock nahi mila';
  end if;
end
$$;

-- ---------- 4. void rules ----------
do $$
declare
  v_version integer;
  v_status text;
  v_reason text;
  v_events integer;
begin
  begin
    perform public.draft_void_line(
      '77777777-7777-7777-7777-777777777701',
      '88888888-8888-8888-8888-888888888801',
      '',
      null,
      false
    );
    raise exception 'drafts: bina reason ke void ho gaya';
  exception
    when invalid_parameter_value then null;
  end;

  v_version := public.draft_void_line(
    '77777777-7777-7777-7777-777777777701',
    '88888888-8888-8888-8888-888888888801',
    'Kitchen ne ghalat banaya',
    null,
    true
  );

  select status, void_reason into v_status, v_reason
    from public.order_draft_lines
   where id = '88888888-8888-8888-8888-888888888801';

  if v_status <> 'voided' or v_reason is null then
    raise exception 'drafts: void apply nahi hua (status=%, reason=%)', v_status, v_reason;
  end if;

  select count(*) into v_events
    from public.order_line_events
   where draft_id = '77777777-7777-7777-7777-777777777701' and event = 'line_voided';

  if v_events <> 1 then
    raise exception 'drafts: void ka event nahi likha (%)', v_events;
  end if;

  if v_version is null then
    raise exception 'drafts: void ke baad naya version nahi mila';
  end if;

  -- dobara void mana
  begin
    perform public.draft_void_line(
      '77777777-7777-7777-7777-777777777701',
      '88888888-8888-8888-8888-888888888801',
      'Dobara',
      null,
      false
    );
    raise exception 'drafts: pehle se void line dobara void ho gayi';
  exception
    when unique_violation then null;
  end;
end
$$;

-- ---------- 5. append-only events ----------
do $$
begin
  begin
    update public.order_line_events set event = 'line_added'
     where draft_id = '77777777-7777-7777-7777-777777777701';
    raise exception 'drafts: line event update ho gaya (append-only hona chahiye)';
  exception
    when sqlstate '23514' then null;
  end;

  begin
    delete from public.order_line_events where draft_id = '77777777-7777-7777-7777-777777777701';
    raise exception 'drafts: line event delete ho gaya (append-only hona chahiye)';
  exception
    when sqlstate '23514' then null;
  end;
end
$$;

-- ---------- 6. archive stale ----------
do $$
declare
  v_archived integer;
  v_status text;
begin
  update public.order_drafts
     set updated_at = now() - interval '48 hours'
   where id = '77777777-7777-7777-7777-777777777701';

  v_archived := public.draft_archive_stale('11111111-1111-1111-1111-111111111111', 24);

  select status into v_status
    from public.order_drafts
   where id = '77777777-7777-7777-7777-777777777701';

  if v_status <> 'abandoned' then
    raise exception 'drafts: stale draft archive nahi hua (status=%)', v_status;
  end if;

  if v_archived < 1 then
    raise exception 'drafts: archive count 0 hai';
  end if;

  -- row mojood hai (delete nahi hui)
  if not exists (select 1 from public.order_drafts where id = '77777777-7777-7777-7777-777777777701') then
    raise exception 'drafts: archived draft delete ho gayi (soft delete hona chahiye)';
  end if;
end
$$;

-- ---------- 7. RLS ----------
set local role authenticated;

do $$
declare
  v_visible integer;
begin
  select count(*) into v_visible from public.order_drafts;
  if v_visible <> 0 then
    raise exception 'drafts RLS: bina session draft dikh raha hai (%)', v_visible;
  end if;

  select count(*) into v_visible from public.order_draft_lines;
  if v_visible <> 0 then
    raise exception 'drafts RLS: bina session lines dikh rahi hain (%)', v_visible;
  end if;

  select count(*) into v_visible from public.order_line_events;
  if v_visible <> 0 then
    raise exception 'drafts RLS: bina session events dikh rahe hain (%)', v_visible;
  end if;
end
$$;

reset role;
