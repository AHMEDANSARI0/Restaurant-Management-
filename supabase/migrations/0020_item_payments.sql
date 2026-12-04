-- 0020_item_payments.sql
-- Phase 29: item-wise split — "ye samosa us ka, chai meri".
--
-- Ab tak bill barabar hisson mein banta tha (Phase 24). Har restaurant aisa nahi
-- chalta: kai dafa har guest apni cheez ka paisa deta hai. Us ke liye ye zaroori hai
-- ke har line par bhi pata rahe kitna mil gaya.
--
-- order_payments: bill ka paisa (jo pehle se hai)
-- order_payment_items: usi payment ka hissa kaunsi line ka tha
--
-- Jorh hamesha barabar: ek payment ke items ka jorh = us payment ki raqam.

create table public.order_payment_items (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  payment_id uuid not null,
  order_item_id uuid not null,
  quantity_milli integer not null check (quantity_milli > 0),
  amount_minor bigint not null check (amount_minor >= 0),
  created_at timestamptz not null default now(),
  unique (tenant_id, id),
  foreign key (tenant_id, payment_id)
    references public.order_payments (tenant_id, id) on delete cascade,
  foreign key (tenant_id, order_item_id)
    references public.order_items (tenant_id, id) on delete cascade
);

create index order_payment_items_payment_idx
  on public.order_payment_items (tenant_id, payment_id);
create index order_payment_items_item_idx
  on public.order_payment_items (tenant_id, order_item_id);

alter table public.order_payment_items enable row level security;

create policy order_payment_items_select on public.order_payment_items for select
  using (tenant_id = public.auth_tenant_id());

create policy order_payment_items_insert on public.order_payment_items for insert
  with check (tenant_id = public.auth_tenant_id());

-- ---------- har line par kitna mil gaya ----------
-- sirf captured payments ginte hain (voided payment ka paisa wapas)
create or replace view public.order_item_paid as
select
  oi.tenant_id,
  oi.order_id,
  oi.id as order_item_id,
  oi.line_no,
  oi.name,
  oi.quantity_milli,
  oi.total_minor,
  coalesce(sum(opi.quantity_milli) filter (where p.status = 'captured'), 0)::integer as paid_quantity_milli,
  coalesce(sum(opi.amount_minor) filter (where p.status = 'captured'), 0)::bigint as paid_minor
from public.order_items oi
left join public.order_payment_items opi
  on opi.order_item_id = oi.id and opi.tenant_id = oi.tenant_id
left join public.order_payments p
  on p.id = opi.payment_id and p.tenant_id = opi.tenant_id
group by oi.tenant_id, oi.order_id, oi.id, oi.line_no, oi.name, oi.quantity_milli, oi.total_minor;

grant select on public.order_payment_items to authenticated;
grant select on public.order_item_paid to authenticated;

-- ---------- payment ke items ek hi dafa likhein ----------
-- API payment ke baad ye RPC bulata hai. Server par bhi check hota hai:
--   * line usi order ki ho
--   * quantity baqi se zyada na ho
--   * items ka jorh payment ki raqam ke barabar ho
create or replace function public.record_payment_items(p_payload jsonb)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_tenant uuid := (p_payload ->> 'tenant_id')::uuid;
  v_payment uuid := (p_payload ->> 'payment_id')::uuid;
  v_items jsonb := coalesce(p_payload -> 'items', '[]'::jsonb);
  v_row jsonb;
  v_payment_row public.order_payments;
  v_line record;
  v_count integer := 0;
  v_sum bigint := 0;
begin
  select * into v_payment_row from public.order_payments
  where id = v_payment and tenant_id = v_tenant;

  if not found then
    raise exception 'payment % not found for this tenant', v_payment using errcode = 'P0002';
  end if;

  if v_items = '[]'::jsonb then
    return 0;
  end if;

  for v_row in select * from jsonb_array_elements(v_items) loop
    select * into v_line from public.order_item_paid
    where tenant_id = v_tenant
      and order_id = v_payment_row.order_id
      and order_item_id = (v_row ->> 'order_item_id')::uuid;

    if not found then
      raise exception 'line % is not part of this order', v_row ->> 'order_item_id'
        using errcode = '22023';
    end if;

    if (v_row ->> 'quantity_milli')::integer > (v_line.quantity_milli - v_line.paid_quantity_milli) then
      raise exception 'line % par itni quantity baqi nahi', v_row ->> 'order_item_id'
        using errcode = '22023';
    end if;

    insert into public.order_payment_items (
      tenant_id, payment_id, order_item_id, quantity_milli, amount_minor
    ) values (
      v_tenant, v_payment, (v_row ->> 'order_item_id')::uuid,
      (v_row ->> 'quantity_milli')::integer, (v_row ->> 'amount_minor')::bigint
    );

    v_sum := v_sum + (v_row ->> 'amount_minor')::bigint;
    v_count := v_count + 1;
  end loop;

  if v_sum <> v_payment_row.amount_minor then
    raise exception 'items ka jorh (%) payment ki raqam (%) ke barabar nahi', v_sum, v_payment_row.amount_minor
      using errcode = '22023';
  end if;

  return v_count;
end;
$$;

revoke all on function public.record_payment_items(jsonb) from public;
grant execute on function public.record_payment_items(jsonb) to service_role;
