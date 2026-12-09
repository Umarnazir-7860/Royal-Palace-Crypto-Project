begin;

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

  if not found or selected_deposit.status not in ('pending', 'pending_admin_approval') then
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

revoke all on function public.admin_review_deposit(uuid, text, numeric, text) from public, anon;
grant execute on function public.admin_review_deposit(uuid, text, numeric, text) to authenticated;

notify pgrst, 'reload schema';
commit;
