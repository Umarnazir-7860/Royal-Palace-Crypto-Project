begin;

alter table public.profiles
  add column if not exists role text not null default 'user';

alter table public.profiles
  drop constraint if exists profiles_role_check;

alter table public.profiles
  add constraint profiles_role_check check (role in ('user', 'admin'));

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

revoke all on function public.is_current_user_admin() from public, anon;
grant execute on function public.is_current_user_admin() to authenticated;

drop policy if exists "Admins can read all profiles" on public.profiles;
create policy "Admins can read all profiles"
on public.profiles for select to authenticated
using (public.is_current_user_admin());

drop policy if exists "Admins can read all deposits" on public.deposits;
create policy "Admins can read all deposits"
on public.deposits for select to authenticated
using (public.is_current_user_admin());

drop policy if exists "Admins can read all withdrawals" on public.withdrawals;
create policy "Admins can read all withdrawals"
on public.withdrawals for select to authenticated
using (public.is_current_user_admin());

drop policy if exists "Admins can read all referrals" on public.referrals;
create policy "Admins can read all referrals"
on public.referrals for select to authenticated
using (public.is_current_user_admin());

drop policy if exists "Admins can read all referral commissions" on public.referral_commissions;
create policy "Admins can read all referral commissions"
on public.referral_commissions for select to authenticated
using (public.is_current_user_admin());

drop policy if exists "Admins can read all transactions" on public.transactions;
create policy "Admins can read all transactions"
on public.transactions for select to authenticated
using (public.is_current_user_admin());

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

revoke all on function public.admin_review_withdrawal(uuid, text) from public, anon, authenticated;
grant execute on function public.admin_review_withdrawal(uuid, text) to authenticated;

commit;
