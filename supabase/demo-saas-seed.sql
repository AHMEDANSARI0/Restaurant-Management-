-- ============================================================
--  demo-saas-seed.sql
--  Demo ke liye "chalti hui SaaS" — 3 pilot tenants, invoices, dunning,
--  tickets, announcements. Sab aik hi dafa paste karein (SQL Editor).
--
--  Kyun: khaali platform desk par demo bolne ka maza nahi aata. Koi tenant
--  nahi, koi invoice nahi, koi overdue nahi — customer ko lagta hai system
--  "abhi bana hi nahi". Ye file 3 asli jaisi dukanein bana deti hai:
--
--    pilot-karahi    Pro   · 3 mahine ki invoices, sab paid  → MRR dikhta hai
--    pilot-biryani   Basic · is mahine ki invoice OVERDUE    → dunning queue
--    pilot-chai      Basic · trial, 4 din baad khatam        → "trial khatam" card
--
--  Sab kuch `is_training = true` aur slug `pilot-*` hai, taake asli data se
--  alag rahe. Demo ke baad `select public.demo_saas_cleanup();` chala dein —
--  in tenants ko cancel + anonymise kar deta hai (asli tenant ko haath nahi lagta).
--
--  Idempotent: dobara chalane par duplicate nahi bante.
-- ============================================================

-- ---------- 0. plans (agar 0041 nahi chala to bhi kaam chale) ----------
insert into public.plans (code, name, price_minor, currency, max_branches, max_staff, max_tables, max_menu_items, max_orders_per_month, trial_days, grace_days, is_public, sort_order)
values
  ('trial', 'Trial', 0, 'PKR', 1, 5, 12, 80, 500, 14, 7, false, 0),
  ('basic', 'Basic', 499900, 'PKR', 3, 25, 60, 400, 6000, 14, 7, true, 1),
  ('pro', 'Pro', 999900, 'PKR', 20, 200, 300, 3000, 60000, 14, 7, true, 2)
on conflict (name) do update
  set code = excluded.code,
      price_minor = excluded.price_minor,
      max_branches = excluded.max_branches,
      max_staff = excluded.max_staff,
      max_tables = excluded.max_tables,
      max_menu_items = excluded.max_menu_items,
      max_orders_per_month = excluded.max_orders_per_month,
      trial_days = excluded.trial_days,
      grace_days = excluded.grace_days,
      is_public = excluded.is_public,
      sort_order = excluded.sort_order;

-- ---------- 1. teen pilot tenants ----------
insert into public.tenants (id, slug, name, status, is_demo, is_training, created_at) values
  ('a1000000-0000-0000-0000-000000000001', 'pilot-karahi',  'Karahi House',      'active',  false, true, now() - interval '104 days'),
  ('a1000000-0000-0000-0000-000000000002', 'pilot-biryani', 'Biryani Inn',       'active',  false, true, now() - interval '58 days'),
  ('a1000000-0000-0000-0000-000000000003', 'pilot-chai',    'Chai Khana',        'trial',   false, true, now() - interval '4 days')
on conflict (slug) do nothing;

insert into public.branches (id, tenant_id, name, timezone, business_day_cutoff) values
  ('b1000000-0000-0000-0000-000000000001', 'a1000000-0000-0000-0000-000000000001', 'Main Branch', 'Asia/Karachi', '05:00'),
  ('b1000000-0000-0000-0000-000000000002', 'a1000000-0000-0000-0000-000000000002', 'Main Branch', 'Asia/Karachi', '05:00'),
  ('b1000000-0000-0000-0000-000000000003', 'a1000000-0000-0000-0000-000000000003', 'Main Branch', 'Asia/Karachi', '05:00')
on conflict do nothing;

insert into public.settings (tenant_id, scope, scope_id, key, value, version) values
  ('a1000000-0000-0000-0000-000000000001', 'tenant', '', 'currency', '"PKR"', 1),
  ('a1000000-0000-0000-0000-000000000002', 'tenant', '', 'currency', '"PKR"', 1),
  ('a1000000-0000-0000-0000-000000000003', 'tenant', '', 'currency', '"PKR"', 1)
on conflict do nothing;

