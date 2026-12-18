-- Pagos con Stripe: suscripciones mensuales que recargan créditos.
-- Solo el servidor (clave secreta) puede llamar a estas funciones; el webhook de
-- Stripe se verifica con su firma antes de llegar aquí.

-- Las cuentas nuevas empiezan en el plan gratuito (antes se llamaba "Basico",
-- igual que el plan de pago más barato).
alter table public.profiles alter column plan set default 'Gratis';
update public.profiles p set plan = 'Gratis'
where plan = 'Basico' and not is_creator
  and not exists (select 1 from public.credit_ledger l where l.user_id = p.id and l.reason = 'stripe_payment');

alter table public.profiles add column if not exists stripe_customer_id text;
alter table public.profiles add column if not exists plan_renews_at timestamptz;

create table if not exists public.billing_events (
  event_id text primary key,
  user_id uuid references public.profiles (id) on delete set null,
  kind text not null,
  plan text,
  credits integer,
  amount integer,
  created_at timestamptz not null default now()
);
alter table public.billing_events enable row level security;
revoke all on public.billing_events from anon, authenticated;

-- Un pago (primera cuota o renovación). Idempotente: Stripe puede repetir el aviso.
create or replace function public.server_apply_payment(
  p_user_id uuid,
  p_plan text,
  p_credits integer,
  p_event_id text,
  p_amount integer default null,
  p_customer text default null,
  p_period_end timestamptz default null
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_plan not in ('Basico', 'Pro', 'Ultra') or p_credits <= 0 or p_credits > 100000 then
    raise exception 'Pago no válido';
  end if;
  insert into public.billing_events (event_id, user_id, kind, plan, credits, amount)
  values (p_event_id, p_user_id, 'payment', p_plan, p_credits, p_amount)
  on conflict (event_id) do nothing;
  if not found then return false; end if;

  update public.profiles
  set plan = case when is_creator then plan else p_plan end,
      credits = credits + p_credits,
      stripe_customer_id = coalesce(p_customer, stripe_customer_id),
      plan_renews_at = coalesce(p_period_end, plan_renews_at),
      updated_at = now()
  where id = p_user_id;
  if not found then return false; end if;

  insert into public.credit_ledger (user_id, delta, reason, meta)
  values (p_user_id, p_credits, 'stripe_payment',
          jsonb_build_object('plan', p_plan, 'event', p_event_id, 'amount', p_amount));
  return true;
end;
$$;

create or replace function public.server_set_stripe_customer(p_user_id uuid, p_customer text)
returns void
language sql
security definer
set search_path = public
as $$
  update public.profiles set stripe_customer_id = p_customer, updated_at = now()
  where id = p_user_id and p_customer like 'cus\_%';
$$;

-- Suscripción cancelada y terminada: vuelve al plan gratuito (conserva los créditos que le queden).
create or replace function public.server_end_subscription(p_user_id uuid, p_event_id text)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.billing_events (event_id, user_id, kind)
  values (p_event_id, p_user_id, 'subscription_ended')
  on conflict (event_id) do nothing;
  if not found then return false; end if;
  update public.profiles
  set plan = case when is_creator then plan else 'Gratis' end, plan_renews_at = null, updated_at = now()
  where id = p_user_id;
  return true;
end;
$$;

revoke all on function public.server_apply_payment(uuid, text, integer, text, integer, text, timestamptz) from public, anon, authenticated;
revoke all on function public.server_set_stripe_customer(uuid, text) from public, anon, authenticated;
revoke all on function public.server_end_subscription(uuid, text) from public, anon, authenticated;
grant execute on function public.server_apply_payment(uuid, text, integer, text, integer, text, timestamptz) to service_role;
grant execute on function public.server_set_stripe_customer(uuid, text) to service_role;
grant execute on function public.server_end_subscription(uuid, text) to service_role;
