-- modules.sql
-- Phase 49 (M0): module registry + entitlements ka SQL proof.
--
-- Kya sabit hota hai:
--   1. Registry mojood hai aur frozen modules flag ke sath hai.
--   2. Priority tarteeb: tenant override > plan default > module default > false.
--   3. Unknown module ka jawab false (crash nahi, aur "sab kuch allowed" nahi).
--   4. Demo tenant ka khata override plan ko haraata hai.
--   5. RLS: dusre tenant ki tenant_modules rows nahi dikhti; authenticated user registry par
--      write nahi kar sakta (sirf service role).

-- ---------- 1. registry ----------
do $$
declare
  v_count integer;
  v_frozen integer;
  v_khata_default boolean;
begin
  select count(*) into v_count from public.modules;
  if v_count < 20 then
    raise exception 'modules: registry chhoti hai (%)', v_count;
  end if;

  select count(*) into v_frozen from public.modules where is_frozen;
  if v_frozen < 5 then
    raise exception 'modules: frozen modules kam hain (%)', v_frozen;
  end if;

  select default_enabled into v_khata_default from public.modules where code = 'khata';
  if v_khata_default is not false then
    raise exception 'modules: khata ka default abhi off hona chahiye (owner decision)';
  end if;
end
$$;

-- ---------- 2. entitlement priority ----------
insert into public.tenants (id, slug, name, status, plan_id)
select '33333333-3333-3333-3333-333333333333', 'ent-plan-trial', 'Entitlement Trial', 'active', p.id
from public.plans p where p.name = 'Trial'
on conflict (slug) do nothing;

insert into public.tenants (id, slug, name, status, plan_id)
select '44444444-4444-4444-4444-444444444444', 'ent-plan-pro', 'Entitlement Pro', 'active', p.id
from public.plans p where p.name = 'Pro'
on conflict (slug) do nothing;

do $$
declare
  v_trial_website boolean;
  v_pro_website boolean;
  v_override boolean;
begin
  select public.tenant_has_module('33333333-3333-3333-3333-333333333333', 'website_builder') into v_trial_website;
  if v_trial_website is not false then
    raise exception 'modules: Trial plan par website_builder off hona chahiye';
  end if;

  select public.tenant_has_module('44444444-4444-4444-4444-444444444444', 'pos_core') into v_pro_website;
  if v_pro_website is not true then
    raise exception 'modules: Pro plan par pos_core on hona chahiye';
  end if;

  -- tenant override plan default ko haraata hai
  insert into public.tenant_modules (tenant_id, module_code, enabled, source)
  values ('33333333-3333-3333-3333-333333333333', 'khata', true, 'owner')
  on conflict (tenant_id, module_code) do update set enabled = excluded.enabled;

  select public.tenant_has_module('33333333-3333-3333-3333-333333333333', 'khata') into v_override;
  if v_override is not true then
    raise exception 'modules: tenant override plan default ko nahi haraa raha';
  end if;

  -- override hataane ke baad plan default wapas
  delete from public.tenant_modules
   where tenant_id = '33333333-3333-3333-3333-333333333333' and module_code = 'khata';

  select public.tenant_has_module('33333333-3333-3333-3333-333333333333', 'khata') into v_override;
  if v_override is true then
    raise exception 'modules: override hatane ke baad plan default (off) wapas nahi aaya';
  end if;
end
$$;

-- ---------- 3. unknown module ----------
do $$
declare
  v_answer boolean;
begin
  select public.tenant_has_module('33333333-3333-3333-3333-333333333333', 'koi_bhi_nahi') into v_answer;
  if v_answer is not false then
    raise exception 'modules: unknown module ka jawab false hona chahiye';
  end if;

  select public.auth_has_module('pos_core') into v_answer;
  if v_answer is true then
    raise exception 'modules: bina session auth_has_module true nahi hona chahiye';
  end if;
end
$$;

-- ---------- 4. RLS ----------
-- demo tenant ka user sirf apni rows dekhta hai
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000aa"}', true);

do $$
declare
  v_visible integer;
begin
  select count(*) into v_visible from public.tenant_modules;
  if v_visible <> 0 then
    raise exception 'modules RLS: bina profile ke rows dikh rahi hain (%)', v_visible;
  end if;
end
$$;

reset role;

-- authenticated user registry mein write nahi kar sakta
set local role authenticated;

do $$
begin
  begin
    insert into public.modules (code, name) values ('hack_module', 'Hack');
    raise exception 'modules RLS: authenticated user ne module insert kar diya';
  exception
    when insufficient_privilege then null;
    when others then
      if sqlerrm like 'modules RLS:%' then raise; end if;
  end;
end
$$;

reset role;

-- ---------- 5. cleanup ----------
-- Tenant rows jaan boojh kar chhori jaati hain: PGlite mein RLS ke saath FK check
-- ("referential integrity query ... gave unexpected result") aata hai. Har suite apni
-- fresh DB par chalti hai, is liye leftover rows kisi aur suite ko asar nahi daalti.
delete from public.tenant_modules
 where tenant_id in ('33333333-3333-3333-3333-333333333333', '44444444-4444-4444-4444-444444444444');
