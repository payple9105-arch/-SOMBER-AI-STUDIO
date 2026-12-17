-- SOMBER AI STUDIO — Comunidad (plantillas, bocetos), recompensas y retos semanales.
-- Ejecutar después de 001 y 003. Se puede ejecutar varias veces.
-- Los créditos solo se conceden con funciones security definer: cada premio queda
-- registrado en reward_claims con (usuario, premio, periodo) único → no se repite.

-- ── Premios: registro y concesión ───────────────────────────────────────
create table if not exists public.reward_claims (
  id bigserial primary key,
  user_id uuid not null references public.profiles (id) on delete cascade,
  reward text not null check (char_length(reward) <= 40),
  period text not null check (char_length(period) <= 80),
  amount integer not null check (amount between 0 and 100),
  created_at timestamptz not null default now(),
  unique (user_id, reward, period)
);
create index if not exists reward_claims_user_idx on public.reward_claims (user_id, created_at desc);

-- Concede un premio una sola vez por periodo. Devuelve true si se concedió.
create or replace function public._grant_reward(p_user uuid, p_reward text, p_period text, p_amount integer)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.reward_claims (user_id, reward, period, amount)
  values (p_user, p_reward, p_period, p_amount)
  on conflict (user_id, reward, period) do nothing;
  if not found then return false; end if;
  update public.profiles set credits = credits + p_amount, updated_at = now() where id = p_user;
  insert into public.credit_ledger (user_id, delta, reason, meta)
  values (p_user, p_amount, 'reward_' || p_reward, jsonb_build_object('period', p_period));
  return true;
end;
$$;

