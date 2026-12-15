begin;

update public.packages
set activation_reward_usd = case amount_usd
  when 50 then 0
  when 100 then 1
  when 200 then 2
  when 300 then 3
  when 500 then 5
end
where amount_usd in (50, 100, 200, 300, 500);

alter table public.profiles
  drop constraint if exists profiles_mining_session_multiplier_check,
  add constraint profiles_mining_session_multiplier_check
      check (mining_session_multiplier >= 0.6 and mining_session_multiplier <= 5.0);

alter table public.profiles
  add column if not exists mining_session_rate_changed_at timestamptz,
  add column if not exists mining_session_rate_base_credited numeric(20, 6) not null default 0
    check (mining_session_rate_base_credited >= 0);

update public.profiles
set mining_session_rate_changed_at = last_mined_at
where last_mined_at is not null
  and mining_session_rate_changed_at is null;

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
  session_ends_at timestamptz;
  rate_segment_starts_at timestamptz;
  rate_segment_base numeric(20, 6);
  rate_segment_progress numeric;
begin
  if auth.uid() is null or (
    auth.uid() <> p_user_id
    and not exists (
      select 1
      from public.profiles admin_profile
      where admin_profile.id = auth.uid()
        and admin_profile.role = 'admin'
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

  session_ends_at := user_profile.last_mined_at + interval '24 hours';
  rate_segment_starts_at := coalesce(
    user_profile.mining_session_rate_changed_at,
    user_profile.last_mined_at
  );
  rate_segment_base := user_profile.mining_session_rate_base_credited;
  rate_segment_progress := case
    when rate_segment_starts_at >= session_ends_at then 1
    else least(
      1::numeric,
      greatest(
        0::numeric,
        extract(epoch from (
          least(p_settled_at, session_ends_at) - rate_segment_starts_at
        ))
      ) / extract(epoch from (session_ends_at - rate_segment_starts_at))
    )
  end;
  accrued_total := least(
    user_profile.mining_session_multiplier,
    floor(
      (
        rate_segment_base
        + greatest(
          0::numeric,
          user_profile.mining_session_multiplier - rate_segment_base
        ) * rate_segment_progress
      ) * 1000000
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
    when qualifying_funds >= 500 then 5.0
    when qualifying_funds >= 400 then 4.0
    when qualifying_funds >= 300 then 3.0
    when qualifying_funds >= 200 then 2.0
    when qualifying_funds >= 100 then 1.0
    when qualifying_funds >= 50 then 0.6
    else 0
  end;
end;
$$;

create or replace function public.sync_active_mining_session_multiplier(p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  user_profile public.profiles%rowtype;
  selected_multiplier numeric(10, 4);
  sync_time timestamptz := clock_timestamp();
  session_ends_at timestamptz;
  rate_segment_starts_at timestamptz;
  rate_segment_base numeric(20, 6);
  rate_segment_progress numeric;
  expected_accrual numeric(20, 6);
begin
  if auth.uid() is null or auth.uid() <> p_user_id then
    raise exception 'Authentication required';
  end if;

  select * into user_profile
  from public.profiles
  where id = p_user_id
  for update;
  if not found then
    raise exception 'Profile does not exist';
  end if;

  if user_profile.last_mined_at is null
    or user_profile.last_mined_at <= clock_timestamp() - interval '24 hours' then
    return;
  end if;

  selected_multiplier := public.get_current_mining_multiplier(p_user_id);
  session_ends_at := user_profile.last_mined_at + interval '24 hours';
  rate_segment_starts_at := coalesce(
    user_profile.mining_session_rate_changed_at,
    user_profile.last_mined_at
  );
  rate_segment_base := user_profile.mining_session_rate_base_credited;
  rate_segment_progress := case
    when rate_segment_starts_at >= session_ends_at then 1
    else least(
      1::numeric,
      greatest(
        0::numeric,
        extract(epoch from (least(sync_time, session_ends_at) - rate_segment_starts_at))
      ) / extract(epoch from (session_ends_at - rate_segment_starts_at))
    )
  end;
  expected_accrual := least(
    user_profile.mining_session_multiplier,
    floor(
      (
        rate_segment_base
        + greatest(
          0::numeric,
          user_profile.mining_session_multiplier - rate_segment_base
        ) * rate_segment_progress
      ) * 1000000
    ) / 1000000
  );

  if selected_multiplier >= 0.6
    and user_profile.mining_session_credited <= selected_multiplier
    and (
      selected_multiplier <> user_profile.mining_session_multiplier
      or user_profile.mining_session_credited > expected_accrual
    ) then
    update public.profiles
    set mining_session_multiplier = selected_multiplier,
        mining_session_rate_changed_at = sync_time,
        mining_session_rate_base_credited = user_profile.mining_session_credited,
        updated_at = sync_time
    where id = p_user_id;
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
  from public.profiles
  where id = current_user_id;
  if not found then
    raise exception 'Profile does not exist';
  end if;

  perform public.settle_daily_mining_accrual(current_user_id, status_checked_at);
  perform public.sync_active_mining_session_multiplier(current_user_id);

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
      when public.get_current_mining_multiplier(current_user_id) < 0.6 then 'deposit_required'
      else 'ready'
    end,
    'total_deposit', confirmed_deposit_total,
    'available_balance', user_profile.available_balance,
    'total_mined_earnings', user_profile.total_mined_earnings,
    'mining_session_credited', user_profile.mining_session_credited,
    'mining_session_multiplier', user_profile.mining_session_multiplier,
    'mining_session_rate_changed_at', user_profile.mining_session_rate_changed_at,
    'mining_session_rate_base_credited', user_profile.mining_session_rate_base_credited,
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
    perform public.sync_active_mining_session_multiplier(current_user_id);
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
      'mining_session_rate_changed_at', user_profile.mining_session_rate_changed_at,
      'mining_session_rate_base_credited', user_profile.mining_session_rate_base_credited,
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
      'mining_session_rate_changed_at', user_profile.mining_session_rate_changed_at,
      'mining_session_rate_base_credited', user_profile.mining_session_rate_base_credited,
      'last_mined_at', user_profile.last_mined_at,
      'next_claim_at', user_profile.last_mined_at + interval '24 hours',
      'remaining_seconds', 0
    );
  end if;

  update public.profiles
  set last_mined_at = claim_time,
      mining_session_credited = 0,
      mining_session_multiplier = selected_multiplier,
      mining_session_rate_changed_at = claim_time,
      mining_session_rate_base_credited = 0,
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
    'mining_session_rate_changed_at', user_profile.mining_session_rate_changed_at,
    'mining_session_rate_base_credited', user_profile.mining_session_rate_base_credited,
    'last_mined_at', user_profile.last_mined_at,
    'next_claim_at', claim_time + interval '24 hours',
    'remaining_seconds', 86400
  );
end;
$$;

revoke all on function public.settle_daily_mining_accrual(uuid, timestamptz) from public, anon, authenticated;
revoke all on function public.sync_active_mining_session_multiplier(uuid) from public, anon, authenticated;
revoke all on function public.get_daily_mining_status() from public, anon;
grant execute on function public.get_daily_mining_status() to authenticated;
revoke all on function public.claim_daily_mining_reward() from public, anon;
grant execute on function public.claim_daily_mining_reward() to authenticated;
revoke all on function public.get_current_mining_multiplier(uuid) from public, anon;
grant execute on function public.get_current_mining_multiplier(uuid) to authenticated;

notify pgrst, 'reload schema';

commit;
