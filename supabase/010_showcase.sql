-- 010: Escaparate de la portada con vídeos reales creados en la app.
-- Todo el mundo (también sin cuenta) puede ver lo publicado; solo las cuentas
-- de creador (profiles.is_creator, que el navegador no puede cambiar) lo gestionan.

create table if not exists public.showcase_items (
  id uuid primary key default gen_random_uuid(),
  video_url text not null check (video_url ~ '^https://' and length(video_url) <= 600),
  poster_url text check (poster_url is null or (poster_url ~ '^https://' and length(poster_url) <= 600)),
  prompt text not null check (length(prompt) between 3 and 500),
  mode text not null default 'video' check (mode in ('video', 'image', 'story')),
  slot text check (slot is null or length(slot) <= 40),
  position int not null default 100,
  published boolean not null default true,
  job_id uuid references public.jobs(id) on delete set null,
  created_by uuid not null default auth.uid() references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);
create unique index if not exists showcase_items_slot on public.showcase_items(slot) where slot is not null;
create index if not exists showcase_items_order on public.showcase_items(published, position, created_at desc);

alter table public.showcase_items enable row level security;

create or replace function public.is_creator() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select is_creator from public.profiles where id = (select auth.uid())), false)
$$;
revoke all on function public.is_creator() from public;
grant execute on function public.is_creator() to anon, authenticated;

drop policy if exists showcase_read on public.showcase_items;
create policy showcase_read on public.showcase_items for select
  using (published or (select public.is_creator()));
drop policy if exists showcase_insert on public.showcase_items;
create policy showcase_insert on public.showcase_items for insert to authenticated
  with check ((select public.is_creator()) and created_by = (select auth.uid()));
drop policy if exists showcase_update on public.showcase_items;
create policy showcase_update on public.showcase_items for update to authenticated
  using ((select public.is_creator())) with check ((select public.is_creator()));
drop policy if exists showcase_delete on public.showcase_items;
create policy showcase_delete on public.showcase_items for delete to authenticated
  using ((select public.is_creator()));

revoke all on public.showcase_items from anon, authenticated;
grant select on public.showcase_items to anon, authenticated;
grant insert (video_url, poster_url, prompt, mode, slot, position, published, job_id) on public.showcase_items to authenticated;
grant update (poster_url, prompt, mode, position, published) on public.showcase_items to authenticated;
grant delete on public.showcase_items to authenticated;
