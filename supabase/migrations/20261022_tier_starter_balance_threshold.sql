begin;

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
      when confirmed_deposit_total < 50 and user_profile.available_balance < 50 then 'deposit_required'
      else 'ready'
    end,
    'total_deposit', confirmed_deposit_total,
    'available_balance', user_profile.available_balance,
    'total_mined_earnings', user_profile.total_mined_earnings,
    'mining_session_credited', user_profile.mining_session_credited,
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

  select coalesce(sum(d.amount_usd), 0)
  into confirmed_deposit_total
  from public.deposits d
  where d.user_id = current_user_id
    and d.status = 'confirmed';

  if user_profile.last_mined_at is not null
    and user_profile.last_mined_at > claim_time - interval '24 hours' then
    perform public.settle_daily_mining_accrual(current_user_id, claim_time);
    select * into user_profile
    from public.profiles
    where id = current_user_id;
    next_mining_at := user_profile.last_mined_at + interval '24 hours';
    return jsonb_build_object(
      'status', 'mining',
      'total_deposit', confirmed_deposit_total,
      'available_balance', user_profile.available_balance,
      'total_mined_earnings', user_profile.total_mined_earnings,
      'mining_session_credited', user_profile.mining_session_credited,
      'last_mined_at', user_profile.last_mined_at,
      'next_claim_at', next_mining_at,
      'remaining_seconds', greatest(0, ceil(extract(epoch from (next_mining_at - claim_time)))::integer)
    );
  end if;

  if confirmed_deposit_total < 50 and user_profile.available_balance < 50 then
    return jsonb_build_object(
      'status', 'deposit_required',
      'total_deposit', confirmed_deposit_total,
      'available_balance', user_profile.available_balance,
      'total_mined_earnings', user_profile.total_mined_earnings,
      'mining_session_credited', user_profile.mining_session_credited,
      'last_mined_at', user_profile.last_mined_at,
      'next_claim_at', user_profile.last_mined_at + interval '24 hours',
      'remaining_seconds', 0
    );
  end if;

  if user_profile.last_mined_at is not null then
    perform public.settle_daily_mining_accrual(current_user_id, claim_time);
  end if;

  update public.profiles
  set last_mined_at = claim_time,
      mining_session_credited = 0,
      updated_at = claim_time
  where id = current_user_id
  returning * into user_profile;

  return jsonb_build_object(
    'status', 'mining',
    'total_deposit', confirmed_deposit_total,
    'available_balance', user_profile.available_balance,
    'total_mined_earnings', user_profile.total_mined_earnings,
    'mining_session_credited', user_profile.mining_session_credited,
    'last_mined_at', user_profile.last_mined_at,
    'next_claim_at', claim_time + interval '24 hours',
    'remaining_seconds', 86400
  );
end;
$$;

alter table public.profiles
  add column if not exists mining_session_multiplier numeric(10, 4) not null default 1;

alter table public.profiles
  drop constraint if exists profiles_mining_session_credited_check,
  add constraint profiles_mining_session_credited_check
    check (mining_session_credited >= 0 and mining_session_credited <= 2.5),
  drop constraint if exists profiles_mining_session_multiplier_check,
  add constraint profiles_mining_session_multiplier_check
    check (mining_session_multiplier >= 1 and mining_session_multiplier <= 2.5);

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
  direct_referral_count integer;
  qualifying_funds numeric(20, 6);
begin
  if current_user_id is null or current_user_id <> p_user_id then
    raise exception 'Authentication required';
  end if;

  select coalesce(sum(d.amount_usd), 0)
  into confirmed_deposits
  from public.deposits d
  where d.user_id = p_user_id and d.status = 'confirmed';

  select available_balance
  into current_balance
  from public.profiles
  where id = p_user_id;
  if not found then
    raise exception 'Profile does not exist';
  end if;

  select count(*)::integer
  into direct_referral_count
  from public.referrals
  where referrer_id = p_user_id and level = 1;

  qualifying_funds := greatest(confirmed_deposits, current_balance);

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

