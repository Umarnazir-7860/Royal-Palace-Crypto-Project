begin;

alter table public.packages
  alter column level_1_commission_percent set default 0,
  alter column level_2_commission_percent set default 0,
  alter column level_3_commission_percent set default 0;

update public.packages
set
  level_1_commission_percent = 0,
  level_2_commission_percent = 0,
  level_3_commission_percent = 0;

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

revoke all on function public.process_verified_deposit(uuid, text, text, uuid, numeric, text) from public, anon, authenticated;
grant execute on function public.process_verified_deposit(uuid, text, text, uuid, numeric, text) to service_role;
revoke all on function public.get_referral_unlock_status() from public, anon;
grant execute on function public.get_referral_unlock_status() to authenticated;

commit;
