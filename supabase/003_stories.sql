-- SOMBER AI STUDIO — Historias largas (guion → escenas → imágenes → voz → vídeo)
-- Ejecutar después de 001_schema.sql. Se puede ejecutar varias veces.

-- ── Personajes reutilizables (foto y/o descripción) ─────────────────────
create table if not exists public.characters (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 60),
  description text not null default '' check (char_length(description) <= 1000),
  photo_url text check (photo_url is null or (char_length(photo_url) <= 1000 and photo_url like 'https://%')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists characters_user_idx on public.characters (user_id);

-- ── Historias ───────────────────────────────────────────────────────────
create table if not exists public.stories (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  title text not null default 'Historia sin título' check (char_length(title) <= 120),
  idea text not null default '' check (char_length(idea) <= 4000),
  minutes integer not null default 3 check (minutes between 1 and 25),
  style text not null default 'Cinemático' check (char_length(style) <= 60),
  aspect text not null default '16:9' check (aspect in ('16:9', '9:16', '1:1')),
  voice text not null default 'ef_dora' check (char_length(voice) <= 40),
  character_ids uuid[] not null default '{}',
  outline jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists stories_user_idx on public.stories (user_id, updated_at desc);

-- ── Escenas (un párrafo del guion = una escena) ─────────────────────────
create table if not exists public.story_scenes (
  id uuid primary key default gen_random_uuid(),
  story_id uuid not null references public.stories (id) on delete cascade,
  user_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  idx integer not null,
  chapter integer not null default 0,
  narration text not null default '' check (char_length(narration) <= 1500),
  visual text not null default '' check (char_length(visual) <= 1500),
  character_ids uuid[] not null default '{}',
  motion text not null default 'zoom_in' check (motion in ('zoom_in', 'zoom_out', 'pan_left', 'pan_right', 'still')),
  image_url text check (image_url is null or char_length(image_url) <= 1000),
  audio_url text check (audio_url is null or char_length(audio_url) <= 1000),
  video_url text check (video_url is null or char_length(video_url) <= 1000),
  duration_sec real check (duration_sec is null or duration_sec between 0 and 120),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists story_scenes_story_idx on public.story_scenes (story_id, idx);

-- ── RLS: cada usuario solo ve y cambia lo suyo ──────────────────────────
alter table public.characters enable row level security;
alter table public.stories enable row level security;
alter table public.story_scenes enable row level security;

drop policy if exists "characters_own" on public.characters;
create policy "characters_own" on public.characters
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "stories_own" on public.stories;
create policy "stories_own" on public.stories
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- Una escena solo puede colgar de una historia del mismo usuario.
drop policy if exists "story_scenes_own" on public.story_scenes;
create policy "story_scenes_own" on public.story_scenes
  for all using (auth.uid() = user_id)
  with check (
    auth.uid() = user_id
    and exists (select 1 from public.stories s where s.id = story_id and s.user_id = auth.uid())
  );

revoke all on public.characters, public.stories, public.story_scenes from anon, authenticated;
grant select, insert, update, delete on public.characters, public.stories, public.story_scenes to authenticated;

-- ── Fotos de personajes (Storage) ───────────────────────────────────────
-- Público para lectura (fal.ai necesita descargar la foto de referencia); la ruta
-- lleva un id aleatorio. Cada usuario solo escribe en su carpeta <user_id>/...
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('characters', 'characters', true, 8388608, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "characters_upload_own" on storage.objects;
create policy "characters_upload_own" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'characters' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "characters_update_own" on storage.objects;
create policy "characters_update_own" on storage.objects
  for update to authenticated
  using (bucket_id = 'characters' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "characters_delete_own" on storage.objects;
create policy "characters_delete_own" on storage.objects
  for delete to authenticated
  using (bucket_id = 'characters' and (storage.foldername(name))[1] = auth.uid()::text);
