begin;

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

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
after insert on auth.users
for each row execute function public.create_profile_for_auth_user();

insert into public.profiles (id, email, referral_code)
select
  auth_user.id,
  auth_user.email,
  upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 10))
from auth.users auth_user
left join public.profiles existing_profile on existing_profile.id = auth_user.id
where existing_profile.id is null;

insert into public.referrals (user_id, referrer_id, level)
select referred_profile.id, referrer_profile.id, 1
from auth.users referred_user
join public.profiles referred_profile on referred_profile.id = referred_user.id
join public.profiles referrer_profile
  on referrer_profile.referral_code = upper(trim(referred_user.raw_user_meta_data ->> 'referral_code'))
where referred_user.raw_user_meta_data ->> 'referral_code' is not null
  and referred_profile.id <> referrer_profile.id
on conflict (user_id, level) do nothing;

commit;
