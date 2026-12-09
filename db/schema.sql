create extension if not exists pgcrypto;

create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  email text,
  role text not null default 'user' check (role in ('user', 'admin')),
  referral_code text not null unique,
  available_balance numeric(20, 6) not null default 0 check (available_balance >= 0),
  invested_balance numeric(20, 6) not null default 0 check (invested_balance >= 0),
  total_mined_earnings numeric(20, 6) not null default 0 check (total_mined_earnings >= 0),
  last_mined_at timestamptz,
  mining_session_credited numeric(20, 6) not null default 0
    check (mining_session_credited >= 0 and mining_session_credited <= 1),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.packages (
  id uuid primary key,
  code text not null unique,
  name text not null,
  amount_usd numeric(12, 6) not null unique check (amount_usd > 0),
  activation_reward_usd numeric(20, 6) not null default 0 check (activation_reward_usd >= 0),
  daily_yield_percent numeric(7, 4) not null default 1 check (daily_yield_percent >= 0),
  level_1_commission_percent numeric(7, 4) not null default 0 check (level_1_commission_percent >= 0),
  level_2_commission_percent numeric(7, 4) not null default 0 check (level_2_commission_percent >= 0),
  level_3_commission_percent numeric(7, 4) not null default 0 check (level_3_commission_percent >= 0),
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

create table public.user_packages (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  package_id uuid not null references public.packages (id),
  deposit_id uuid unique,
  balance_purchase_request_id uuid unique,
  invested_amount numeric(20, 6) not null check (invested_amount > 0),
  activation_reward_usd numeric(20, 6) not null default 0 check (activation_reward_usd >= 0),
  status text not null default 'active' check (status in ('active', 'completed', 'cancelled')),
  activated_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

create table public.deposits (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  package_id uuid not null references public.packages (id),
  chain text not null check (chain in ('TRON', 'BSC', 'BALANCE')),
  tx_hash text not null,
  from_address text,
  amount_usd numeric(20, 6) not null check (amount_usd > 0),
  status text not null default 'confirmed' check (status in ('pending', 'confirmed', 'rejected')),
  verified_at timestamptz default now(),
  created_at timestamptz not null default now(),
  unique (chain, tx_hash)
);

create table public.withdrawals (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  chain text not null check (chain in ('TRON', 'BSC')),
  payout_address text not null,
  amount_usd numeric(20, 6) not null check (amount_usd > 0),
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'paid')),
  tx_hash text,
  reviewed_at timestamptz,
  created_at timestamptz not null default now()
);

create table public.yield_records (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  user_package_id uuid not null references public.user_packages (id) on delete cascade,
  yield_date date not null,
  amount_usd numeric(20, 6) not null check (amount_usd >= 0),
  status text not null default 'pending' check (status in ('pending', 'credited', 'reversed')),
  created_at timestamptz not null default now(),
  unique (user_package_id, yield_date)
);

create table public.referrals (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  referrer_id uuid not null references public.profiles (id) on delete cascade,
  level smallint not null check (level between 1 and 3),
  created_at timestamptz not null default now(),
  unique (user_id, level),
  check (user_id <> referrer_id)
);

create table public.referral_commissions (
  id uuid primary key default gen_random_uuid(),
  deposit_id uuid not null references public.deposits (id) on delete cascade,
  referrer_id uuid not null references public.profiles (id) on delete cascade,
  investor_id uuid not null references public.profiles (id) on delete cascade,
  level smallint not null check (level between 1 and 3),
  amount_usd numeric(20, 6) not null check (amount_usd > 0),
  created_at timestamptz not null default now(),
  unique (deposit_id, referrer_id, level)
);

create table public.transactions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  type text not null,
  amount numeric(20, 6) not null check (amount > 0),
  created_at timestamptz not null default now()
);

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

create trigger grant_package_activation_reward
after insert on public.user_packages
for each row execute function public.grant_package_activation_reward();

create index referrals_referrer_level_idx on public.referrals (referrer_id, level);
create index user_packages_user_status_idx on public.user_packages (user_id, status);
create index deposits_user_created_idx on public.deposits (user_id, created_at desc);
create index withdrawals_user_created_idx on public.withdrawals (user_id, created_at desc);
create index yield_records_user_date_idx on public.yield_records (user_id, yield_date desc);
create index referral_commissions_referrer_created_idx on public.referral_commissions (referrer_id, created_at desc);
create index transactions_user_created_idx on public.transactions (user_id, created_at desc);

