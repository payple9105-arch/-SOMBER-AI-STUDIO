-- Proyectos del editor guardados en la nube (cada usuario ve solo los suyos)
-- y un bucket para los archivos que el usuario importa desde su móvil u ordenador.

create table if not exists public.editor_projects (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade default auth.uid(),
  name text not null check (char_length(name) between 1 and 80),
  data jsonb not null check (pg_column_size(data) < 400000),
  cover text check (cover is null or char_length(cover) < 1000),
  updated_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);
create index if not exists editor_projects_user_idx on public.editor_projects (user_id, updated_at desc);

alter table public.editor_projects enable row level security;

drop policy if exists "projects_select_own" on public.editor_projects;
create policy "projects_select_own" on public.editor_projects
  for select to authenticated using (user_id = (select auth.uid()));
drop policy if exists "projects_insert_own" on public.editor_projects;
create policy "projects_insert_own" on public.editor_projects
  for insert to authenticated with check (user_id = (select auth.uid()));
drop policy if exists "projects_update_own" on public.editor_projects;
create policy "projects_update_own" on public.editor_projects
  for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
drop policy if exists "projects_delete_own" on public.editor_projects;
create policy "projects_delete_own" on public.editor_projects
  for delete to authenticated using (user_id = (select auth.uid()));

revoke all on public.editor_projects from anon;
grant select, insert, update, delete on public.editor_projects to authenticated;

-- Como mucho 50 proyectos por persona.
create or replace function public.editor_projects_limit() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if (select count(*) from public.editor_projects where user_id = new.user_id) >= 50 then
    raise exception 'projects_limit';
  end if;
  return new;
end $$;
revoke all on function public.editor_projects_limit() from public, anon, authenticated;
drop trigger if exists editor_projects_limit on public.editor_projects;
create trigger editor_projects_limit before insert on public.editor_projects
  for each row execute function public.editor_projects_limit();

create or replace function public.editor_projects_touch() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  new.user_id := old.user_id;
  new.created_at := old.created_at;
  return new;
end $$;
drop trigger if exists editor_projects_touch on public.editor_projects;
create trigger editor_projects_touch before update on public.editor_projects
  for each row execute function public.editor_projects_touch();

-- Archivos del editor (vídeos, fotos y audios importados). 50 MB por archivo.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('media', 'media', true, 52428800, array[
  'video/mp4', 'video/webm', 'video/quicktime',
  'image/jpeg', 'image/png', 'image/webp', 'image/gif',
  'audio/mpeg', 'audio/mp4', 'audio/wav', 'audio/x-wav', 'audio/webm', 'audio/ogg', 'audio/aac'
])
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "media_insert_own" on storage.objects;
create policy "media_insert_own" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'media' and (storage.foldername(name))[1] = (select auth.uid())::text);
drop policy if exists "media_delete_own" on storage.objects;
create policy "media_delete_own" on storage.objects
  for delete to authenticated
  using (bucket_id = 'media' and (storage.foldername(name))[1] = (select auth.uid())::text);
