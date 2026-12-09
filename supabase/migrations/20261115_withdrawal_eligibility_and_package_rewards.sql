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
end
where amount_usd in (50, 100, 200, 300, 500);

with rewarded_packages as (
  update public.user_packages up
  set activation_reward_usd = p.activation_reward_usd
  from public.packages p
  join public.deposits d on d.package_id = p.id
  where up.package_id = p.id
    and up.deposit_id = d.id
    and up.user_id = d.user_id
    and up.status = 'active'
    and d.status = 'confirmed'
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

create or replace function public.get_withdrawal_eligibility()
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  current_user_id uuid := auth.uid();
  profile_row public.profiles%rowtype;
  has_active_package boolean;
  qualifying_earnings numeric(20, 6);
  mining_active boolean;
begin
  if current_user_id is null then
    raise exception 'Authentication required';
  end if;

  perform public.settle_daily_mining_accrual(current_user_id, clock_timestamp());

  select * into profile_row
  from public.profiles
  where id = current_user_id;
  if not found then
    raise exception 'Profile does not exist';
  end if;

  select exists (
    select 1
    from public.user_packages up
    join public.deposits d on d.id = up.deposit_id
    where up.user_id = current_user_id
      and up.status = 'active'
      and d.status = 'confirmed'
  ) into has_active_package;

  select profile_row.total_mined_earnings + coalesce(sum(rc.amount_usd), 0)
  into qualifying_earnings
  from public.referral_commissions rc
  where rc.referrer_id = current_user_id;

  mining_active := not public.can_user_withdraw(current_user_id);

  return jsonb_build_object(
    'mining_active', mining_active,
    'available_balance', profile_row.available_balance,
    'has_active_package', has_active_package,
    'qualifying_earnings', qualifying_earnings,
    'withdrawal_unlocked',
      has_active_package
      and qualifying_earnings >= 50
      and profile_row.available_balance >= 50
      and not mining_active
  );
end;
$$;

create or replace function public.request_withdrawal(
  p_chain text,
  p_payout_address text,
  p_amount_usd numeric
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  current_user_id uuid := auth.uid();
  profile_row public.profiles%rowtype;
  withdrawal_row public.withdrawals%rowtype;
  eligibility jsonb;
begin
  if current_user_id is null then
    raise exception 'Authentication required';
  end if;
  if p_chain is null
    or p_chain not in ('TRON', 'BSC')
    or p_payout_address is null
    or (
      (p_chain = 'TRON' and trim(p_payout_address) !~ '^T[1-9A-HJ-NP-Za-km-z]{33}$')
      or (p_chain = 'BSC' and trim(p_payout_address) !~ '^0x[0-9A-Fa-f]{40}$')
    )
    or p_amount_usd is null
    or p_amount_usd <= 0
    or round(p_amount_usd, 6) <> p_amount_usd then
    return jsonb_build_object('ok', false, 'code', 'INVALID_REQUEST');
  end if;

  select * into profile_row
  from public.profiles
  where id = current_user_id
  for update;
  if not found then
    raise exception 'Profile does not exist';
  end if;

  eligibility := public.get_withdrawal_eligibility();

  if not (eligibility ->> 'has_active_package')::boolean then
    return jsonb_build_object('ok', false, 'code', 'PACKAGE_REQUIRED');
  end if;
  if (eligibility ->> 'qualifying_earnings')::numeric < 50 then
    return jsonb_build_object('ok', false, 'code', 'EARNINGS_REQUIRED');
  end if;
  if (eligibility ->> 'mining_active')::boolean then
    return jsonb_build_object('ok', false, 'code', 'MINING_ACTIVE');
  end if;
  if p_amount_usd < 50 then
    return jsonb_build_object('ok', false, 'code', 'MINIMUM_WITHDRAWAL');
  end if;

  select * into profile_row
  from public.profiles
  where id = current_user_id
  for update;
  if profile_row.available_balance < p_amount_usd then
    return jsonb_build_object('ok', false, 'code', 'INSUFFICIENT_BALANCE');
  end if;

  update public.profiles
  set available_balance = available_balance - p_amount_usd,
      updated_at = now()
  where id = current_user_id
    and available_balance >= p_amount_usd;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'INSUFFICIENT_BALANCE');
  end if;

  insert into public.withdrawals (
    user_id, chain, payout_address, amount_usd, status, locked_until, funds_reserved
  )
  values (
    current_user_id, p_chain, trim(p_payout_address), p_amount_usd,
    'pending', clock_timestamp() + interval '48 hours', true
  )
  returning * into withdrawal_row;

  return jsonb_build_object(
    'ok', true,
    'withdrawal_id', withdrawal_row.id,
    'status', withdrawal_row.status,
    'locked_until', withdrawal_row.locked_until
  );
end;
$$;

revoke all on function public.get_withdrawal_eligibility() from public, anon;
revoke all on function public.request_withdrawal(text, text, numeric) from public, anon;
grant execute on function public.get_withdrawal_eligibility() to authenticated;
grant execute on function public.request_withdrawal(text, text, numeric) to authenticated;

notify pgrst, 'reload schema';

commit;