create or replace function public.create_profile_for_auth_user()
returns trigger
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  new_referral_code text := upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 10));
  direct_referrer uuid;
begin
  if new.raw_user_meta_data ->> 'referral_code' is not null then
    select id into direct_referrer
    from public.profiles
    where referral_code = upper(trim(new.raw_user_meta_data ->> 'referral_code'));
  end if;

  insert into public.profiles (id, email, referral_code)
  values (new.id, new.email, new_referral_code);

  if direct_referrer is not null then
    insert into public.referrals (user_id, referrer_id, level)
    values (new.id, direct_referrer, 1);

    insert into public.referrals (user_id, referrer_id, level)
    select new.id, r.referrer_id, r.level + 1
    from public.referrals r
    where r.user_id = direct_referrer and r.level < 3
    on conflict (user_id, level) do nothing;
  end if;
  return new;
end;
$$;

create trigger on_auth_user_created
after insert on auth.users
for each row execute procedure public.create_profile_for_auth_user();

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
set search_path = public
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
  direct_referrer uuid;
  referrer_bonus numeric(20, 6);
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

  insert into public.deposits (
    user_id, package_id, chain, tx_hash, amount_usd, status
  )
  values (
    current_user_id, selected_package.id, 'BALANCE',
    'balance:' || p_request_id::text, selected_package.amount_usd, 'confirmed'
  )
  returning id into new_deposit_id;

  insert into public.user_packages (
    user_id, package_id, deposit_id, invested_amount, balance_purchase_request_id
  )
  values (
    current_user_id, selected_package.id, new_deposit_id,
    selected_package.amount_usd, p_request_id
  );

  select referrer_id into direct_referrer
  from public.referrals
  where user_id = current_user_id and level = 1;

  referrer_bonus := case selected_package.amount_usd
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
      new_deposit_id, direct_referrer, current_user_id, 1, referrer_bonus
    )
    on conflict (deposit_id, referrer_id, level) do nothing;

    if found then
      update public.profiles
      set available_balance = available_balance + referrer_bonus,
          updated_at = now()
      where id = direct_referrer;
    end if;
  end if;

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