create or replace function public.settle_daily_mining_accrual(
  p_user_id uuid,
  p_settled_at timestamptz default clock_timestamp()
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  user_profile public.profiles%rowtype;
  accrued_total numeric(20, 6);
  accrual_delta numeric(20, 6);
  reward_transaction_id uuid;
begin
  if auth.uid() is null or (
    auth.uid() <> p_user_id
    and not exists (
      select 1 from public.profiles admin_profile
      where admin_profile.id = auth.uid() and admin_profile.role = 'admin'
    )
  ) then
    raise exception 'Authentication required';
  end if;

  select * into user_profile
  from public.profiles
  where id = p_user_id
  for update;
  if not found then
    raise exception 'Profile does not exist';
  end if;
  if user_profile.last_mined_at is null then
    return;
  end if;

  accrued_total := least(
    user_profile.mining_session_multiplier,
    floor(
      greatest(
        0::numeric,
        extract(epoch from (
          least(p_settled_at, user_profile.last_mined_at + interval '24 hours')
          - user_profile.last_mined_at
        ))
      ) / 86400 * user_profile.mining_session_multiplier * 1000000
    ) / 1000000
  );
  accrual_delta := greatest(0, accrued_total - user_profile.mining_session_credited);
  if accrual_delta <= 0 then
    return;
  end if;

  update public.profiles
  set available_balance = available_balance + accrual_delta,
      total_mined_earnings = total_mined_earnings + accrual_delta,
      mining_session_credited = accrued_total,
      updated_at = p_settled_at
  where id = p_user_id;

  select id into reward_transaction_id
  from public.transactions
  where user_id = p_user_id
    and type = 'mining_reward'
    and created_at >= user_profile.last_mined_at
  order by created_at desc
  limit 1
  for update;

  if reward_transaction_id is null then
    insert into public.transactions (user_id, type, amount)
    values (p_user_id, 'mining_reward', accrual_delta);
  else
    update public.transactions
    set amount = amount + accrual_delta
    where id = reward_transaction_id;
  end if;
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
  from public.profiles where id = current_user_id;
  if not found then
    raise exception 'Profile does not exist';
  end if;

  perform public.settle_daily_mining_accrual(current_user_id, status_checked_at);

  select * into user_profile
  from public.profiles where id = current_user_id;
  select coalesce(sum(d.amount_usd), 0)
  into confirmed_deposit_total
  from public.deposits d
  where d.user_id = current_user_id and d.status = 'confirmed';

  next_mining_at := user_profile.last_mined_at + interval '24 hours';

  return jsonb_build_object(
    'status', case
      when user_profile.last_mined_at is not null
        and user_profile.last_mined_at > status_checked_at - interval '24 hours' then 'mining'
      when confirmed_deposit_total < 50 and user_profile.available_balance < 50 then 'deposit_required'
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
    from public.profiles where id = current_user_id;
    select coalesce(sum(d.amount_usd), 0)
    into confirmed_deposit_total
    from public.deposits d
    where d.user_id = current_user_id and d.status = 'confirmed';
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
    from public.profiles where id = current_user_id;
  end if;

  select coalesce(sum(d.amount_usd), 0)
  into confirmed_deposit_total
  from public.deposits d
  where d.user_id = current_user_id and d.status = 'confirmed';

  if confirmed_deposit_total < 50 and user_profile.available_balance < 50 then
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

revoke all on function public.get_current_mining_multiplier(uuid) from public, anon;
grant execute on function public.get_current_mining_multiplier(uuid) to authenticated;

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

  select count(*)::integer
  into direct_referral_count
  from public.referrals r
  where r.referrer_id = current_user_id
    and r.level = 1;

  return jsonb_build_object(
    'total_deposited', confirmed_deposits,
    'available_balance', current_balance,
    'direct_referral_count', direct_referral_count
  );
end;
$$;

revoke all on function public.get_mining_tier_progress() from public, anon;
grant execute on function public.get_mining_tier_progress() to authenticated;

notify pgrst, 'reload schema';

commit;
