begin;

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

revoke all on function public.admin_get_referral_details(integer, integer) from public, anon;
grant execute on function public.admin_get_referral_details(integer, integer) to authenticated;

commit;
