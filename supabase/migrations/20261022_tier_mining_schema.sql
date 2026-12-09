begin;

alter table public.profiles
  add column if not exists tier_level text not null default 'base',
  add column if not exists is_tier_unlocked boolean not null default false,
  add column if not exists total_deposited numeric(20, 6) not null default 0;

alter table public.profiles
  drop constraint if exists profiles_tier_level_check,
  drop constraint if exists profiles_total_deposited_check,
  add constraint profiles_tier_level_check check (tier_level in ('base', 'pro')),
  add constraint profiles_total_deposited_check check (total_deposited >= 0);

create table if not exists public.mining_tier_config (
  tier_level text primary key check (tier_level in ('base', 'pro')),
  deposit_threshold numeric(20, 6) not null check (deposit_threshold >= 0),
  mining_rate numeric(20, 8) not null check (mining_rate > 0),
  yield_multiplier numeric(10, 4) not null check (yield_multiplier > 0),
  updated_at timestamptz not null default now()
);

insert into public.mining_tier_config (tier_level, deposit_threshold, mining_rate, yield_multiplier)
values
  ('base', 0, 1, 1),
  ('pro', 200, 2, 2)
on conflict (tier_level) do nothing;

update public.profiles p
set total_deposited = totals.confirmed_total,
    tier_level = case when totals.confirmed_total >= pro.deposit_threshold then 'pro' else 'base' end,
    is_tier_unlocked = totals.confirmed_total >= pro.deposit_threshold,
    updated_at = now()
from (
  select user_id, coalesce(sum(amount_usd), 0) as confirmed_total
  from public.deposits
  where status = 'confirmed'
  group by user_id
) totals
cross join public.mining_tier_config pro
where p.id = totals.user_id
  and pro.tier_level = 'pro';

update public.profiles p
set tier_level = 'base',
    is_tier_unlocked = false
where not exists (
  select 1 from public.deposits d
  where d.user_id = p.id and d.status = 'confirmed'
);

alter table public.mining_tier_config enable row level security;
drop policy if exists "Authenticated users can view mining tier config" on public.mining_tier_config;
create policy "Authenticated users can view mining tier config"
on public.mining_tier_config for select to authenticated
using (true);

create table if not exists public.mining_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  status text not null default 'active' check (status in ('active', 'completed', 'cancelled')),
  mining_rate numeric(20, 8) not null check (mining_rate > 0),
  yield_multiplier numeric(10, 4) not null default 1 check (yield_multiplier > 0),
  is_active boolean not null default true,
  started_at timestamptz not null default now(),
  ends_at timestamptz not null,
  created_at timestamptz not null default now(),
  check (ends_at > started_at),
  check ((status = 'active') = is_active)
);

create index if not exists mining_sessions_user_started_idx
  on public.mining_sessions (user_id, started_at desc);
create index if not exists deposits_confirmed_user_idx
  on public.deposits (user_id)
  where status = 'confirmed';
create unique index if not exists mining_sessions_one_active_per_user_idx
  on public.mining_sessions (user_id)
  where is_active and status = 'active';

alter table public.mining_sessions enable row level security;
drop policy if exists "Users can view their mining sessions" on public.mining_sessions;
create policy "Users can view their mining sessions"
on public.mining_sessions for select to authenticated
using (auth.uid() = user_id);
drop policy if exists "Admins can read all mining sessions" on public.mining_sessions;
create policy "Admins can read all mining sessions"
on public.mining_sessions for select to authenticated
using (public.is_current_user_admin());

alter table public.withdrawals
  add column if not exists locked_until timestamptz,
  add column if not exists funds_reserved boolean not null default false;

update public.withdrawals
set locked_until = created_at + interval '48 hours'
where locked_until is null;

alter table public.withdrawals
  alter column locked_until set default (now() + interval '48 hours'),
  alter column locked_until set not null;

alter table public.withdrawals enable row level security;
drop policy if exists "Users can view their withdrawals" on public.withdrawals;
create policy "Users can view their withdrawals"
on public.withdrawals for select to authenticated
using (auth.uid() = user_id);
drop policy if exists "Admins can read all withdrawals" on public.withdrawals;
create policy "Admins can read all withdrawals"
on public.withdrawals for select to authenticated
using (public.is_current_user_admin());

create or replace function public.create_profile_for_auth_user()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, auth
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
  end if;
  return new;
end;
$$;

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

  if direct_referrer is not null then
    referrer_bonus := case selected_package.amount_usd
      when 100 then 5
      when 200 then 15
      when 300 then 20
      when 500 then 25
      else 0
    end;
    if referrer_bonus > 0 then
      insert into public.referral_commissions (deposit_id, referrer_id, investor_id, level, amount_usd)
      values (new_deposit_id, direct_referrer, p_user_id, 1, referrer_bonus);

      update public.profiles
      set available_balance = available_balance + referrer_bonus,
          updated_at = now()
      where id = direct_referrer;
    end if;
  end if;

  return new_deposit_id;