drop function if exists public.get_referral_unlock_status();
create or replace function public.get_referral_unlock_status()
returns table (
  active_direct_referrals integer,
  level_2_required integer,
  level_3_required integer,
  level_2_unlocked boolean,
  level_3_unlocked boolean
)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    raise exception 'Authentication required';
  end if;

  return query
  select
    counts.active_count,
    3,
    5,
    counts.active_count >= 3,
    counts.active_count >= 5
  from (
    select count(distinct direct.user_id)::integer as active_count
    from public.referrals direct
    where direct.referrer_id = auth.uid()
      and direct.level = 1
      and exists (
        select 1
        from public.user_packages up
        join public.deposits d on d.id = up.deposit_id
        where up.user_id = direct.user_id
          and up.status = 'active'
          and d.status = 'confirmed'
      )
  ) counts;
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

  accrued_total := least(
    1::numeric,
    floor(
      greatest(
        0::numeric,
        extract(epoch from (
          least(p_settled_at, user_profile.last_mined_at + interval '24 hours')
          - user_profile.last_mined_at
        ))
      ) / 86400 * 1000000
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

drop function if exists public.get_daily_mining_status();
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
  balance_funded_package_total numeric(20, 6);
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

  select coalesce(sum(up.invested_amount), 0)
  into balance_funded_package_total
  from public.user_packages up
  where up.user_id = current_user_id
    and up.deposit_id is null
    and up.status = 'active';

  next_mining_at := user_profile.last_mined_at + interval '24 hours';

  return jsonb_build_object(
    'status', case
      when user_profile.last_mined_at is not null
        and user_profile.last_mined_at > status_checked_at - interval '24 hours' then 'mining'
      when confirmed_deposit_total < 50
        and user_profile.available_balance + balance_funded_package_total < 50 then 'deposit_required'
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
      else greatest(0, ceil(extract(epoch from (next_mining_at - clock_timestamp())))::integer)
    end
  );
end;
$$;

drop function if exists public.claim_daily_mining_reward();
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
  balance_funded_package_total numeric(20, 6);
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

  select coalesce(sum(up.invested_amount), 0)
  into balance_funded_package_total
  from public.user_packages up
  where up.user_id = current_user_id
    and up.deposit_id is null
    and up.status = 'active';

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

  if confirmed_deposit_total < 50
    and user_profile.available_balance + balance_funded_package_total < 50 then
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

create or replace function public.admin_review_withdrawal(
  p_withdrawal_id uuid,
  p_decision text
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  withdrawal_row public.withdrawals%rowtype;
  admin_user_id uuid := auth.uid();
begin
  if admin_user_id is null or not exists (
    select 1 from public.profiles where id = admin_user_id and role = 'admin'
  ) then
    raise exception 'Admin access required';
  end if;
  if p_decision not in ('approved', 'rejected') then
    raise exception 'Invalid withdrawal decision';
  end if;

  select * into withdrawal_row
  from public.withdrawals
  where id = p_withdrawal_id
  for update;
  if not found then
    raise exception 'Withdrawal request not found';
  end if;
  if withdrawal_row.status <> 'pending' then
    raise exception 'Only pending withdrawals can be reviewed';
  end if;

  if p_decision = 'approved' then
    perform public.settle_daily_mining_accrual(withdrawal_row.user_id, clock_timestamp());

    update public.profiles
    set available_balance = available_balance - withdrawal_row.amount_usd,
        updated_at = now()
    where id = withdrawal_row.user_id
      and available_balance >= withdrawal_row.amount_usd;
    if not found then
      raise exception 'User has insufficient available balance';
    end if;

    insert into public.transactions (user_id, type, amount)
    values (withdrawal_row.user_id, 'withdrawal', withdrawal_row.amount_usd);
  end if;

  update public.withdrawals
  set status = p_decision,
      reviewed_at = now()
  where id = p_withdrawal_id;
end;
$$;

create or replace function public.is_current_user_admin()
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
  select exists (
    select 1
    from public.profiles
    where id = (select auth.uid())
      and role = 'admin'
  );
$$;

create or replace function public.admin_get_referral_details(
  p_offset integer default 0,
  p_limit integer default 1000
)
returns table (
  user_id uuid,
  referrer_id uuid,
  level smallint,
  user_email text,
  referrer_email text,
  user_created_at timestamptz,
  confirmed_deposit_total numeric
)
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
begin
  if auth.uid() is null or not exists (
    select 1
    from public.profiles admin_profile
    where admin_profile.id = auth.uid()
      and admin_profile.role = 'admin'
  ) then
    raise exception 'Admin access required';
  end if;

  if p_offset < 0 or p_limit < 1 or p_limit > 1000 then
    raise exception 'Invalid referral page';
  end if;

  return query
  select
    referral.user_id,
    referral.referrer_id,
    referral.level,
    referred_profile.email,
    referrer_profile.email,
    referred_profile.created_at,
    coalesce((
      select sum(deposit.amount_usd)
      from public.deposits deposit
      where deposit.user_id = referral.user_id
        and deposit.status = 'confirmed'
    ), 0)::numeric
  from public.referrals referral
  join public.profiles referred_profile on referred_profile.id = referral.user_id
  join public.profiles referrer_profile on referrer_profile.id = referral.referrer_id
  order by referral.referrer_id, referral.level, referral.user_id
  limit p_limit
  offset p_offset;
end;
$$;

create or replace function public.get_my_direct_referrals()
returns table (
  display_email text,
  joined_at timestamptz
)
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
begin
  if auth.uid() is null then
    raise exception 'Authentication required';
  end if;

  return query
  select
    case
      when position('@' in referred_profile.email) > 1 then
        left(split_part(referred_profile.email, '@', 1), 1)
        || '***@'
        || split_part(referred_profile.email, '@', 2)
      else 'Member'
    end,
    referred_profile.created_at
  from public.referrals referral
  join public.profiles referred_profile on referred_profile.id = referral.user_id
  where referral.referrer_id = auth.uid()
    and referral.level = 1
  order by referred_profile.created_at desc, referred_profile.id;
end;
$$;

revoke all on function public.process_verified_deposit(uuid, text, text, uuid, numeric, text) from public, anon, authenticated;
grant execute on function public.process_verified_deposit(uuid, text, text, uuid, numeric, text) to service_role;
revoke all on function public.get_my_direct_referrals() from public, anon;
grant execute on function public.get_my_direct_referrals() to authenticated;
revoke all on function public.get_referral_unlock_status() from public, anon;
grant execute on function public.get_referral_unlock_status() to authenticated;
revoke all on function public.get_daily_mining_status() from public, anon;
grant execute on function public.get_daily_mining_status() to authenticated;
revoke all on function public.claim_daily_mining_reward() from public, anon;
grant execute on function public.claim_daily_mining_reward() to authenticated;
revoke all on function public.settle_daily_mining_accrual(uuid, timestamptz) from public, anon, authenticated;
revoke all on function public.is_current_user_admin() from public, anon;
grant execute on function public.is_current_user_admin() to authenticated;
revoke all on function public.admin_get_referral_details(integer, integer) from public, anon;
grant execute on function public.admin_get_referral_details(integer, integer) to authenticated;
revoke all on function public.admin_review_withdrawal(uuid, text) from public, anon, authenticated;
grant execute on function public.admin_review_withdrawal(uuid, text) to authenticated;

alter table public.profiles enable row level security;
alter table public.packages enable row level security;
alter table public.user_packages enable row level security;
alter table public.deposits enable row level security;
alter table public.withdrawals enable row level security;
alter table public.yield_records enable row level security;
alter table public.referrals enable row level security;
alter table public.referral_commissions enable row level security;
alter table public.transactions enable row level security;

create policy "Profiles are readable by their owner"
on public.profiles for select to authenticated using (auth.uid() = id);
create policy "Admins can read all profiles"
on public.profiles for select to authenticated using (public.is_current_user_admin());
create policy "Users can view active packages"
on public.packages for select to authenticated using (is_active = true);
create policy "Users can view their package history"
on public.user_packages for select to authenticated using (auth.uid() = user_id);
create policy "Users can view their deposits"
on public.deposits for select to authenticated using (auth.uid() = user_id);
create policy "Admins can read all deposits"
on public.deposits for select to authenticated using (public.is_current_user_admin());
create policy "Users can view their withdrawals"
on public.withdrawals for select to authenticated using (auth.uid() = user_id);
create policy "Admins can read all withdrawals"
on public.withdrawals for select to authenticated using (public.is_current_user_admin());
create policy "Users can view their yield history"
on public.yield_records for select to authenticated using (auth.uid() = user_id);
create policy "Users can view their referral tree"
on public.referrals for select to authenticated using (auth.uid() = user_id or auth.uid() = referrer_id);
create policy "Admins can read all referrals"
on public.referrals for select to authenticated using (public.is_current_user_admin());
create policy "Users can view their referral commissions"
on public.referral_commissions for select to authenticated using (auth.uid() = referrer_id or auth.uid() = investor_id);
create policy "Admins can read all referral commissions"
on public.referral_commissions for select to authenticated using (public.is_current_user_admin());
create policy "Users can view their transactions"
on public.transactions for select to authenticated using (auth.uid() = user_id);
create policy "Admins can read all transactions"
on public.transactions for select to authenticated using (public.is_current_user_admin());

insert into public.packages (
  id, code, name, amount_usd, activation_reward_usd, daily_yield_percent,
  level_1_commission_percent, level_2_commission_percent, level_3_commission_percent
) values
  ('55555555-5555-4555-8555-555555555555', 'starter-50', 'Starter', 50, 0, 1, 0, 0, 0),
  ('11111111-1111-4111-8111-111111111111', 'starter-100', 'Starter', 100, 5, 1, 0, 0, 0),
  ('22222222-2222-4222-8222-222222222222', 'silver-200', 'Silver', 200, 5, 1, 0, 0, 0),
  ('33333333-3333-4333-8333-333333333333', 'gold-300', 'Gold', 300, 5, 1, 0, 0, 0),
  ('44444444-4444-4444-8444-444444444444', 'royal-500', 'Royal', 500, 5, 1, 0, 0, 0)
on conflict (id) do update set
  code = excluded.code,
  name = excluded.name,
  amount_usd = excluded.amount_usd,
  activation_reward_usd = excluded.activation_reward_usd,
  daily_yield_percent = excluded.daily_yield_percent,
  level_1_commission_percent = excluded.level_1_commission_percent,
  level_2_commission_percent = excluded.level_2_commission_percent,
  level_3_commission_percent = excluded.level_3_commission_percent;
@@
