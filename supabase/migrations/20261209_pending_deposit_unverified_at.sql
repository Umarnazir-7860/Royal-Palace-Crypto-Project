begin;

alter table public.deposits
  alter column verified_at drop not null;

notify pgrst, 'reload schema';
commit;
