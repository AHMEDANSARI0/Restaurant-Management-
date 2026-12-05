-- ============================================================
--  0049_site_payment.sql
--  Phase 48.4 — website se online payment (bina gateway ke, imandari se).
--
--  Yahan koi gateway nahi hai — na JazzCash/Easypaisa ka merchant account,
--  na card processor ke keys. Jo cheez sach mein ho sakti hai woh ye hai:
--    guest kehta hai "main ne transfer kar diya", reference/TID likhta hai,
--    aur restaurant ka bandah apne account mein dekh kar CONFIRM karta hai.
--    Paisa sirf confirm hone par likha jata hai (0031 ka payment_claim_confirm).
--
--  Ye migration website ke liye do chhoti cheezein karti hai:
--    * site_payment_view(slug, token) — guest ko sirf apne order ka bill,
--      sirf online methods (cash/cod nahi), aur usi restaurant ka.
--    * payment_claim_queue mein `source` + `customer_phone` — admin ko pata
--      chale ke ye dawa website ke order ki hai.
-- ============================================================

-- ---------- 1. guest ka payment view (tenant + website scoped) ----------
create or replace function public.site_payment_view(p_tenant_slug text, p_token uuid)
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_tenant public.tenants;
  v_order public.orders;
  v_bill jsonb;
begin
  select * into v_tenant from public.tenants where slug = lower(btrim(coalesce(p_tenant_slug, '')));
  if v_tenant.id is null or v_tenant.status in ('suspended', 'cancelled') then
    raise exception 'restaurant not found' using errcode = 'P0002';
  end if;

  select * into v_order from public.orders
   where public_token = p_token and tenant_id = v_tenant.id;

  if v_order.id is null then
    raise exception 'order not found' using errcode = 'P0002';
  end if;

  v_bill := public.public_claim_view(p_token);

  -- cash aur cod ka claim nahi banta — guest ko sirf woh tareeqe dikhte hain
  -- jin par asli online transfer ho sakta hai.
  return v_bill || jsonb_build_object(
    'methods', coalesce((
      select jsonb_agg(m order by m ->> 'sort_order')
      from (
        select jsonb_build_object('code', pm.code, 'name', pm.name, 'sort_order', pm.sort_order) as m
        from public.payment_methods pm
        where pm.tenant_id = v_tenant.id
          and pm.is_active
          and pm.code in ('wallet_transfer', 'card')
      ) rows
    ), '[]'::jsonb),
    'order_source', v_order.source,
    'order_type', v_order.order_type,
    'order_status', v_order.status
  );
end
$$;

-- ---------- 2. admin queue: source + phone ----------
create or replace function public.payment_claim_queue(p_payload jsonb)
returns jsonb
language sql stable security definer set search_path = public
as $$
  select coalesce(
    jsonb_agg(row order by row ->> 'claimed_at' desc),
    '[]'::jsonb
  )
  from (
    select jsonb_build_object(
      'id', c.id,
      'order_id', c.order_id,
      'order_number', o.order_number,
      'table_label', o.table_label,
      'table_id', o.table_id,
      'amount_minor', c.amount_minor,
      'currency', c.currency,
      'currency_exponent', c.currency_exponent,
      'method_code', c.method_code,
      'reference', c.reference,
      'note', c.note,
      'status', c.status,
      'claimed_from', c.claimed_from,
      'claimed_at', c.claimed_at,
      'waiting_minutes', floor(extract(epoch from (now() - c.claimed_at)) / 60)::int,
      'decided_at', c.decided_at,
      'decision_reason', c.decision_reason,
      'payment_id', c.payment_id,
      'reconciled_at', c.reconciled_at,
      'branch_id', c.branch_id,
      'source', o.source,
      'order_type', o.order_type,
      'customer_name', o.customer_name,
      'customer_phone', o.customer_phone,
      'threshold_minor', public.claim_approval_threshold_minor(c.tenant_id)
    ) as row
    from public.payment_claims c
    join public.orders o on o.id = c.order_id and o.tenant_id = c.tenant_id
    where c.tenant_id = (p_payload ->> 'tenant_id')::uuid
      and (
        nullif(btrim(coalesce(p_payload ->> 'branch_id', '')), '') is null
        or c.branch_id = (p_payload ->> 'branch_id')::uuid
      )
      and (
        nullif(btrim(coalesce(p_payload ->> 'table_id', '')), '') is null
        or o.table_id = (p_payload ->> 'table_id')::uuid
      )
      and (
        coalesce((p_payload ->> 'all')::boolean, false)
        or c.status = 'pending'
        or c.claimed_at >= now() - interval '2 days'
      )
    order by c.claimed_at desc
    limit greatest(1, least(coalesce((p_payload ->> 'limit')::int, 50), 200))
  ) rows;
$$;

-- ---------- 3. grants ----------
revoke all on function public.site_payment_view(text, uuid) from public;
grant execute on function public.site_payment_view(text, uuid) to anon, authenticated, service_role;
