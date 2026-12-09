begin;

do $$
begin
  if not exists (
    select 1
    from information_schema.columns
    where table_schema = 'public'
      and table_name = 'profiles'
      and column_name = 'mining_session_credited'
  ) then
    alter table public.profiles
      add column mining_session_credited numeric(20, 6) not null default 0
        check (mining_session_credited >= 0 and mining_session_credited <= 1);

    update public.profiles
    set mining_session_credited = 1
    where last_mined_at is not null;
  end if;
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
      when confirmed_deposit_total < 100 and user_profile.available_balance < 100 then 'deposit_required'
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

  if confirmed_deposit_total < 100 and user_profile.available_balance < 100 then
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

revoke all on function public.settle_daily_mining_accrual(uuid, timestamptz) from public, anon, authenticated;
revoke all on function public.get_daily_mining_status() from public, anon;
grant execute on function public.get_daily_mining_status() to authenticated;
revoke all on function public.claim_daily_mining_reward() from public, anon;
grant execute on function public.claim_daily_mining_reward() to authenticated;
revoke all on function public.admin_review_withdrawal(uuid, text) from public, anon, authenticated;
grant execute on function public.admin_review_withdrawal(uuid, text) to authenticated;

notify pgrst, 'reload schema';

commit;
