begin;

do $$
declare
  target_table text;
begin
  if not exists (
    select 1
    from pg_publication
    where pubname = 'supabase_realtime'
  ) then
    raise exception 'Supabase realtime publication does not exist.';
  end if;

  foreach target_table in array array[
    'profiles',
    'packages',
    'user_packages',
    'deposits',
    'withdrawals',
    'yield_records',
    'transactions',
    'referrals',
    'referral_commissions'
  ]
  loop
    if not exists (
      select 1
      from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = target_table
    ) then
      execute format('alter publication supabase_realtime add table public.%I', target_table);
    end if;
  end loop;
end;
$$;

commit;