end;
$$;

create or replace function public.sync_profile_deposit_total()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  affected_user_id uuid;
  confirmed_total numeric(20, 6);
  pro_threshold numeric(20, 6);
begin
  affected_user_id := coalesce(new.user_id, old.user_id);

  select coalesce(sum(amount_usd), 0)
  into confirmed_total
  from public.deposits
  where user_id = affected_user_id and status = 'confirmed';

  select deposit_threshold into pro_threshold
  from public.mining_tier_config
  where tier_level = 'pro';

  update public.profiles
  set total_deposited = confirmed_total,
      tier_level = case when confirmed_total >= pro_threshold then 'pro' else 'base' end,
      is_tier_unlocked = confirmed_total >= pro_threshold,
      updated_at = now()
  where id = affected_user_id;

  if tg_op = 'UPDATE' and old.user_id is distinct from new.user_id then
    select coalesce(sum(amount_usd), 0)
    into confirmed_total
    from public.deposits
    where user_id = old.user_id and status = 'confirmed';

    update public.profiles
    set total_deposited = confirmed_total,
        tier_level = case when confirmed_total >= pro_threshold then 'pro' else 'base' end,
        is_tier_unlocked = confirmed_total >= pro_threshold,
        updated_at = now()
    where id = old.user_id;
  end if;

  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$$;

drop trigger if exists sync_profile_deposit_total on public.deposits;
create trigger sync_profile_deposit_total
after insert or update or delete
on public.deposits
for each row execute function public.sync_profile_deposit_total();

