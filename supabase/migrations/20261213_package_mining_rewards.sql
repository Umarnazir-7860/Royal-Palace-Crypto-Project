begin;

update public.packages
set activation_reward_usd = case amount_usd
  when 50 then 0
  when 100 then 5
  when 200 then 5
  when 300 then 5
  when 500 then 5
end
where amount_usd in (50, 100, 200, 300, 500);

alter table public.profiles
  drop constraint if exists profiles_mining_session_multiplier_check,
  add constraint profiles_mining_session_multiplier_check
    check (mining_session_multiplier >= 0.6 and mining_session_multiplier <= 2.5);

create or replace function public.get_current_mining_multiplier(p_user_id uuid)
returns numeric
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
  current_user_id uuid := auth.uid();
  confirmed_deposits numeric(20, 6);
  current_balance numeric(20, 6);
  balance_funded_package_total numeric(20, 6);
  qualifying_funds numeric(20, 6);
begin
  if current_user_id is null or current_user_id <> p_user_id then
    raise exception 'Authentication required';
  end if;

  select coalesce(sum(d.amount_usd), 0)
  into confirmed_deposits
  from public.deposits d
  where d.user_id = p_user_id
    and d.status = 'confirmed';

  select available_balance
  into current_balance
  from public.profiles
  where id = p_user_id;
  if not found then
    raise exception 'Profile does not exist';
  end if;

  select coalesce(sum(up.invested_amount), 0)
  into balance_funded_package_total
  from public.user_packages up
  where up.user_id = p_user_id
    and up.deposit_id is null
    and up.status = 'active';

  qualifying_funds := greatest(
    confirmed_deposits,
    current_balance + balance_funded_package_total
  );

  return case
    when qualifying_funds >= 500 then 2.0
    when qualifying_funds >= 300 then 1.5
    when qualifying_funds >= 200 then 1.25
    when qualifying_funds >= 100 then 1.0
    when qualifying_funds >= 50 then 0.6
    else 0
  end;
end;
$$;

create or replace function public.claim_daily_mining_reward()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  current_user_id uuid := auth.uid();
  user_profile public.profiles%rowtype;
  confirmed_deposit_total numeric(20, 6);
  claim_time timestamptz := clock_timestamp();
  next_mining_at timestamptz;
  selected_multiplier numeric(10, 4);
begin
  if current_user_id is null then
    raise exception 'Authentication required';
  end if;

  select * into user_profile
  from public.profiles
  where id = current_user_id
  for update;
  if not found then
    raise exception 'Profile does not exist';
  end if;

  if user_profile.last_mined_at is not null
    and user_profile.last_mined_at > claim_time - interval '24 hours' then
    perform public.settle_daily_mining_accrual(current_user_id, claim_time);
    select * into user_profile
    from public.profiles
    where id = current_user_id;
    select coalesce(sum(d.amount_usd), 0)
    into confirmed_deposit_total
    from public.deposits d
    where d.user_id = current_user_id
      and d.status = 'confirmed';
    next_mining_at := user_profile.last_mined_at + interval '24 hours';
    return jsonb_build_object(
      'status', 'mining',
      'total_deposit', confirmed_deposit_total,
      'available_balance', user_profile.available_balance,
      'total_mined_earnings', user_profile.total_mined_earnings,
      'mining_session_credited', user_profile.mining_session_credited,
      'mining_session_multiplier', user_profile.mining_session_multiplier,
      'last_mined_at', user_profile.last_mined_at,
      'next_claim_at', next_mining_at,
      'remaining_seconds', greatest(0, ceil(extract(epoch from (next_mining_at - claim_time)))::integer)
    );
  end if;

  if user_profile.last_mined_at is not null then
    perform public.settle_daily_mining_accrual(current_user_id, claim_time);
    select * into user_profile
    from public.profiles
    where id = current_user_id;
  end if;

  select coalesce(sum(d.amount_usd), 0)
  into confirmed_deposit_total
  from public.deposits d
  where d.user_id = current_user_id
    and d.status = 'confirmed';

  selected_multiplier := public.get_current_mining_multiplier(current_user_id);
  if selected_multiplier < 0.6 then
    return jsonb_build_object(
      'status', 'deposit_required',
      'total_deposit', confirmed_deposit_total,
      'available_balance', user_profile.available_balance,
      'total_mined_earnings', user_profile.total_mined_earnings,
      'mining_session_credited', user_profile.mining_session_credited,
      'mining_session_multiplier', user_profile.mining_session_multiplier,
      'last_mined_at', user_profile.last_mined_at,
      'next_claim_at', user_profile.last_mined_at + interval '24 hours',
      'remaining_seconds', 0
    );
  end if;

  update public.profiles
  set last_mined_at = claim_time,
      mining_session_credited = 0,
      mining_session_multiplier = selected_multiplier,
      updated_at = claim_time
  where id = current_user_id
  returning * into user_profile;

  return jsonb_build_object(
    'status', 'mining',
    'total_deposit', confirmed_deposit_total,
    'available_balance', user_profile.available_balance,
    'total_mined_earnings', user_profile.total_mined_earnings,
    'mining_session_credited', user_profile.mining_session_credited,
    'mining_session_multiplier', user_profile.mining_session_multiplier,
    'last_mined_at', user_profile.last_mined_at,
    'next_claim_at', claim_time + interval '24 hours',
    'remaining_seconds', 86400
  );
end;
$$;

revoke all on function public.get_current_mining_multiplier(uuid) from public, anon;
grant execute on function public.get_current_mining_multiplier(uuid) to authenticated;

notify pgrst, 'reload schema';

commit;
