begin;

alter table public.deposits
  drop constraint if exists deposits_chain_check,
  add constraint deposits_chain_check
  check (chain in ('TRON', 'BSC', 'BALANCE'));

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

  select referrer_id into direct_referrer
  from public.referrals
  where user_id = current_user_id
    and level = 1;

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

  balance_after := (select available_balance
                    from public.profiles
                    where id = current_user_id);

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
  purchase record;
  repair_deposit_id uuid;
  activation_reward numeric(20, 6);
  repair_referrer uuid;
  repair_bonus numeric(20, 6);
begin
  for purchase in
    select up.id as user_package_id,
           up.user_id,
           up.package_id,
           up.balance_purchase_request_id,
           up.invested_amount,
           up.activation_reward_usd,
           p.activation_reward_usd as configured_activation_reward
    from public.user_packages up
    join public.packages p on p.id = up.package_id
    where up.balance_purchase_request_id is not null
      and up.deposit_id is null
  loop
    insert into public.deposits (
      user_id, package_id, chain, tx_hash, amount_usd, status
    )
    values (
      purchase.user_id,
      purchase.package_id,
      'BALANCE',
      'balance:' || purchase.balance_purchase_request_id::text,
      purchase.invested_amount,
      'confirmed'
    )
    on conflict (chain, tx_hash) do nothing
    returning id into repair_deposit_id;

    if repair_deposit_id is null then
      select id into repair_deposit_id
      from public.deposits
      where chain = 'BALANCE'
        and tx_hash = 'balance:' || purchase.balance_purchase_request_id::text;
    end if;

    update public.user_packages
    set deposit_id = repair_deposit_id
    where id = purchase.user_package_id
      and deposit_id is null;

    activation_reward := purchase.configured_activation_reward;
    if activation_reward > 0 and purchase.activation_reward_usd = 0 then
      update public.user_packages
      set activation_reward_usd = activation_reward
      where id = purchase.user_package_id
        and activation_reward_usd = 0;

      if found then
        update public.profiles
        set available_balance = available_balance + activation_reward,
            updated_at = now()
        where id = purchase.user_id;

        insert into public.transactions (user_id, type, amount)
        values (purchase.user_id, 'package_reward', activation_reward);
      end if;
    end if;

    select referrer_id into repair_referrer
    from public.referrals
    where user_id = purchase.user_id
      and level = 1;

    repair_bonus := case purchase.invested_amount
      when 100 then 5
      when 200 then 15
      when 300 then 20
      when 500 then 25
      else 0
    end;

    if repair_referrer is not null and repair_bonus > 0 then
      insert into public.referral_commissions (
        deposit_id, referrer_id, investor_id, level, amount_usd
      )
      values (
        repair_deposit_id, repair_referrer, purchase.user_id, 1, repair_bonus
      )
      on conflict (deposit_id, referrer_id, level) do nothing;

      if found then
        update public.profiles
        set available_balance = available_balance + repair_bonus,
            updated_at = now()
        where id = repair_referrer;
      end if;
    end if;
  end loop;
end;
$repair$;

commit;
