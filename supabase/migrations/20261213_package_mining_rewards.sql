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

  if not found or reward_amount <= 0 then
    return new;
  end if;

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

  return new;
end;
$$;

revoke all on function public.grant_package_activation_reward() from public, anon, authenticated;
drop trigger if exists grant_package_activation_reward on public.user_packages;
create trigger grant_package_activation_reward
after insert on public.user_packages
for each row execute function public.grant_package_activation_reward();

create or replace function public.grant_package_referral_rewards(p_deposit_id uuid)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  selected_deposit public.deposits%rowtype;
  selected_package public.packages%rowtype;
  direct_referrer uuid;
  direct_bonus numeric(20, 6);
begin
  select * into selected_deposit
  from public.deposits
  where id = p_deposit_id
    and status = 'confirmed';
  if not found then
    return;
  end if;

  select * into selected_package
  from public.packages
  where id = selected_deposit.package_id
    and is_active = true;
  if not found then
    return;
  end if;

  direct_bonus := case selected_package.amount_usd
    when 100 then 5
    when 200 then 15
    when 300 then 20
    when 500 then 25
    else 0
  end;

  select referrer_id into direct_referrer
  from public.referrals
  where user_id = selected_deposit.user_id
    and level = 1;

  if direct_referrer is not null and direct_bonus > 0 then
    insert into public.referral_commissions (
      deposit_id, referrer_id, investor_id, level, amount_usd
    )
    values (
      selected_deposit.id, direct_referrer, selected_deposit.user_id, 1, direct_bonus
    )
    on conflict (deposit_id, referrer_id, level) do nothing;

    if found then
      update public.profiles
      set available_balance = available_balance + direct_bonus,
          updated_at = now()
      where id = direct_referrer;
    end if;
  end if;

end;
$$;

revoke all on function public.grant_package_referral_rewards(uuid) from public, anon, authenticated;

create or replace function public.settle_confirmed_deposit(p_deposit_id uuid)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  selected_deposit public.deposits%rowtype;
  selected_package public.packages%rowtype;
begin
  select * into selected_deposit
  from public.deposits
  where id = p_deposit_id
  for update;

  if not found or selected_deposit.status <> 'confirmed' then
    raise exception 'Only confirmed deposits can be settled';
  end if;
  if exists (select 1 from public.user_packages where deposit_id = selected_deposit.id) then
    raise exception 'Deposit has already been settled';
  end if;

  select * into selected_package
  from public.packages
  where id = selected_deposit.package_id and is_active = true
  for share;

  if not found or selected_package.amount_usd <> selected_deposit.expected_amount then
    raise exception 'Package is unavailable or its amount does not match';
  end if;

  insert into public.user_packages (user_id, package_id, deposit_id, invested_amount)
  values (
    selected_deposit.user_id,
    selected_deposit.package_id,
    selected_deposit.id,
    selected_package.amount_usd
  );

  update public.profiles
  set invested_balance = invested_balance + selected_package.amount_usd,
      updated_at = now()
  where id = selected_deposit.user_id;
  if not found then
    raise exception 'Profile does not exist';
  end if;

  perform public.grant_package_referral_rewards(selected_deposit.id);
end;
$$;

revoke all on function public.settle_confirmed_deposit(uuid) from public, anon, authenticated;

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

  insert into public.deposits (
    user_id, package_id, chain, tx_hash, from_address, amount_usd, status
  )
  values (
    p_user_id, p_package_id, p_chain, lower(p_tx_hash),
    p_from_address, p_amount_usd, 'confirmed'
  )
  returning id into new_deposit_id;

  insert into public.user_packages (
    user_id, package_id, deposit_id, invested_amount
  )
  values (
    p_user_id, p_package_id, new_deposit_id, p_amount_usd
  );

  update public.profiles
  set invested_balance = invested_balance + p_amount_usd,
      updated_at = now()
  where id = p_user_id;

  perform public.grant_package_referral_rewards(new_deposit_id);
  return new_deposit_id;
end;
$$;

revoke all on function public.process_verified_deposit(uuid, text, text, uuid, numeric, text) from public, anon, authenticated;
grant execute on function public.process_verified_deposit(uuid, text, text, uuid, numeric, text) to service_role;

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
  new_deposit_id uuid;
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
    select p.name into selected_package_name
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

  insert into public.deposits (
    user_id, package_id, chain, tx_hash, amount_usd, status
  )
  values (
    current_user_id,
    selected_package.id,
    'BALANCE',
    'balance:' || p_request_id::text,
    selected_package.amount_usd,
    'confirmed'
  )
  returning id into new_deposit_id;

  insert into public.user_packages (
    user_id, package_id, deposit_id, invested_amount, balance_purchase_request_id
  )
  values (
    current_user_id,
    selected_package.id,
    new_deposit_id,
    selected_package.amount_usd,
    p_request_id
  );

  perform public.grant_package_referral_rewards(new_deposit_id);

  balance_after := (
    select available_balance
    from public.profiles
    where id = current_user_id
  );

  return jsonb_build_object(
    'ok', true,
    'package_name', selected_package.name,
    'amount', selected_package.amount_usd,
    'balance_after', balance_after
  );
end;
$$;

revoke all on function public.purchase_package_with_balance(uuid, uuid) from public, anon;
grant execute on function public.purchase_package_with_balance(uuid, uuid) to authenticated;

do $repair$
declare
  activated_package record;
  direct_referrer uuid;
  referrer_bonus numeric(20, 6);
begin
  for activated_package in
    select up.id,
           up.user_id,
           up.package_id,
           up.activation_reward_usd,
           p.activation_reward_usd as configured_reward,
           d.id as deposit_id,
           p.amount_usd
    from public.user_packages up
    join public.packages p on p.id = up.package_id
    join public.deposits d
      on d.id = up.deposit_id
     and d.user_id = up.user_id
     and d.status = 'confirmed'
    where up.status = 'active'
  loop
    if activated_package.activation_reward_usd = 0
      and activated_package.configured_reward > 0 then
      update public.user_packages
      set activation_reward_usd = activated_package.configured_reward
      where id = activated_package.id
        and activation_reward_usd = 0;

      if found then
        update public.profiles
        set available_balance = available_balance + activated_package.configured_reward,
            updated_at = now()
        where id = activated_package.user_id;

        insert into public.transactions (user_id, type, amount)
        values (activated_package.user_id, 'package_reward', activated_package.configured_reward);
      end if;
    end if;

    select referrer_id into direct_referrer
    from public.referrals
    where user_id = activated_package.user_id
      and level = 1;

    referrer_bonus := case activated_package.amount_usd
      when 100 then 5
      when 200 then 15
      when 300 then 20
      when 500 then 25
      else 0
    end;

    if direct_referrer is not null and referrer_bonus > 0 then
      insert into public.referral_commissions (
        deposit_id, referrer_id, investor_id, level, amount_usd
      )
      values (
        activated_package.deposit_id,
        direct_referrer,
        activated_package.user_id,
        1,
        referrer_bonus
      )
      on conflict (deposit_id, referrer_id, level) do nothing;

      if found then
        update public.profiles
        set available_balance = available_balance + referrer_bonus,
            updated_at = now()
        where id = direct_referrer;
      end if;
    end if;

  end loop;
end;
$repair$;

notify pgrst, 'reload schema';

commit;