-- ---------- 2. staff (staff_total aur "kaun chalata hai" ke liye) ----------
insert into public.profiles (tenant_id, branch_id, role, full_name, is_active) values
  ('a1000000-0000-0000-0000-000000000001', 'b1000000-0000-0000-0000-000000000001', 'owner',   'Imran Karahi',  true),
  ('a1000000-0000-0000-0000-000000000001', 'b1000000-0000-0000-0000-000000000001', 'manager', 'Sohail',        true),
  ('a1000000-0000-0000-0000-000000000001', 'b1000000-0000-0000-0000-000000000001', 'waiter',  'Bilal',         true),
  ('a1000000-0000-0000-0000-000000000001', 'b1000000-0000-0000-0000-000000000001', 'kitchen', 'Rafiq',         true),
  ('a1000000-0000-0000-0000-000000000002', 'b1000000-0000-0000-0000-000000000002', 'owner',   'Nadeem Biryani', true),
  ('a1000000-0000-0000-0000-000000000002', 'b1000000-0000-0000-0000-000000000002', 'waiter',  'Kamran',        true),
  ('a1000000-0000-0000-0000-000000000003', 'b1000000-0000-0000-0000-000000000003', 'owner',   'Sana Chai',     true)
on conflict do nothing;

-- ---------- 3. menu (onboarding score aur plan usage ke liye) ----------
insert into public.menu_categories (id, tenant_id, name, name_ur, sort_order) values
  ('c1000000-0000-0000-0000-000000000001', 'a1000000-0000-0000-0000-000000000001', 'Karahi', 'کڑاہی', 1),
  ('c1000000-0000-0000-0000-000000000002', 'a1000000-0000-0000-0000-000000000001', 'Bread', 'روٹی', 2),
  ('c1000000-0000-0000-0000-000000000003', 'a1000000-0000-0000-0000-000000000002', 'Biryani', 'بریانی', 1),
  ('c1000000-0000-0000-0000-000000000004', 'a1000000-0000-0000-0000-000000000002', 'Drinks', 'مشروبات', 2),
  ('c1000000-0000-0000-0000-000000000005', 'a1000000-0000-0000-0000-000000000003', 'Chai', 'چائے', 1)
on conflict do nothing;

insert into public.menu_items (tenant_id, category_id, name, name_ur, base_price_minor, sort_order) values
  ('a1000000-0000-0000-0000-000000000001', 'c1000000-0000-0000-0000-000000000001', 'Chicken Karahi (Half)', 'چکن کڑاہی', 145000, 1),
  ('a1000000-0000-0000-0000-000000000001', 'c1000000-0000-0000-0000-000000000001', 'Chicken Karahi (Full)', 'چکن کڑاہی فل', 275000, 2),
  ('a1000000-0000-0000-0000-000000000001', 'c1000000-0000-0000-0000-000000000001', 'Mutton Karahi', 'مٹن کڑاہی', 380000, 3),
  ('a1000000-0000-0000-0000-000000000001', 'c1000000-0000-0000-0000-000000000002', 'Tandoori Roti', 'تندوری روٹی', 2000, 4),
  ('a1000000-0000-0000-0000-000000000001', 'c1000000-0000-0000-0000-000000000002', 'Garlic Naan', 'گارلک نان', 6000, 5),
  ('a1000000-0000-0000-0000-000000000002', 'c1000000-0000-0000-0000-000000000003', 'Chicken Biryani', 'چکن بریانی', 32000, 1),
  ('a1000000-0000-0000-0000-000000000002', 'c1000000-0000-0000-0000-000000000003', 'Beef Biryani', 'بیف بریانی', 38000, 2),
  ('a1000000-0000-0000-0000-000000000002', 'c1000000-0000-0000-0000-000000000004', 'Soft Drink', 'سافٹ ڈرنک', 6000, 3),
  ('a1000000-0000-0000-0000-000000000003', 'c1000000-0000-0000-0000-000000000005', 'Doodh Patti', 'دودھ پتی', 12000, 1),
  ('a1000000-0000-0000-0000-000000000003', 'c1000000-0000-0000-0000-000000000005', 'Green Tea', 'سبز چائے', 8000, 2)
on conflict do nothing;

