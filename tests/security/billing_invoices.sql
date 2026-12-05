-- Phase 47.2 — subscription invoices, dunning aur MRR.

do $$
declare
  v_tenant uuid := '99999999-3333-3333-3333-333333333333';
  v_invoice uuid;
  v_json jsonb;
  v_int integer;
  v_date date := date_trunc('month', now())::date;
begin
  insert into public.tenants (id, slug, name, status)
  values (v_tenant, 'invoice-demo', 'Invoice Demo', 'active')
  on conflict do nothing;

  -- Basic plan par active (qeemat 4999.00 => 499900 minor)
  perform public.plan_assign(jsonb_build_object(
    'tenant_id', v_tenant, 'plan_code', 'basic', 'status', 'active'
  ));

  -- ---------- 1. invoice banti hai ----------
  v_json := public.subscription_invoice_generate(jsonb_build_object(
    'tenant_id', v_tenant, 'period_start', v_date, 'due_days', 7
  ));
  v_invoice := (v_json ->> 'id')::uuid;
  if v_json ->> 'status' <> 'sent' then
    raise exception 'nayi invoice ka status sent nahi: %', v_json;
  end if;
  if (v_json ->> 'amount_minor')::int <> 499900 then
    raise exception 'invoice amount plan se nahi aya: %', v_json;
  end if;

  -- ---------- 2. dobara = duplicate nahi ----------
  v_json := public.subscription_invoice_generate(jsonb_build_object(
    'tenant_id', v_tenant, 'period_start', v_date
  ));
  select count(*) into v_int from public.subscription_invoices
  where tenant_id = v_tenant and period_start = v_date;
  if v_int <> 1 then
    raise exception 'us mahine ki % invoices ban gayin (1 chahiye)', v_int;
  end if;

  -- ---------- 3. invoice list ----------
  v_json := public.subscription_invoice_list(jsonb_build_object('tenant_id', v_tenant));
  if jsonb_array_length(v_json) <> 1 then
    raise exception 'invoice list mein 1 nahi: %', v_json;
  end if;
  if (v_json -> 0 ->> 'dunning')::int <> 0 then
    raise exception 'shuru mein dunning 0 honi chahiye';
  end if;

  -- ---------- 4. overdue -> dunning queue ----------
  update public.subscription_invoices
     set due_at = now() - interval '10 days'
   where id = v_invoice;

  v_json := public.dunning_queue(jsonb_build_object('tenant_id', v_tenant));
  if jsonb_array_length(v_json) <> 1 then
    raise exception 'dunning queue mein invoice nahi aayi';
  end if;
  if (v_json -> 0 ->> 'days_overdue')::int <> 10 then
    raise exception 'days_overdue 10 nahi: %', v_json;
  end if;

  -- ---------- 5. dunning log ----------
  v_json := public.dunning_log(jsonb_build_object(
    'tenant_id', v_tenant, 'invoice_id', v_invoice, 'channel', 'whatsapp', 'outcome', 'sent',
    'note', 'pehla reminder'
  ));
  if (v_json ->> 'attempts')::int <> 1 then
    raise exception 'pehla dunning attempt record nahi hua';
  end if;

  perform public.dunning_log(jsonb_build_object(
    'tenant_id', v_tenant, 'invoice_id', v_invoice, 'channel', 'call', 'outcome', 'promised'
  ));

  v_json := public.subscription_invoice_list(jsonb_build_object('tenant_id', v_tenant));
  if (v_json -> 0 ->> 'dunning')::int <> 2 then
    raise exception 'invoice par 2 attempts nahi dikh rahe: %', v_json;
  end if;

  -- dunning row delete nahi hoti
  begin
    delete from public.dunning_attempts where tenant_id = v_tenant;
    raise exception 'dunning row delete ho gayi';
  exception
    when others then
      if sqlerrm not like '%delete nahi hota%' then raise; end if;
  end;

  -- ---------- 6. past_due + grace ----------
  v_json := public.subscription_mark_past_due(jsonb_build_object('tenant_id', v_tenant, 'grace_days', 7));
  if (v_json ->> 'tenants_marked')::int <> 1 then
    raise exception 'past_due mark nahi hua: %', v_json;
  end if;

  v_json := public.tenant_plan(v_tenant);
  if v_json ->> 'status' <> 'past_due' then
    raise exception 'plan status past_due nahi: %', v_json;
  end if;
  if (v_json ->> 'read_only')::boolean then
    raise exception 'grace ke andar read-only nahi hona chahiye';
  end if;

  -- ---------- 7. paisa aya = paid + plan aage ----------
  v_json := public.subscription_invoice_pay(jsonb_build_object(
    'tenant_id', v_tenant, 'invoice_id', v_invoice, 'method', 'jazzcash', 'reference', 'JC-778812'
  ));
  if v_json ->> 'status' <> 'paid' then
    raise exception 'invoice paid nahi hui: %', v_json;
  end if;

  v_json := public.tenant_plan(v_tenant);
  if v_json ->> 'status' <> 'active' then
    raise exception 'payment ke baad plan active nahi hua: %', v_json;
  end if;
  if v_json ->> 'reason' is not null then
    raise exception 'payment ke baad read-only wajah baqi hai: %', v_json;
  end if;

  -- dobara pay = idempotent
  v_json := public.subscription_invoice_pay(jsonb_build_object(
    'tenant_id', v_tenant, 'invoice_id', v_invoice, 'method', 'cash'
  ));
  if not coalesce((v_json ->> 'already_paid')::boolean, false) then
    raise exception 'dobara payment par already_paid nahi aya: %', v_json;
  end if;

  -- ---------- 8. ghalat method / void / ghair tenant ----------
  begin
    perform public.subscription_invoice_pay(jsonb_build_object(
      'tenant_id', v_tenant, 'invoice_id', v_invoice, 'method', 'bitcoin'
    ));
    raise exception 'ghalat method qabool ho gaya';
  exception
    when sqlstate '22023' then null;
  end;

  begin
    perform public.dunning_log(jsonb_build_object(
      'tenant_id', '99999999-4444-4444-4444-444444444444',
      'invoice_id', v_invoice, 'channel', 'whatsapp'
    ));
    raise exception 'dusre tenant ne invoice par dunning likh di';
  exception
    when sqlstate 'P0002' then null;
  end;

  -- 0 qeemat par invoice nahi banti
  perform public.plan_assign(jsonb_build_object(
    'tenant_id', v_tenant, 'plan_code', 'trial', 'status', 'active'
  ));
  begin
    perform public.subscription_invoice_generate(jsonb_build_object(
      'tenant_id', v_tenant, 'period_start', (v_date + interval '1 month')::date
    ));
    raise exception 'free plan par invoice ban gayi';
  exception
    when sqlstate '22023' then null;
  end;

  -- ---------- 9. MRR summary ----------
  -- (upar trial par switch kiya tha — MRR ke liye wapas paid plan)
  perform public.plan_assign(jsonb_build_object(
    'tenant_id', v_tenant, 'plan_code', 'basic', 'status', 'active'
  ));
  v_json := public.mrr_summary();
  if (v_json ->> 'active')::int < 1 then
    raise exception 'MRR summary mein active tenants 0 hain: %', v_json;
  end if;
  if (v_json ->> 'mrr_minor')::int <= 0 then
    raise exception 'MRR 0 hai jabke Basic active hai: %', v_json;
  end if;
  if (v_json ->> 'collected_30d_minor')::int < 499900 then
    raise exception 'collected_30d mein paid invoice nahi gini gayi: %', v_json;
  end if;
  if not (v_json ? 'overdue_invoices') then
    raise exception 'mrr_summary mein overdue_invoices key nahi';
  end if;

  raise notice 'billing_invoices: OK';
end
$$;
