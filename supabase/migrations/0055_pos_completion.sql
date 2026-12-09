-- Phase 52 (M3) — POS completion on top of the working order (0054).
--
-- Kya jodta hai:
--   * line par "kitchen bhej diya" ka nishan (sent_round / sent_at) — is ke baad line
--     sirf void ho sakti hai, hatayi nahi ja sakti (spec §6.2).
--   * draft_send_round(): ek round (course/seat ke sath) kitchen bhejna, event ke sath.
--   * draft_clear_order(): bina bheji lines hatao; bheji hui lines ho to saaf mana karo.
--   * training mode ka flag draft aur order par — training ka order asli sale mein nahi ginta.
--   * order history ke liye search index.
--
-- Purani migration ko chhua nahi gaya (0054 waise hi rehti hai).

-- ---------- 1. line: sent marker ----------
alter table public.order_draft_lines
  add column if not exists sent_round integer check (sent_round is null or sent_round > 0),
  add column if not exists sent_at timestamptz;

create index if not exists order_draft_lines_sent_idx
  on public.order_draft_lines (draft_id, sent_round);

-- ---------- 2. draft: rounds counter + clear trail + training ----------
alter table public.order_drafts
  add column if not exists sent_rounds integer not null default 0 check (sent_rounds >= 0),
  add column if not exists cleared_at timestamptz,
  add column if not exists clear_reason text,
  add column if not exists is_training boolean not null default false;

comment on column public.order_drafts.sent_rounds is
  'Kitni dafa kitchen bheja gaya — next round ka number isi se banta hai (0 = kuch nahi bheja).';

-- ---------- 3. order: training flag + history index ----------
alter table public.orders
  add column if not exists is_training boolean not null default false;

create index if not exists orders_history_idx
  on public.orders (tenant_id, created_at desc, id)
  where is_training = false;

create index if not exists orders_phone_idx
  on public.orders (tenant_id, customer_phone)
  where customer_phone is not null;

-- ---------- 4. naye event types ----------
alter table public.order_line_events drop constraint if exists order_line_events_event_check;
alter table public.order_line_events add constraint order_line_events_event_check
  check (event in (
    'draft_created', 'draft_held', 'draft_recalled', 'draft_archived', 'draft_abandoned',
    'line_added', 'line_qty_changed', 'line_modifier_changed', 'line_removed', 'line_voided',
    'line_course_changed', 'line_note_changed', 'line_discount_changed', 'line_price_override',
    'line_moved', 'order_converted', 'undo', 'redo', 'sent_to_kitchen'
  ));

-- ---------- 5. round send ----------
-- Ek round = chosen lines ka set. Sab lines usi draft ki, active aur ab tak na bheji hon.
-- Course/seat line par pehle se mojood hain, is liye kitchen ticket round ke hisab se chapta hai.
create or replace function public.draft_send_round(
  p_draft uuid,
  p_line_ids uuid[],
  p_actor uuid default null
) returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_tenant uuid;
  v_status text;
  v_round integer;
  v_count integer;