-- ---------- 3b. tables (onboarding checklist ke liye) ----------
insert into public.dining_tables (tenant_id, branch_id, code, seats, is_active) values
  ('a1000000-0000-0000-0000-000000000001', 'b1000000-0000-0000-0000-000000000001', 'T1', 4, true),
  ('a1000000-0000-0000-0000-000000000001', 'b1000000-0000-0000-0000-000000000001', 'T2', 4, true),
  ('a1000000-0000-0000-0000-000000000001', 'b1000000-0000-0000-0000-000000000001', 'T3', 6, true),
  ('a1000000-0000-0000-0000-000000000001', 'b1000000-0000-0000-0000-000000000001', 'T4', 2, true),
  ('a1000000-0000-0000-0000-000000000001', 'b1000000-0000-0000-0000-000000000001', 'T5', 8, true),
  ('a1000000-0000-0000-0000-000000000002', 'b1000000-0000-0000-0000-000000000002', 'B1', 4, true),
  ('a1000000-0000-0000-0000-000000000002', 'b1000000-0000-0000-0000-000000000002', 'B2', 4, true),
  ('a1000000-0000-0000-0000-000000000002', 'b1000000-0000-0000-0000-000000000002', 'B3', 6, true),
  ('a1000000-0000-0000-0000-000000000002', 'b1000000-0000-0000-0000-000000000002', 'B4', 2, true),
  ('a1000000-0000-0000-0000-000000000003', 'b1000000-0000-0000-0000-000000000003', 'C1', 2, true),
  ('a1000000-0000-0000-0000-000000000003', 'b1000000-0000-0000-0000-000000000003', 'C2', 2, true)
on conflict do nothing;

-- ---------- 4. plans + subscriptions ----------
select public.plan_assign(jsonb_build_object('tenant_id', 'a1000000-0000-0000-0000-000000000001', 'plan_code', 'pro',   'status', 'active', 'note', 'demo seed'));
select public.plan_assign(jsonb_build_object('tenant_id', 'a1000000-0000-0000-0000-000000000002', 'plan_code', 'basic', 'status', 'active', 'note', 'demo seed'));
select public.plan_assign(jsonb_build_object('tenant_id', 'a1000000-0000-0000-0000-000000000003', 'plan_code', 'basic', 'status', 'trial',  'note', 'demo seed'));

-- pilot-chai ka trial 4 din baad khatam (platform par "trial khatam" card bhar jaye)
update public.subscriptions
   set trial_ends_at = now() + interval '4 days'
 where tenant_id = 'a1000000-0000-0000-0000-000000000003';

-- ---------- 4b. thore orders (health panel "kaun chup hai" sach dikhaye) ----------
-- Karahi House: aaj/kal/3 din pehle orders  -> risk "ok"
-- Biryani Inn : 12 din se koi order nahi      -> risk "medium" (call karna hai)
-- Chai Khana  : abhi shuru — koi order nahi    -> risk "new"
do $$
declare
  v_rows jsonb := '[
    {"tenant":"a1000000-0000-0000-0000-000000000001","branch":"b1000000-0000-0000-0000-000000000001","num":9101,"ago":"3 hours","total":145000},
    {"tenant":"a1000000-0000-0000-0000-000000000001","branch":"b1000000-0000-0000-0000-000000000001","num":9102,"ago":"1 day","total":238000},
    {"tenant":"a1000000-0000-0000-0000-000000000001","branch":"b1000000-0000-0000-0000-000000000001","num":9103,"ago":"2 days","total":92000},
    {"tenant":"a1000000-0000-0000-0000-000000000002","branch":"b1000000-0000-0000-0000-000000000002","num":9201,"ago":"12 days","total":128000},
    {"tenant":"a1000000-0000-0000-0000-000000000002","branch":"b1000000-0000-0000-0000-000000000002","num":9202,"ago":"13 days","total":76000}
  ]'::jsonb;
  v_row jsonb;
