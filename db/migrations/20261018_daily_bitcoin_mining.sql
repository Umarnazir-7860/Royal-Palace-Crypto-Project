begin;

alter table public.profiles
  add column if not exists total_mined_earnings numeric(20, 6) not null default 0
    check (total_mined_earnings >= 0),
  add column if not exists last_mined_at timestamptz;

create table if not exists public.transactions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  type text not null,
  amount numeric(20, 6) not null check (amount > 0),
  created_at timestamptz not null default now()
);

create index if not exists transactions_user_created_idx
  on public.transactions (user_id, created_at desc);

alter table public.transactions enable row level security;
drop policy if exists "Users can view their transactions" on public.transactions;
create policy "Users can view their transactions"
on public.transactions for select to authenticated using (auth.uid() = user_id);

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
  next_mining_at timestamptz;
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

  select coalesce(sum(d.amount_usd), 0)
  into confirmed_deposit_total
  from public.deposits d
  where d.user_id = current_user_id and d.status = 'confirmed';

  next_mining_at := user_profile.last_mined_at + interval '24 hours';

  return jsonb_build_object(
    'status', case
      when confirmed_deposit_total < 100 and user_profile.available_balance < 100 then 'deposit_required'
      when user_profile.last_mined_at is not null and user_profile.last_mined_at > clock_timestamp() - interval '24 hours' then 'cooldown'
      else 'ready'
    end,
    'total_deposit', confirmed_deposit_total,
    'available_balance', user_profile.available_balance,
    'total_mined_earnings', user_profile.total_mined_earnings,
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
  where d.user_id = current_user_id and d.status = 'confirmed';

  if confirmed_deposit_total < 100 and user_profile.available_balance < 100 then
    return jsonb_build_object(
      'status', 'deposit_required',
      'total_deposit', confirmed_deposit_total,
      'available_balance', user_profile.available_balance,
      'total_mined_earnings', user_profile.total_mined_earnings,
      'last_mined_at', user_profile.last_mined_at,
      'next_claim_at', user_profile.last_mined_at + interval '24 hours',
      'remaining_seconds', 0
    );
  end if;

  next_mining_at := user_profile.last_mined_at + interval '24 hours';
  if user_profile.last_mined_at is not null and user_profile.last_mined_at > claim_time - interval '24 hours' then
    return jsonb_build_object(
      'status', 'cooldown',
      'total_deposit', confirmed_deposit_total,
      'available_balance', user_profile.available_balance,
      'total_mined_earnings', user_profile.total_mined_earnings,
      'last_mined_at', user_profile.last_mined_at,
      'next_claim_at', next_mining_at,
      'remaining_seconds', greatest(0, ceil(extract(epoch from (next_mining_at - claim_time)))::integer)
    );
  end if;

  update public.profiles
  set
    available_balance = available_balance + 1.00,
    total_mined_earnings = total_mined_earnings + 1.00,
    last_mined_at = claim_time,
    updated_at = claim_time
  where id = current_user_id
  returning * into user_profile;

  insert into public.transactions (user_id, type, amount)
  values (current_user_id, 'mining_reward', 1.00);

  next_mining_at := claim_time + interval '24 hours';
  return jsonb_build_object(
    'status', 'claimed',
    'total_deposit', confirmed_deposit_total,
    'available_balance', user_profile.available_balance,
    'total_mined_earnings', user_profile.total_mined_earnings,
    'last_mined_at', user_profile.last_mined_at,
    'next_claim_at', next_mining_at,
    'remaining_seconds', 86400
  );
end;
$$;

revoke all on function public.get_daily_mining_status() from public, anon;
grant execute on function public.get_daily_mining_status() to authenticated;
revoke all on function public.claim_daily_mining_reward() from public, anon;
grant execute on function public.claim_daily_mining_reward() to authenticated;

commit;
