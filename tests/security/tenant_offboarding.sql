-- Phase 47.5 — credit notes (paisa wapas), export, offboard.

do $$
declare
  v_tenant uuid := '99999999-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
  v_other uuid := '99999999-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
  v_code text := 'basic';
  v_invoice uuid;
  v_json jsonb;
begin
  select code into v_code from public.plans where code = 'basic';
  if v_code is null then
    insert into public.plans (code, name, price_minor, currency, interval, max_branches, max_staff, max_tables, max_menu_items, max_orders_per_month)
    values ('basic', 'Basic', 499900, 'PKR', 'month', 3, 25, 60, 400, 6000)
    on conflict (code) do nothing;
  end if;

  insert into public.tenants (id, slug, name, status)
  values (v_tenant, 'offboard-demo', 'Offboard Demo', 'active'),
         (v_other, 'offboard-other', 'Offboard Other', 'active')
  on conflict do nothing;

  perform public.plan_assign(jsonb_build_object('tenant_id', v_tenant, 'plan_code', 'basic', 'status', 'active'));

  v_json := public.subscription_invoice_generate(jsonb_build_object(
    'tenant_id', v_tenant, 'period_start', date_trunc('month', now())::text, 'due_days', 7
  ));
  v_invoice := (v_json ->> 'id')::uuid;

  -- ---------- 1. credit note ----------
  v_json := public.credit_note_create(jsonb_build_object(
    'tenant_id', v_tenant, 'invoice_id', v_invoice, 'amount_minor', 100000,
    'kind', 'refund', 'reason', 'Do din down tha', 'method', 'jazzcash'
  ));
  if (v_json ->> 'amount_minor')::bigint <> 100000 then
    raise exception 'credit note amount ghalat: %', v_json;
  end if;

  -- invoice ki raqam se zyada nahi
  begin
    perform public.credit_note_create(jsonb_build_object(
      'tenant_id', v_tenant, 'invoice_id', v_invoice, 'amount_minor', 900000,
      'kind', 'refund', 'reason', 'zyada'
    ));
    raise exception 'invoice se zyada credit note qabool ho gaya';
  exception
    when sqlstate '22023' then null;
  end;

  -- 0 ya negative mana
  begin
    perform public.credit_note_create(jsonb_build_object(
      'tenant_id', v_tenant, 'amount_minor', 0, 'reason', 'kuch nahi'
    ));
    raise exception '0 credit note qabool ho gaya';
  exception
    when sqlstate '22023' then null;
  end;

  -- wajah zaroori
  begin
    perform public.credit_note_create(jsonb_build_object('tenant_id', v_tenant, 'amount_minor', 5000));
    raise exception 'bina wajah credit note qabool ho gaya';
  exception
    when sqlstate '22023' then null;
  end;

  -- ghalat kind
  begin
    perform public.credit_note_create(jsonb_build_object(
      'tenant_id', v_tenant, 'amount_minor', 5000, 'reason', 'test', 'kind', 'bakshish'
    ));
    raise exception 'ghalat kind qabool ho gayi';
  exception
    when sqlstate '22023' then null;
  end;

  -- credit note update nahi hoti
  begin
    update public.credit_notes set amount_minor = 1 where tenant_id = v_tenant;
    raise exception 'credit note badal gayi';
  exception
    when sqlstate '22023' then null;
  end;

  -- list sirf apna tenant
  v_json := public.credit_note_list(jsonb_build_object('tenant_id', v_tenant));
  if jsonb_array_length(v_json) <> 1 then
    raise exception 'credit note list 1 nahi: %', v_json;
  end if;

  -- ---------- 2. export ----------
  v_json := public.tenant_export(jsonb_build_object('tenant_id', v_tenant));
  if v_json -> 'tenant' ->> 'slug' <> 'offboard-demo' then
    raise exception 'export mein tenant ghalat';
  end if;
  if not (v_json ? 'menu_items') or not (v_json ? 'order_summary') or not (v_json ? 'invoices') then
    raise exception 'export mein sections missing: %', (select jsonb_object_keys(v_json)::text from jsonb_object_keys(v_json));
  end if;
  if (v_json -> 'invoices' -> 0 ->> 'amount_minor')::bigint <> 499900 then
    raise exception 'export invoice amount ghalat: %', v_json -> 'invoices';
  end if;
  if v_json -> 'tenant' ? 'plan_id' then
    raise exception 'export mein plan_id (internal) chala gaya';
  end if;

  begin
    perform public.tenant_export('{}'::jsonb);
    raise exception 'khaali tenant_id par export chala';
  exception
    when sqlstate '22023' then null;
  end;

  -- ---------- 3. offboard ----------
  -- wipe bina slug confirm nahi
  begin
    perform public.tenant_offboard(jsonb_build_object(
      'tenant_id', v_tenant, 'mode', 'wipe', 'reason', 'test'
    ));
    raise exception 'wipe bina confirm chala gaya';
  exception
    when sqlstate '22023' then null;
  end;

  -- ghalat mode
  begin
    perform public.tenant_offboard(jsonb_build_object(
      'tenant_id', v_tenant, 'mode', 'delete-everything', 'reason', 'test'
    ));
    raise exception 'ghalat mode qabool ho gaya';
  exception
    when sqlstate '22023' then null;
  end;

  -- anonymise: tenant cancel, staff scrub, row bachi
  v_json := public.tenant_offboard(jsonb_build_object(
    'tenant_id', v_tenant, 'mode', 'anonymise', 'reason', 'customer ne account band kiya'
  ));
  if (v_json ->> 'deleted')::boolean then
    raise exception 'anonymise mein tenant delete ho gaya';
  end if;
  if (select status from public.tenants where id = v_tenant) <> 'cancelled' then
    raise exception 'anonymise ke baad status cancelled nahi';
  end if;
  if exists (select 1 from public.profiles where tenant_id = v_tenant and is_active) then
    raise exception 'anonymise ke baad staff active hai';
  end if;
  if exists (select 1 from public.profiles where tenant_id = v_tenant and phone is not null) then
    raise exception 'anonymise ke baad phone bacha';
  end if;

  -- wipe: slug confirm ke saath — menu/tables/customers jaate hain, tenant row + invoices rehte hain
  insert into public.menu_categories (id, tenant_id, name)
  values ('99999999-cccc-cccc-cccc-cccccccccccc', v_other, 'Purani list')
  on conflict do nothing;

  insert into public.menu_items (tenant_id, category_id, name, base_price_minor)
  values (v_other, '99999999-cccc-cccc-cccc-cccccccccccc', 'Purana item', 20000);

  perform public.plan_assign(jsonb_build_object('tenant_id', v_other, 'plan_code', 'basic', 'status', 'active'));
  perform public.subscription_invoice_generate(jsonb_build_object(
    'tenant_id', v_other, 'period_start', date_trunc('month', now())::text, 'due_days', 7
  ));

  v_json := public.tenant_offboard(jsonb_build_object(
    'tenant_id', v_other, 'mode', 'wipe', 'reason', 'spam', 'confirm_slug', 'offboard-other'
  ));
  if not (v_json ->> 'deleted')::boolean then
    raise exception 'wipe mein deleted true nahi: %', v_json;
  end if;
  if (v_json ->> 'menu_deleted')::int < 1 then
    raise exception 'wipe mein menu delete nahi hua: %', v_json;
  end if;
  if exists (select 1 from public.menu_items where tenant_id = v_other) then
    raise exception 'wipe ke baad menu items bache';
  end if;
  if not exists (select 1 from public.tenants where id = v_other and status = 'cancelled') then
    raise exception 'wipe ke baad tenant row cancel nahi hui';
  end if;
  -- financial record jaan boojh kar bacha (orders_no_delete rule)
  if (v_json ->> 'invoices_kept')::int < 1 then
    raise exception 'wipe mein invoices_kept 0 hai';
  end if;

  raise notice 'tenant_offboarding: OK';
end
$$;