begin
  for v_row in select * from jsonb_array_elements(v_rows)
  loop
    if not exists (
      select 1 from public.orders
       where tenant_id = (v_row ->> 'tenant')::uuid
         and idempotency_key = 'demo-seed-' || (v_row ->> 'num')
    ) then
      insert into public.orders (
        tenant_id, branch_id, business_date, order_number, client_order_id, idempotency_key,
        order_type, status, source, currency, currency_exponent, tax_mode,
        subtotal_minor, total_minor, created_at
      ) values (
        (v_row ->> 'tenant')::uuid,
        (v_row ->> 'branch')::uuid,
        (now() - (v_row ->> 'ago')::interval)::date,
        (v_row ->> 'num')::int,
        gen_random_uuid(),
        'demo-seed-' || (v_row ->> 'num'),
        'dine_in', 'completed', 'pos', 'PKR', 2, 'exclusive',
        (v_row ->> 'total')::bigint, (v_row ->> 'total')::bigint,
        now() - (v_row ->> 'ago')::interval
      );
    end if;
  end loop;
end
$$;

-- ---------- 5. invoices ----------
-- Karahi House: 3 mahine, sab paid (MRR + "wasooli" dikhe)
do $$
declare
  v_month date;
  v_out jsonb;
  v_id uuid;
  v_tenant uuid := 'a1000000-0000-0000-0000-000000000001';
begin
  for i in 2..0 loop
    v_month := (date_trunc('month', now()) - (i || ' month')::interval)::date;
    v_out := public.subscription_invoice_generate(jsonb_build_object(
      'tenant_id', v_tenant, 'period_start', v_month::text, 'due_days', 7
    ));
    v_id := (v_out ->> 'id')::uuid;
    perform public.subscription_invoice_pay(jsonb_build_object(
      'tenant_id', v_tenant, 'invoice_id', v_id, 'method', 'bank', 'reference', 'HBL/demo-' || i
    ));
  end loop;
end
$$;

-- Biryani Inn: pichhla mahina paid, is mahina OVERDUE (dunning queue mein aaye)
do $$
declare
  v_prev date := (date_trunc('month', now()) - interval '1 month')::date;
  v_now date := date_trunc('month', now())::date;
  v_out jsonb;
  v_id uuid;
  v_tenant uuid := 'a1000000-0000-0000-0000-000000000002';
begin
  v_out := public.subscription_invoice_generate(jsonb_build_object(
    'tenant_id', v_tenant, 'period_start', v_prev::text, 'due_days', 7
  ));
  perform public.subscription_invoice_pay(jsonb_build_object(
    'tenant_id', v_tenant, 'invoice_id', (v_out ->> 'id')::uuid, 'method', 'jazzcash', 'reference', 'JC-77120'
  ));

  v_out := public.subscription_invoice_generate(jsonb_build_object(
    'tenant_id', v_tenant, 'period_start', v_now::text, 'due_days', 7
  ));
  v_id := (v_out ->> 'id')::uuid;

  -- due date 6 din pehle — queue mein "6 din late" dikhe
  update public.subscription_invoices set due_at = now() - interval '6 days' where id = v_id;

  if not exists (select 1 from public.dunning_attempts where invoice_id = v_id) then
    perform public.dunning_log(jsonb_build_object(
      'tenant_id', v_tenant, 'invoice_id', v_id, 'channel', 'whatsapp', 'outcome', 'sent',
      'note', 'Pehli yaad dehani — bill bhej diya'
    ));
    perform public.dunning_log(jsonb_build_object(
      'tenant_id', v_tenant, 'invoice_id', v_id, 'channel', 'call', 'outcome', 'promised',
      'note', 'Nadeem bhai ne kaha 3 din mein'
    ));
  end if;

  perform public.subscription_mark_past_due(jsonb_build_object('tenant_id', v_tenant, 'grace_days', 7));
end
$$;

-- Chai Khana: pehli invoice draft (abhi bheji nahi)
do $$
declare
  v_tenant uuid := 'a1000000-0000-0000-0000-000000000003';
begin
  perform public.subscription_invoice_generate(jsonb_build_object(
    'tenant_id', v_tenant, 'period_start', date_trunc('month', now())::text, 'due_days', 7
  ));
end
$$;

-- ---------- 6. aik credit note (refund ka record) ----------
do $$
declare
  v_tenant uuid := 'a1000000-0000-0000-0000-000000000002';
  v_invoice uuid;
