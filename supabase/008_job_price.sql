-- Trabajos caros (avatar que habla, doblaje): el servidor calcula el precio y solo
-- acepta el trabajo si se cobró al menos eso. Las cuentas creadoras no pagan.
create or replace function public.server_claim_job_min(p_user_id uuid, p_job_id uuid, p_min integer)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  creator boolean;
begin
  select coalesce(is_creator, false) into creator from public.profiles where id = p_user_id;
  update public.jobs
  set api_claimed_at = now(), status = 'processing', updated_at = now()
  where id = p_job_id
    and user_id = p_user_id
    and charged_at is not null
    and refunded_at is null
    and api_claimed_at is null
    and (coalesce(creator, false) or credits_charged >= greatest(p_min, 1));
  return found;
end;
$$;

revoke all on function public.server_claim_job_min(uuid, uuid, integer) from public, anon, authenticated;
grant execute on function public.server_claim_job_min(uuid, uuid, integer) to service_role;
