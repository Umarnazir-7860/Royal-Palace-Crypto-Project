begin;

alter table public.deposits
  add column if not exists tx_mode text,
  add column if not exists expected_amount numeric(20, 6),
  add column if not exists submitted_amount numeric(20, 6),
  add column if not exists verified_amount numeric(20, 6),
  add column if not exists receipt_path text,
  add column if not exists reviewed_by uuid references public.profiles (id),
  add column if not exists reviewed_at timestamptz,
  add column if not exists admin_note text;

alter table public.deposits
  alter column verified_at drop not null;

update public.deposits d
set tx_mode = case when d.chain = 'BALANCE' then 'balance' else 'onchain' end,
    expected_amount = coalesce(d.expected_amount, p.amount_usd),
    submitted_amount = coalesce(d.submitted_amount, d.amount_usd),
    verified_amount = coalesce(d.verified_amount, d.amount_usd)
from public.packages p
where p.id = d.package_id
  and (d.tx_mode is null or d.expected_amount is null or d.submitted_amount is null);

update public.deposits
set tx_mode = case when chain = 'BALANCE' then 'balance' else 'onchain' end
where tx_mode is null;

alter table public.deposits
  alter column tx_mode set default 'onchain',
  alter column tx_mode set not null,
  drop constraint if exists deposits_status_check,
  add constraint deposits_status_check
    check (status in ('pending', 'pending_admin_approval', 'confirmed', 'rejected')),
  drop constraint if exists deposits_tx_mode_check,
  add constraint deposits_tx_mode_check
    check (tx_mode in ('onchain', 'offchain', 'balance')),
  drop constraint if exists deposits_amount_fields_check,
  add constraint deposits_amount_fields_check
    check (
      (expected_amount is null or expected_amount > 0)
      and (submitted_amount is null or submitted_amount > 0)
      and (verified_amount is null or verified_amount > 0)
    ),
  drop constraint if exists deposits_offchain_review_fields_check,
  add constraint deposits_offchain_review_fields_check
    check (tx_mode <> 'offchain' or (expected_amount is not null and submitted_amount is not null));

create unique index if not exists deposits_onchain_tx_hash_ci_unique
  on public.deposits (chain, lower(tx_hash))
  where tx_mode = 'onchain' and chain <> 'BALANCE';

create or replace function public.set_deposit_tx_mode()
returns trigger
language plpgsql
set search_path = pg_catalog, public
as $$
begin
  if new.chain = 'BALANCE' then
    new.tx_mode := 'balance';
  elsif new.tx_mode = 'balance' then
    raise exception 'Balance transaction mode requires the BALANCE chain';
  end if;
  return new;
end;
$$;

drop trigger if exists set_deposit_tx_mode on public.deposits;
create trigger set_deposit_tx_mode
before insert or update of chain on public.deposits
for each row execute function public.set_deposit_tx_mode();

create or replace function public.settle_confirmed_deposit(p_deposit_id uuid)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  selected_deposit public.deposits%rowtype;
  selected_package public.packages%rowtype;
  direct_referrer uuid;
  referrer_bonus numeric(20, 6);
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

  select referrer_id into direct_referrer
  from public.referrals
  where user_id = selected_deposit.user_id and level = 1;

  referrer_bonus := case selected_package.amount_usd
    when 100 then 5
    when 200 then 15
    when 300 then 20
    when 500 then 25
    else 0
  end;

  if direct_referrer is not null and referrer_bonus > 0 then
    insert into public.referral_commissions (deposit_id, referrer_id, investor_id, level, amount_usd)
    values (selected_deposit.id, direct_referrer, selected_deposit.user_id, 1, referrer_bonus);

    update public.profiles
    set available_balance = available_balance + referrer_bonus,
        updated_at = now()
    where id = direct_referrer;
  end if;
end;
$$;