create or replace function public.check_and_unlock_tier(
  p_user_id uuid,
  p_threshold numeric default null
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  current_user_id uuid := auth.uid();
  confirmed_total numeric(20, 6);
  configured_threshold numeric(20, 6);
  effective_threshold numeric(20, 6);
  profile_row public.profiles%rowtype;
begin
  if current_user_id is null or (
    current_user_id <> p_user_id
    and not exists (
      select 1 from public.profiles
      where id = current_user_id and role = 'admin'
    )
  ) then
    raise exception 'Authentication required';
  end if;
  if p_threshold is not null and p_threshold <= 0 then
    raise exception 'Tier threshold must be greater than zero';
  end if;
  if p_threshold is not null and not exists (
    select 1 from public.profiles
    where id = current_user_id and role = 'admin'
  ) then
    raise exception 'Only an admin can override the tier threshold';
  end if;

  select * into profile_row
  from public.profiles
  where id = p_user_id
  for update;
  if not found then
    raise exception 'Profile does not exist';
  end if;

  select coalesce(sum(amount_usd), 0)
  into confirmed_total
  from public.deposits
  where user_id = p_user_id and status = 'confirmed';

  select deposit_threshold into configured_threshold
  from public.mining_tier_config
  where tier_level = 'pro';

  effective_threshold := coalesce(p_threshold, configured_threshold, 200);

  update public.profiles
  set total_deposited = confirmed_total,
      tier_level = case when confirmed_total >= effective_threshold then 'pro' else 'base' end,
      is_tier_unlocked = confirmed_total >= effective_threshold,
      updated_at = now()
  where id = p_user_id
  returning * into profile_row;

  return jsonb_build_object(
    'tier_level', profile_row.tier_level,
    'is_tier_unlocked', profile_row.is_tier_unlocked,
    'total_deposited', profile_row.total_deposited,
    'threshold', effective_threshold
  );
end;
$$;

create or replace function public.can_user_withdraw(p_user_id uuid)
returns boolean
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  current_user_id uuid := auth.uid();
begin
  if current_user_id is null or (
    current_user_id <> p_user_id
    and not exists (
      select 1 from public.profiles
      where id = current_user_id and role = 'admin'
    )
  ) then
    raise exception 'Authentication required';
  end if;

  return not exists (
    select 1
    from public.mining_sessions
    where user_id = p_user_id
      and is_active
      and status = 'active'
      and ends_at > clock_timestamp()
  ) and not exists (
    select 1
    from public.profiles
    where id = p_user_id
      and last_mined_at > clock_timestamp() - interval '24 hours'
  );
end;
$$;

create or replace function public.start_mining_session()
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  current_user_id uuid := auth.uid();
  profile_row public.profiles%rowtype;
  tier_row public.mining_tier_config%rowtype;
  session_row public.mining_sessions%rowtype;
  start_time timestamptz := clock_timestamp();
begin
  if current_user_id is null then
    raise exception 'Authentication required';
  end if;

  select * into profile_row
  from public.profiles
  where id = current_user_id
  for update;
  if not found then
    raise exception 'Profile does not exist';
  end if;

  perform public.check_and_unlock_tier(current_user_id);

  update public.mining_sessions
  set status = 'completed', is_active = false
  where user_id = current_user_id
    and status = 'active'
    and ends_at <= start_time;

  if exists (
    select 1 from public.mining_sessions
    where user_id = current_user_id and is_active and status = 'active'
  ) or exists (
    select 1 from public.profiles
    where id = current_user_id
      and last_mined_at > start_time - interval '24 hours'
  ) then
    return jsonb_build_object('ok', false, 'code', 'MINING_ALREADY_ACTIVE');
  end if;

  select * into profile_row from public.profiles where id = current_user_id;
  select * into tier_row
  from public.mining_tier_config
  where tier_level = profile_row.tier_level;
  if not found then
    raise exception 'Mining tier configuration is missing';
  end if;

  insert into public.mining_sessions (
    user_id, status, mining_rate, yield_multiplier, is_active, started_at, ends_at
  )
  values (
    current_user_id, 'active', tier_row.mining_rate, tier_row.yield_multiplier,
    true, start_time, start_time + interval '24 hours'
  )
  returning * into session_row;

  return jsonb_build_object(
    'ok', true,
    'session_id', session_row.id,
    'status', session_row.status,
    'tier_level', profile_row.tier_level,
    'mining_rate', session_row.mining_rate,
    'yield_multiplier', session_row.yield_multiplier,
    'started_at', session_row.started_at,
    'ends_at', session_row.ends_at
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
  tier_result jsonb;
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
    or p_amount_usd <= 0 then
    return jsonb_build_object('ok', false, 'code', 'INVALID_REQUEST');
  end if;
  if round(p_amount_usd, 6) <> p_amount_usd then
    return jsonb_build_object('ok', false, 'code', 'INVALID_REQUEST');
  end if;

  select * into profile_row
  from public.profiles
  where id = current_user_id
  for update;
  if not found then
    raise exception 'Profile does not exist';
  end if;

  tier_result := public.check_and_unlock_tier(current_user_id);
  if not (tier_result ->> 'is_tier_unlocked')::boolean then
    return jsonb_build_object('ok', false, 'code', 'PRO_TIER_REQUIRED');
  end if;
  if not public.can_user_withdraw(current_user_id) then
    return jsonb_build_object('ok', false, 'code', 'MINING_ACTIVE');
  end if;

  perform public.settle_daily_mining_accrual(current_user_id, clock_timestamp());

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
  if p_decision is null or p_decision not in ('approved', 'rejected') then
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
  if p_decision = 'approved' and withdrawal_row.locked_until > clock_timestamp() then
    raise exception 'Withdrawal is locked until %', withdrawal_row.locked_until;
  end if;

  if p_decision = 'rejected' and withdrawal_row.funds_reserved then
    update public.profiles
    set available_balance = available_balance + withdrawal_row.amount_usd,
        updated_at = now()
    where id = withdrawal_row.user_id;
  elsif p_decision = 'approved' and not withdrawal_row.funds_reserved then
    update public.profiles
    set available_balance = available_balance - withdrawal_row.amount_usd,
        updated_at = now()
    where id = withdrawal_row.user_id
      and available_balance >= withdrawal_row.amount_usd;
    if not found then
      raise exception 'User has insufficient available balance';
    end if;
  end if;

  if p_decision = 'approved' then
    insert into public.transactions (user_id, type, amount)
    values (withdrawal_row.user_id, 'withdrawal', withdrawal_row.amount_usd);
  end if;

  update public.withdrawals
  set status = p_decision,
      reviewed_at = now(),
      funds_reserved = false
  where id = p_withdrawal_id;
end;
$$;

revoke all on function public.check_and_unlock_tier(uuid, numeric) from public, anon;
revoke all on function public.can_user_withdraw(uuid) from public, anon;
revoke all on function public.start_mining_session() from public, anon;
revoke all on function public.request_withdrawal(text, text, numeric) from public, anon;
revoke all on function public.process_verified_deposit(uuid, text, text, uuid, numeric, text) from public, anon, authenticated;
revoke all on function public.admin_review_withdrawal(uuid, text) from public, anon, authenticated;

grant execute on function public.check_and_unlock_tier(uuid, numeric) to authenticated;
grant execute on function public.can_user_withdraw(uuid) to authenticated;
grant execute on function public.start_mining_session() to authenticated;
grant execute on function public.request_withdrawal(text, text, numeric) to authenticated;
grant execute on function public.process_verified_deposit(uuid, text, text, uuid, numeric, text) to service_role;
grant execute on function public.admin_review_withdrawal(uuid, text) to authenticated;
grant select on public.mining_tier_config, public.mining_sessions, public.withdrawals to authenticated;

notify pgrst, 'reload schema';

commit;
