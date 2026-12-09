begin;

insert into public.packages (
  id,
  code,
  name,
  amount_usd,
  daily_yield_percent,
  level_1_commission_percent,
  level_2_commission_percent,
  level_3_commission_percent
)
values (
  '55555555-5555-4555-8555-555555555555',
  'starter-50',
  'Starter',
  50,
  -- Placeholder daily yield/mining rate; adjust when the rate is finalized.
  1,
  0,
  0,
  0
)
on conflict (id) do nothing;

commit;