begin
  select id into v_invoice from public.subscription_invoices
   where tenant_id = v_tenant and status = 'paid'
   order by period_start desc limit 1;

  if v_invoice is not null and not exists (
    select 1 from public.credit_notes where tenant_id = v_tenant and kind = 'goodwill'
  ) then
    perform public.credit_note_create(jsonb_build_object(
      'tenant_id', v_tenant, 'invoice_id', v_invoice, 'amount_minor', 50000,
      'kind', 'goodwill', 'reason', 'Aik hafta slow chala — Rs 500 maaf', 'method', 'jazzcash'
    ));
  end if;
end
$$;

-- ---------- 7. support tickets (dono taraf ki baat) ----------
do $$
declare
  v_karahi uuid := 'a1000000-0000-0000-0000-000000000001';
  v_biryani uuid := 'a1000000-0000-0000-0000-000000000002';
  v_ticket uuid;
begin
  if not exists (select 1 from public.support_tickets where tenant_id = v_karahi) then
    insert into public.support_tickets (tenant_id, subject, body, status, priority, source)
    values (v_karahi, 'Pro se 2 branch aur chahiye', 'Hum doosri branch khol rahe hain — plan kya karna chahiye?', 'open', 'high', 'billing')
    returning id into v_ticket;

    perform public.ticket_reply(jsonb_build_object(
      'tenant_id', v_karahi, 'ticket_id', v_ticket, 'author', 'platform',
      'body', 'Pro mein 20 branches hain — abhi kaafi hai. Invoice bhej dein?'
    ));
  end if;

  if not exists (select 1 from public.support_tickets where tenant_id = v_biryani) then
    insert into public.support_tickets (tenant_id, subject, body, status, priority, source)
    values (v_biryani, 'Printer receipt par nahi aa raha', 'Thermal printer 80mm lagaya hai, receipt cut ho jati hai.', 'waiting', 'normal', 'phone')
    returning id into v_ticket;

    perform public.ticket_reply(jsonb_build_object(
      'tenant_id', v_biryani, 'ticket_id', v_ticket, 'author', 'platform',
      'body', 'Settings → Receipt mein paper width 80mm karein, phir bata dein.'
    ));
    perform public.ticket_reply(jsonb_build_object(
      'tenant_id', v_biryani, 'ticket_id', v_ticket, 'author', 'tenant',
      'body', 'Theek ho gaya, shukriya!'
    ));
  end if;
end
$$;

-- ---------- 8. announcements ----------
insert into public.announcements (title, body, level, is_active, expires_at)
select 'Eid par support timings', 'Eid ke 3 din support sirf WhatsApp par — 0300-0000000.', 'info', true, now() + interval '20 days'
where not exists (select 1 from public.announcements where title = 'Eid par support timings');

insert into public.announcements (title, body, level, is_active, expires_at)
select 'Deploy: aaj raat 2–3 baje', 'System 1 ghanta band rahega. Orders pehle close kar lein.', 'maintenance', true, now() + interval '2 days'
where not exists (select 1 from public.announcements where title = 'Deploy: aaj raat 2–3 baje');

-- ---------- 9. cleanup — demo ke baad ----------
-- In 3 pilot tenants ko band + anonymise kar deta hai. Asli tenant par nahi chalta.
create or replace function public.demo_saas_cleanup()
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_count integer := 0;
begin
  update public.profiles
     set full_name = 'Staff', phone = null, pin_hash = null, is_active = false
   where tenant_id in (select id from public.tenants where is_training and slug like 'pilot-%');

  update public.menu_items
     set is_active = false, is_available = false
   where tenant_id in (select id from public.tenants where is_training and slug like 'pilot-%');

  update public.dining_tables
     set is_active = false
   where tenant_id in (select id from public.tenants where is_training and slug like 'pilot-%');

  update public.tenants
     set status = 'cancelled',
         name = left(name, 3) || ' (demo band)',
         updated_at = now()
   where is_training and slug like 'pilot-%';
  get diagnostics v_count = row_count;

  return jsonb_build_object('tenants_closed', v_count);
end
$$;

revoke all on function public.demo_saas_cleanup() from public;
grant execute on function public.demo_saas_cleanup() to service_role;

-- ---------- 10. seed ke baad ek nazar ----------
select public.mrr_summary() as mrr,
       jsonb_array_length(public.dunning_queue('{}'::jsonb)) as dunning_rows,
       jsonb_array_length(public.platform_health('{}'::jsonb)) as health_rows;