begin
  if p_line_ids is null or array_length(p_line_ids, 1) is null or array_length(p_line_ids, 1) = 0 then
    raise exception 'send_round: koi line nahi di gayi' using errcode = '22023';
  end if;

  select tenant_id, status, sent_rounds + 1
    into v_tenant, v_status, v_round
    from public.order_drafts
   where id = p_draft
   for update;

  if v_tenant is null then
    raise exception 'send_round: draft % nahi mila', p_draft using errcode = 'P0002';
  end if;

  if v_status not in ('draft', 'held') then
    raise exception 'send_round: draft halat % mein nahi bhej sakte', v_status using errcode = '23514';
  end if;

  with chosen as (
    select id from public.order_draft_lines
     where draft_id = p_draft and id = any (p_line_ids)
  )
  select count(*) into v_count from chosen;

  if v_count <> array_length(p_line_ids, 1) then
    raise exception 'send_round: kuch lines is draft ki nahi hain' using errcode = '23514';
  end if;

  if exists (
    select 1 from public.order_draft_lines
     where draft_id = p_draft and id = any (p_line_ids)
       and (sent_at is not null or status <> 'active')
  ) then
    raise exception 'send_round: yeh lines pehle hi bheji ya void ho chuki hain' using errcode = '23505';
  end if;

  update public.order_draft_lines
     set sent_round = v_round, sent_at = now(), updated_at = now()
   where draft_id = p_draft and id = any (p_line_ids);

  update public.order_drafts
     set sent_rounds = v_round, row_version = row_version + 1, updated_at = now()
   where id = p_draft;

  insert into public.order_line_events (tenant_id, draft_id, line_id, event, payload, actor)
  select v_tenant, p_draft, id, 'sent_to_kitchen',
         jsonb_build_object('round', v_round), p_actor
    from public.order_draft_lines
   where draft_id = p_draft and id = any (p_line_ids);

  return v_round;
end;
$$;

revoke all on function public.draft_send_round(uuid, uuid[], uuid) from public;
grant execute on function public.draft_send_round(uuid, uuid[], uuid) to service_role;

-- ---------- 6. clear order ----------
-- Bina bheji lines: hata di jati hain (line_removed). Bheji hui lines: ruk jati hain —
-- unhe void karna padta hai (reason + manager PIN). Is liye clear kabhi khamoshi se
-- kitchen ka kaam radd nahi karta.
create or replace function public.draft_clear_order(
  p_draft uuid,
  p_reason text,
  p_actor uuid default null
) returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_tenant uuid;
  v_status text;
  v_removed integer := 0;
  v_blocked integer := 0;
begin
  if p_reason is null or length(btrim(p_reason)) < 3 then
    raise exception 'clear_order: wajah likhna zaroori hai (3 harf)' using errcode = '22023';
  end if;

  select tenant_id, status into v_tenant, v_status
    from public.order_drafts where id = p_draft for update;

  if v_tenant is null then
    raise exception 'clear_order: draft % nahi mila', p_draft using errcode = 'P0002';
  end if;

  if v_status not in ('draft', 'held') then
    raise exception 'clear_order: draft halat % mein clear nahi hoti', v_status using errcode = '23514';
  end if;

  select count(*) into v_blocked
    from public.order_draft_lines
   where draft_id = p_draft and status = 'active' and sent_at is not null;

  with removed as (
    update public.order_draft_lines
       set status = 'voided', void_reason = 'clear: ' || btrim(p_reason),
           void_by = p_actor, updated_at = now()
     where draft_id = p_draft and status = 'active' and sent_at is null
    returning id
  )
  select count(*) into v_removed from removed;

  if v_removed > 0 then
    insert into public.order_line_events (tenant_id, draft_id, line_id, event, payload, actor)
    select v_tenant, p_draft, l.id, 'line_removed',
           jsonb_build_object('reason', btrim(p_reason), 'via', 'clear_order'), p_actor
      from public.order_draft_lines l
     where l.draft_id = p_draft
       and l.status = 'voided'
       and l.void_reason = 'clear: ' || btrim(p_reason);
  end if;

  update public.order_drafts
     set cleared_at = now(), clear_reason = btrim(p_reason),
         row_version = row_version + 1, updated_at = now()
   where id = p_draft;

  return jsonb_build_object('removed', v_removed, 'blocked', v_blocked);
end;
$$;

revoke all on function public.draft_clear_order(uuid, text, uuid) from public;
grant execute on function public.draft_clear_order(uuid, text, uuid) to service_role;

-- ---------- 7. view: sirf asli sale (training orders alag) ----------
create or replace view public.orders_sale as
  select * from public.orders where is_training = false;

comment on view public.orders_sale is
  'Phase 52 — reports/ledger isi view se padhein taake training mode ka order asli sale mein na aaye.';

grant select on public.orders_sale to authenticated, service_role;
