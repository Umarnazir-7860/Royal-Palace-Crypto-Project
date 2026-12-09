begin;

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

revoke all on function public.get_my_direct_referrals() from public, anon;
grant execute on function public.get_my_direct_referrals() to authenticated;

commit;