create or replace function public.process_verified_deposit(
  p_user_id uuid,
  p_tx_hash text,
  p_chain text,
  p_package_id uuid,
  p_amount_usd numeric,
  p_from_address text,
  p_verified_amount numeric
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
  if p_verified_amount is null or p_verified_amount < p_amount_usd then
    raise exception 'Verified amount is insufficient';
  end if;

  insert into public.deposits (
    user_id, package_id, chain, tx_hash, from_address, amount_usd, status,
    tx_mode, expected_amount, submitted_amount, verified_amount, verified_at
  )
  values (
    p_user_id, p_package_id, p_chain, lower(p_tx_hash), p_from_address, p_amount_usd, 'confirmed',
    'onchain', p_amount_usd, p_amount_usd, p_verified_amount, now()
  )
  returning id into new_deposit_id;

  perform public.settle_confirmed_deposit(new_deposit_id);
  return new_deposit_id;
end;
$$;

create or replace function public.admin_review_deposit(
  p_deposit_id uuid,
  p_decision text,
  p_verified_amount numeric,
  p_admin_note text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  current_user_id uuid := auth.uid();
  selected_deposit public.deposits%rowtype;
begin
  if current_user_id is null or not exists (
    select 1 from public.profiles where id = current_user_id and role = 'admin'
  ) then
    raise exception 'Admin access required';
  end if;
  if p_decision not in ('approved', 'rejected') then
    raise exception 'Invalid deposit decision';
  end if;
  if p_decision = 'approved' and (p_verified_amount is null or p_verified_amount <= 0) then
    raise exception 'Verified amount must be greater than zero';
  end if;
  if p_decision = 'rejected' and nullif(trim(p_admin_note), '') is null then
    raise exception 'A rejection reason is required';
  end if;
  if length(coalesce(p_admin_note, '')) > 1000 then
    raise exception 'Admin note is too long';
  end if;

  select * into selected_deposit
  from public.deposits
  where id = p_deposit_id
  for update;

  if not found or selected_deposit.tx_mode <> 'offchain'
    or selected_deposit.status <> 'pending_admin_approval' then
    raise exception 'Deposit is not awaiting admin review';
  end if;

  if p_decision = 'rejected' then
    update public.deposits
    set status = 'rejected',
        admin_note = trim(p_admin_note),
        reviewed_by = current_user_id,
        reviewed_at = now()
    where id = selected_deposit.id;
    return jsonb_build_object('status', 'rejected');
  end if;

  if p_verified_amount < selected_deposit.expected_amount then
    update public.deposits
    set status = 'pending',
        amount_usd = p_verified_amount,
        verified_amount = p_verified_amount,
        verified_at = now(),
        admin_note = nullif(trim(p_admin_note), ''),
        reviewed_by = current_user_id,
        reviewed_at = now()
    where id = selected_deposit.id;
    return jsonb_build_object('status', 'pending', 'underpayment', true);
  end if;

  update public.deposits
  set status = 'confirmed',
      amount_usd = selected_deposit.expected_amount,
      verified_amount = p_verified_amount,
      verified_at = now(),
      admin_note = nullif(trim(p_admin_note), ''),
      reviewed_by = current_user_id,
      reviewed_at = now()
  where id = selected_deposit.id;

  perform public.settle_confirmed_deposit(selected_deposit.id);
  return jsonb_build_object('status', 'confirmed');
end;
$$;

revoke all on function public.set_deposit_tx_mode() from public, anon, authenticated;
revoke all on function public.settle_confirmed_deposit(uuid) from public, anon, authenticated;
revoke all on function public.process_verified_deposit(uuid, text, text, uuid, numeric, text, numeric) from public, anon, authenticated;
grant execute on function public.process_verified_deposit(uuid, text, text, uuid, numeric, text, numeric) to service_role;
revoke all on function public.admin_review_deposit(uuid, text, numeric, text) from public, anon;
grant execute on function public.admin_review_deposit(uuid, text, numeric, text) to authenticated;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'deposit-receipts',
  'deposit-receipts',
  false,
  5242880,
  array['image/png', 'image/jpeg', 'image/webp']
)
on conflict (id) do update
set public = false,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

notify pgrst, 'reload schema';
commit;
