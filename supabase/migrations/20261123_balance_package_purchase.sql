begin;

alter table public.user_packages
  alter column deposit_id drop not null,
  add column if not exists balance_purchase_request_id uuid;

create unique index if not exists user_packages_balance_purchase_request_idx
  on public.user_packages (user_id, balance_purchase_request_id)
  where balance_purchase_request_id is not null;

create or replace function public.purchase_package_with_balance(p_package_id uuid, p_request_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  current_user_id uuid := auth.uid();
  profile_row public.profiles%rowtype;
  selected_package public.packages%rowtype;
  existing_user_package public.user_packages%rowtype;
  selected_package_name text;
  balance_after numeric(20, 6);
begin
  if current_user_id is null then
    raise exception 'Authentication required';
  end if;
  if p_request_id is null then
    return jsonb_build_object('ok', false, 'code', 'INVALID_REQUEST');
  end if;

  select * into profile_row
  from public.profiles
  where id = current_user_id
  for update;
  if not found then
    raise exception 'Profile does not exist';
  end if;

  select * into existing_user_package
  from public.user_packages
  where user_id = current_user_id
    and balance_purchase_request_id = p_request_id;
  if found then
    if existing_user_package.package_id <> p_package_id then
      return jsonb_build_object('ok', false, 'code', 'IDEMPOTENCY_CONFLICT');
    end if;

    select p.name
    into selected_package_name
    from public.packages p
    where p.id = existing_user_package.package_id;

    return jsonb_build_object(
      'ok', true,
      'package_name', selected_package_name,
      'amount', existing_user_package.invested_amount,
      'balance_after', profile_row.available_balance
    );
  end if;

  select * into selected_package
  from public.packages
  where id = p_package_id
    and is_active = true
  for share;
  if not found then
    return jsonb_build_object('ok', false, 'code', 'PACKAGE_UNAVAILABLE');
  end if;

  if profile_row.available_balance < selected_package.amount_usd then
    return jsonb_build_object('ok', false, 'code', 'INSUFFICIENT_BALANCE');
  end if;

  update public.profiles
  set available_balance = available_balance - selected_package.amount_usd,
      invested_balance = invested_balance + selected_package.amount_usd,
      updated_at = now()
  where id = current_user_id
    and available_balance >= selected_package.amount_usd
  returning available_balance into balance_after;

  if not found then
    return jsonb_build_object('ok', false, 'code', 'INSUFFICIENT_BALANCE');
  end if;

  insert into public.user_packages (
    user_id, package_id, deposit_id, invested_amount, balance_purchase_request_id
  )
  values (
    current_user_id, selected_package.id, null, selected_package.amount_usd, p_request_id
  );

  return jsonb_build_object(
    'ok', true,
    'package_name', selected_package.name,
    'amount', selected_package.amount_usd,
    'balance_after', balance_after
  );
end;
$$;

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
  direct_referral_count integer;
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

  select count(*)::integer
  into direct_referral_count
  from public.referrals
  where referrer_id = p_user_id
    and level = 1;

  qualifying_funds := greatest(
    confirmed_deposits,
    current_balance + balance_funded_package_total
  );

  return case
    when qualifying_funds >= 1000 and direct_referral_count >= 20 then 2.5
    when qualifying_funds >= 500 and direct_referral_count >= 10 then 2.0
    when qualifying_funds >= 300 and direct_referral_count >= 5 then 1.5
    when qualifying_funds >= 100 and direct_referral_count >= 3 then 1.25
    when qualifying_funds >= 50 then 1.0
    else 0
  end;
end;
$$;

create or replace function public.get_mining_tier_progress()
returns jsonb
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
  direct_referral_count integer;
begin
  if current_user_id is null then
    raise exception 'Authentication required';
  end if;

  select coalesce(sum(d.amount_usd), 0)
  into confirmed_deposits
  from public.deposits d
  where d.user_id = current_user_id
    and d.status = 'confirmed';

  select p.available_balance
  into current_balance
  from public.profiles p
  where p.id = current_user_id;
  if not found then
    raise exception 'Profile does not exist';
  end if;

  select coalesce(sum(up.invested_amount), 0)
  into balance_funded_package_total
  from public.user_packages up
  where up.user_id = current_user_id
    and up.deposit_id is null
    and up.status = 'active';

  select count(*)::integer
  into direct_referral_count
  from public.referrals r
  where r.referrer_id = current_user_id
    and r.level = 1;

  return jsonb_build_object(
    'total_deposited', confirmed_deposits,
    'available_balance', current_balance,
    'balance_funded_package_total', balance_funded_package_total,
    'direct_referral_count', direct_referral_count
  );
end;
$$;

create or replace function public.get_daily_mining_status()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  current_user_id uuid := auth.uid();
  user_profile public.profiles%rowtype;
  confirmed_deposit_total numeric(20, 6);
  next_mining_at timestamptz;
  status_checked_at timestamptz := clock_timestamp();
begin
  if current_user_id is null then
    raise exception 'Authentication required';
  end if;

  select * into user_profile
  from public.profiles
  where id = current_user_id;
  if not found then
    raise exception 'Profile does not exist';
  end if;

  perform public.settle_daily_mining_accrual(current_user_id, status_checked_at);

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
    'status', case
      when user_profile.last_mined_at is not null
        and user_profile.last_mined_at > status_checked_at - interval '24 hours' then 'mining'
      when public.get_current_mining_multiplier(current_user_id) < 1 then 'deposit_required'
      else 'ready'
    end,
    'total_deposit', confirmed_deposit_total,
    'available_balance', user_profile.available_balance,
    'total_mined_earnings', user_profile.total_mined_earnings,
    'mining_session_credited', user_profile.mining_session_credited,
    'mining_session_multiplier', user_profile.mining_session_multiplier,
    'last_mined_at', user_profile.last_mined_at,
    'next_claim_at', next_mining_at,
    'remaining_seconds', case
      when next_mining_at is null then 0
      else greatest(0, ceil(extract(epoch from (next_mining_at - status_checked_at)))::integer)
    end
  );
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
  if selected_multiplier < 1 then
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
    left join public.deposits d
      on d.id = up.deposit_id
     and d.user_id = up.user_id
     and d.package_id = up.package_id
    where up.user_id = current_user_id
      and up.status = 'active'
      and (up.deposit_id is null or d.status = 'confirmed')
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

revoke all on function public.purchase_package_with_balance(uuid, uuid) from public, anon;
grant execute on function public.purchase_package_with_balance(uuid, uuid) to authenticated;
revoke all on function public.get_current_mining_multiplier(uuid) from public, anon;
grant execute on function public.get_current_mining_multiplier(uuid) to authenticated;
revoke all on function public.get_mining_tier_progress() from public, anon;
grant execute on function public.get_mining_tier_progress() to authenticated;
revoke all on function public.get_withdrawal_eligibility() from public, anon;
grant execute on function public.get_withdrawal_eligibility() to authenticated;

notify pgrst, 'reload schema';

commit;
