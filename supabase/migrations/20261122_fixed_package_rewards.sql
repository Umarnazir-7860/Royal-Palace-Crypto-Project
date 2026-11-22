begin;

alter table public.packages
  add column if not exists activation_reward_usd numeric(20, 6) not null default 0
    check (activation_reward_usd >= 0);

alter table public.user_packages
  add column if not exists activation_reward_usd numeric(20, 6) not null default 0
    check (activation_reward_usd >= 0);

update public.packages
set activation_reward_usd = case amount_usd
      when 100 then 5
      when 200 then 5
      when 300 then 5
      when 500 then 5
      else 0
    end,
    level_1_commission_percent = 0,
    level_2_commission_percent = 0,
    level_3_commission_percent = 0
where amount_usd in (50, 100, 200, 300, 500);

alter table public.packages
  alter column level_1_commission_percent set default 0,
  alter column level_2_commission_percent set default 0,
  alter column level_3_commission_percent set default 0;

with rewarded_packages as (
  update public.user_packages up
  set activation_reward_usd = p.activation_reward_usd
  from public.packages p
  join public.deposits d
    on d.id = up.deposit_id
   and d.package_id = p.id
   and d.user_id = up.user_id
   and d.status = 'confirmed'
  where up.package_id = p.id
    and up.status = 'active'
    and up.activation_reward_usd = 0
    and p.activation_reward_usd > 0
  returning up.user_id, up.activation_reward_usd
),
reward_totals as (
  select user_id, sum(activation_reward_usd) as amount
  from rewarded_packages
  group by user_id
),
updated_profiles as (
  update public.profiles p
  set available_balance = p.available_balance + reward_totals.amount,
      updated_at = now()
  from reward_totals
  where p.id = reward_totals.user_id
  returning p.id
)
insert into public.transactions (user_id, type, amount)
select rewarded_packages.user_id, 'package_reward', rewarded_packages.activation_reward_usd
from rewarded_packages
join updated_profiles on updated_profiles.id = rewarded_packages.user_id;

create or replace function public.grant_package_activation_reward()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  reward_amount numeric(20, 6);
begin
  select p.activation_reward_usd
  into reward_amount
  from public.packages p
  join public.deposits d
    on d.id = new.deposit_id
   and d.user_id = new.user_id
   and d.package_id = new.package_id
   and d.status = 'confirmed'
  where p.id = new.package_id
    and new.status = 'active';

  if not found then
    return new;
  end if;

  if reward_amount > 0 then
    update public.user_packages
    set activation_reward_usd = reward_amount
    where id = new.id
      and activation_reward_usd = 0;

    if found then
      update public.profiles
      set available_balance = available_balance + reward_amount,
          updated_at = now()
      where id = new.user_id;

      insert into public.transactions (user_id, type, amount)
      values (new.user_id, 'package_reward', reward_amount);
    end if;
  end if;

  return new;
end;
$$;

revoke all on function public.grant_package_activation_reward() from public, anon, authenticated;

drop trigger if exists grant_package_activation_reward on public.user_packages;
create trigger grant_package_activation_reward
after insert on public.user_packages
for each row execute function public.grant_package_activation_reward();

create or replace function public.process_verified_deposit(
  p_user_id uuid,
  p_tx_hash text,
  p_chain text,
  p_package_id uuid,
  p_amount_usd numeric,
  p_from_address text
)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  selected_package public.packages%rowtype;
  new_deposit_id uuid;
  direct_referrer uuid;
  referrer_bonus numeric(20, 6);
begin
  if p_chain not in ('TRON', 'BSC') then
    raise exception 'Unsupported chain';
  end if;
  if not exists (select 1 from public.profiles where id = p_user_id) then
    raise exception 'Profile does not exist';
  end if;

  select * into selected_package
  from public.packages
  where id = p_package_id and is_active = true
  for share;

  if not found or selected_package.amount_usd <> p_amount_usd then
    raise exception 'Package amount does not match';
  end if;

  insert into public.deposits (user_id, package_id, chain, tx_hash, from_address, amount_usd, status)
  values (p_user_id, p_package_id, p_chain, lower(p_tx_hash), p_from_address, p_amount_usd, 'confirmed')
  returning id into new_deposit_id;

  insert into public.user_packages (user_id, package_id, deposit_id, invested_amount)
  values (p_user_id, p_package_id, new_deposit_id, p_amount_usd);

  update public.profiles
  set invested_balance = invested_balance + p_amount_usd, updated_at = now()
  where id = p_user_id;

  select referrer_id into direct_referrer
  from public.referrals
  where user_id = p_user_id and level = 1;

  referrer_bonus := case selected_package.amount_usd
    when 100 then 5
    when 200 then 15
    when 300 then 20
    when 500 then 25
    else 0
  end;

  if direct_referrer is not null and referrer_bonus > 0 then
    insert into public.referral_commissions (deposit_id, referrer_id, investor_id, level, amount_usd)
    values (new_deposit_id, direct_referrer, p_user_id, 1, referrer_bonus);

    update public.profiles
    set available_balance = available_balance + referrer_bonus, updated_at = now()
    where id = direct_referrer;
  end if;

  return new_deposit_id;
end;
$$;

revoke all on function public.process_verified_deposit(uuid, text, text, uuid, numeric, text) from public, anon, authenticated;
grant execute on function public.process_verified_deposit(uuid, text, text, uuid, numeric, text) to service_role;

notify pgrst, 'reload schema';

commit;