-- ── Plantillas de la comunidad ──────────────────────────────────────────
create table if not exists public.templates (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  author_name text not null default '',
  title text not null check (char_length(title) between 3 and 80),
  description text not null default '' check (char_length(description) <= 500),
  kind text not null check (kind in ('image', 'video', 'anime', 'sketch')),
  prompt text not null check (char_length(prompt) between 3 and 2000),
  style text check (style is null or char_length(style) <= 60),
  aspect text not null default '1:1' check (aspect in ('1:1', '9:16', '16:9')),
  preview_url text not null check (char_length(preview_url) <= 1000 and preview_url like 'https://%'),
  reference_url text check (reference_url is null or (char_length(reference_url) <= 1000 and reference_url like 'https://%')),
  tags text[] not null default '{}' check (cardinality(tags) <= 5),
  status text not null default 'published' check (status in ('published', 'hidden')),
  uses_count integer not null default 0,
  likes_count integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists templates_popular_idx on public.templates (status, uses_count desc, created_at desc);
create index if not exists templates_user_idx on public.templates (user_id);

-- El nombre del autor sale de su perfil (nadie puede ver perfiles ajenos).
create or replace function public._template_author()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  select coalesce(nullif(display_name, ''), split_part(coalesce(email, 'user'), '@', 1))
    into new.author_name from public.profiles where id = new.user_id;
  new.author_name := left(coalesce(new.author_name, ''), 40);
  return new;
end;
$$;
drop trigger if exists templates_author on public.templates;
create trigger templates_author before insert on public.templates
  for each row execute function public._template_author();

create table if not exists public.template_likes (
  template_id uuid not null references public.templates (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (template_id, user_id)
);

create table if not exists public.template_uses (
  template_id uuid not null references public.templates (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (template_id, user_id)
);

-- Me gusta / quitar me gusta. Devuelve el total.
create or replace function public.toggle_template_like(p_template uuid)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  n integer;
begin
  if uid is null then raise exception 'No autenticado'; end if;
  if not exists (select 1 from public.templates where id = p_template and status = 'published') then
    raise exception 'Plantilla no encontrada';
  end if;
  delete from public.template_likes where template_id = p_template and user_id = uid;
  if not found then
    insert into public.template_likes (template_id, user_id) values (p_template, uid);
  end if;
  select count(*) into n from public.template_likes where template_id = p_template;
  update public.templates set likes_count = n where id = p_template;
  return n;
end;
$$;

-- Registrar el uso de una plantilla. El autor gana créditos cuando la usan
-- 10, 50 y 100 personas distintas (sin contar al propio autor).
create or replace function public.use_template(p_template uuid)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  tpl public.templates;
  n integer;
begin
  if uid is null then raise exception 'No autenticado'; end if;
  select * into tpl from public.templates where id = p_template and status = 'published';
  if not found then raise exception 'Plantilla no encontrada'; end if;
  if tpl.user_id <> uid then
    insert into public.template_uses (template_id, user_id) values (p_template, uid) on conflict do nothing;
  end if;
  select count(*) into n from public.template_uses where template_id = p_template;
  update public.templates set uses_count = n where id = p_template;
  if n >= 10 then perform public._grant_reward(tpl.user_id, 'template_uses', p_template::text || ':10', 5); end if;
  if n >= 50 then perform public._grant_reward(tpl.user_id, 'template_uses', p_template::text || ':50', 10); end if;
  if n >= 100 then perform public._grant_reward(tpl.user_id, 'template_uses', p_template::text || ':100', 20); end if;
  return n;
end;
$$;

-- ── Misiones con premio ─────────────────────────────────────────────────
-- Generaciones reales = trabajos cobrados y reclamados por la API (no se pueden falsificar).
create or replace function public._real_jobs(p_user uuid, p_since timestamptz)
returns integer
language sql
stable
security definer
set search_path = public
as $$
  select count(*)::int from public.jobs
  where user_id = p_user and charged_at is not null and api_claimed_at is not null
    and refunded_at is null and created_at >= p_since;
$$;

-- Estado de las misiones del usuario (para pintar la pantalla de actividades).
create or replace function public.my_rewards()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  week_start timestamptz := date_trunc('week', now());
  week_key text := to_char(now(), 'IYYY-"W"IW');
begin
  if uid is null then raise exception 'No autenticado'; end if;
  return jsonb_build_object(
    'daily_claimed', exists (select 1 from public.reward_claims where user_id = uid and reward = 'daily' and period = to_char(now(), 'YYYY-MM-DD')),
    'streak', (select count(*) from public.reward_claims where user_id = uid and reward = 'daily' and created_at >= now() - interval '7 days'),
    'first_creation_claimed', exists (select 1 from public.reward_claims where user_id = uid and reward = 'first_creation'),
    'real_jobs_total', public._real_jobs(uid, '-infinity'),
    'weekly_claimed', exists (select 1 from public.reward_claims where user_id = uid and reward = 'weekly_creator' and period = week_key),
    'real_jobs_week', public._real_jobs(uid, week_start),
    'first_template_claimed', exists (select 1 from public.reward_claims where user_id = uid and reward = 'first_template'),
    'templates_published', (select count(*) from public.templates where user_id = uid and status = 'published'),
    'earned_total', coalesce((select sum(amount) from public.reward_claims where user_id = uid), 0)
  );
end;
$$;

-- Reclamar una misión. Devuelve el perfil actualizado o lanza un error si no toca.
create or replace function public.claim_reward(p_reward text)
returns public.profiles
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  ok boolean;
  prof public.profiles;
begin
  if uid is null then raise exception 'No autenticado'; end if;
  if p_reward = 'daily' then
    ok := public._grant_reward(uid, 'daily', to_char(now(), 'YYYY-MM-DD'), 1);
  elsif p_reward = 'first_creation' then
    if public._real_jobs(uid, '-infinity') < 1 then raise exception 'Mision no completada'; end if;
    ok := public._grant_reward(uid, 'first_creation', 'once', 3);
  elsif p_reward = 'weekly_creator' then
    if public._real_jobs(uid, date_trunc('week', now())) < 5 then raise exception 'Mision no completada'; end if;
    ok := public._grant_reward(uid, 'weekly_creator', to_char(now(), 'IYYY-"W"IW'), 3);
  elsif p_reward = 'first_template' then
    if not exists (select 1 from public.templates where user_id = uid and status = 'published') then
      raise exception 'Mision no completada';
    end if;
    ok := public._grant_reward(uid, 'first_template', 'once', 2);
  else
    raise exception 'Premio desconocido';
  end if;
  if not ok then raise exception 'Ya reclamado'; end if;
  select * into prof from public.profiles where id = uid;
  return prof;
end;
$$;

-- ── Retos semanales ─────────────────────────────────────────────────────
create table if not exists public.challenges (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(title) between 3 and 80),
  theme text not null check (char_length(theme) <= 500),
  starts_at timestamptz not null default now(),
  ends_at timestamptz not null,
  prizes integer[] not null default '{10,5,3}',
  resolved boolean not null default false,
  created_at timestamptz not null default now(),
  check (ends_at > starts_at)
);

create table if not exists public.challenge_entries (
  id uuid primary key default gen_random_uuid(),
  challenge_id uuid not null references public.challenges (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  author_name text not null default '',
  media_url text not null check (char_length(media_url) <= 1000 and media_url like 'https://%'),
  caption text not null default '' check (char_length(caption) <= 200),
  votes_count integer not null default 0,
  created_at timestamptz not null default now(),
  unique (challenge_id, user_id)
);

create table if not exists public.challenge_votes (
  entry_id uuid not null references public.challenge_entries (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  primary key (entry_id, user_id)
);

-- Participar en el reto activo (una entrada por persona; +1 crédito la primera vez).
create or replace function public.submit_challenge_entry(p_challenge uuid, p_media text, p_caption text)
returns public.challenge_entries
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  ch public.challenges;
  row public.challenge_entries;
  who text;
begin
  if uid is null then raise exception 'No autenticado'; end if;
  select * into ch from public.challenges where id = p_challenge;
  if not found or now() < ch.starts_at or now() >= ch.ends_at or ch.resolved then
    raise exception 'El reto no está abierto';
  end if;
  if p_media is null or p_media not like 'https://%' or char_length(p_media) > 1000 then
    raise exception 'Imagen no válida';
  end if;
  select left(coalesce(nullif(display_name, ''), split_part(coalesce(email, 'user'), '@', 1)), 40)
    into who from public.profiles where id = uid;
  insert into public.challenge_entries (challenge_id, user_id, author_name, media_url, caption)
  values (p_challenge, uid, coalesce(who, ''), p_media, left(coalesce(p_caption, ''), 200))
  on conflict (challenge_id, user_id) do update
    set media_url = excluded.media_url, caption = excluded.caption
  returning * into row;
  perform public._grant_reward(uid, 'challenge_entry', p_challenge::text, 1);
  return row;
end;
$$;

-- Votar / quitar voto (no a uno mismo, solo mientras el reto está abierto).
create or replace function public.toggle_challenge_vote(p_entry uuid)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  e public.challenge_entries;
  ch public.challenges;
  n integer;
begin
  if uid is null then raise exception 'No autenticado'; end if;
  select * into e from public.challenge_entries where id = p_entry;
  if not found then raise exception 'Entrada no encontrada'; end if;
  if e.user_id = uid then raise exception 'No puedes votarte a ti mismo'; end if;
  select * into ch from public.challenges where id = e.challenge_id;
  if now() >= ch.ends_at or ch.resolved then raise exception 'El reto no está abierto'; end if;
  delete from public.challenge_votes where entry_id = p_entry and user_id = uid;
  if not found then
    insert into public.challenge_votes (entry_id, user_id) values (p_entry, uid);
  end if;
  select count(*) into n from public.challenge_votes where entry_id = p_entry;
  update public.challenge_entries set votes_count = n where id = p_entry;
  return n;
end;
$$;

-- Solo la cuenta creadora: crear un reto.
create or replace function public.create_challenge(p_title text, p_theme text, p_days integer)
returns public.challenges
language plpgsql
security definer
set search_path = public
as $$
declare
  row public.challenges;
begin
  if not exists (select 1 from public.profiles where id = auth.uid() and is_creator) then
    raise exception 'Solo la cuenta creadora';
  end if;
  insert into public.challenges (title, theme, ends_at)
  values (p_title, p_theme, now() + make_interval(days => greatest(1, least(coalesce(p_days, 7), 30))))
  returning * into row;
  return row;
end;
$$;

-- Solo la cuenta creadora: cerrar el reto y premiar a los 3 más votados.
create or replace function public.resolve_challenge(p_challenge uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  ch public.challenges;
  e record;
  i integer := 0;
  winners jsonb := '[]'::jsonb;
begin
  if not exists (select 1 from public.profiles where id = auth.uid() and is_creator) then
    raise exception 'Solo la cuenta creadora';
  end if;
  select * into ch from public.challenges where id = p_challenge for update;
  if not found then raise exception 'Reto no encontrado'; end if;
  if ch.resolved then raise exception 'Ya resuelto'; end if;
  for e in
    select * from public.challenge_entries where challenge_id = p_challenge and votes_count > 0
    order by votes_count desc, created_at asc limit cardinality(ch.prizes)
  loop
    i := i + 1;
    perform public._grant_reward(e.user_id, 'challenge_prize', p_challenge::text, ch.prizes[i]);
    winners := winners || jsonb_build_object('place', i, 'author', e.author_name, 'votes', e.votes_count, 'credits', ch.prizes[i]);
  end loop;
  update public.challenges set resolved = true, ends_at = least(ends_at, now()) where id = p_challenge;
  return winners;
end;
$$;

-- Solo la cuenta creadora: moderar contenido de la comunidad.
create or replace function public.moderate_template(p_template uuid, p_status text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not exists (select 1 from public.profiles where id = auth.uid() and is_creator) then
    raise exception 'Solo la cuenta creadora';
  end if;
  if p_status not in ('published', 'hidden') then raise exception 'Estado no válido'; end if;
  update public.templates set status = p_status, updated_at = now() where id = p_template;
end;
$$;

create or replace function public.remove_challenge_entry(p_entry uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not exists (select 1 from public.profiles where id = auth.uid() and is_creator) then
    raise exception 'Solo la cuenta creadora';
  end if;
  delete from public.challenge_entries where id = p_entry;
end;
$$;

-- ── RLS y permisos ──────────────────────────────────────────────────────
alter table public.reward_claims enable row level security;
alter table public.templates enable row level security;
alter table public.template_likes enable row level security;
alter table public.template_uses enable row level security;
alter table public.challenges enable row level security;
alter table public.challenge_entries enable row level security;
alter table public.challenge_votes enable row level security;

drop policy if exists "reward_claims_own" on public.reward_claims;
create policy "reward_claims_own" on public.reward_claims for select using (auth.uid() = user_id);

drop policy if exists "templates_read" on public.templates;
create policy "templates_read" on public.templates for select using (status = 'published' or auth.uid() = user_id);
drop policy if exists "templates_insert_own" on public.templates;
create policy "templates_insert_own" on public.templates for insert with check (auth.uid() = user_id);
drop policy if exists "templates_update_own" on public.templates;
create policy "templates_update_own" on public.templates for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
drop policy if exists "templates_delete_own" on public.templates;
create policy "templates_delete_own" on public.templates for delete using (auth.uid() = user_id);

drop policy if exists "template_likes_own" on public.template_likes;
create policy "template_likes_own" on public.template_likes for select using (auth.uid() = user_id);

drop policy if exists "challenges_read" on public.challenges;
create policy "challenges_read" on public.challenges for select using (true);
drop policy if exists "challenge_entries_read" on public.challenge_entries;
create policy "challenge_entries_read" on public.challenge_entries for select using (true);
drop policy if exists "challenge_votes_own" on public.challenge_votes;
create policy "challenge_votes_own" on public.challenge_votes for select using (auth.uid() = user_id);

revoke all on public.reward_claims, public.templates, public.template_likes, public.template_uses,
  public.challenges, public.challenge_entries, public.challenge_votes from anon, authenticated;
revoke all on sequence public.reward_claims_id_seq from anon, authenticated;

grant select on public.templates to anon, authenticated;
grant insert (title, description, kind, prompt, style, aspect, preview_url, reference_url, tags) on public.templates to authenticated;
grant update (title, description, prompt, style, aspect, preview_url, reference_url, tags, status, updated_at) on public.templates to authenticated;
grant delete on public.templates to authenticated;
grant select on public.reward_claims, public.template_likes, public.challenge_votes to authenticated;
grant select on public.challenges, public.challenge_entries to anon, authenticated;

revoke all on function public._grant_reward(uuid, text, text, integer) from public, anon, authenticated;
revoke all on function public._template_author() from public, anon, authenticated;
revoke all on function public._real_jobs(uuid, timestamptz) from public, anon, authenticated;
do $$
declare f text;
begin
  foreach f in array array[
    'public.toggle_template_like(uuid)', 'public.use_template(uuid)', 'public.my_rewards()',
    'public.claim_reward(text)', 'public.submit_challenge_entry(uuid, text, text)',
    'public.toggle_challenge_vote(uuid)', 'public.create_challenge(text, text, integer)',
    'public.resolve_challenge(uuid)', 'public.moderate_template(uuid, text)',
    'public.remove_challenge_entry(uuid)'
  ] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;

-- ── Archivos de la comunidad (muestras y bocetos) ───────────────────────
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('community', 'community', true, 8388608, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "community_upload_own" on storage.objects;
create policy "community_upload_own" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'community' and (storage.foldername(name))[1] = auth.uid()::text);
drop policy if exists "community_delete_own" on storage.objects;
create policy "community_delete_own" on storage.objects
  for delete to authenticated
  using (bucket_id = 'community' and (storage.foldername(name))[1] = auth.uid()::text);
