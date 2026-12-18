-- Biblioteca: cada creación guarda qué herramienta la hizo y con qué ajustes
-- (para «repetir» y «alargar»), sus resultados, si es favorita y si se ocultó.
alter table public.jobs add column if not exists kind text;
alter table public.jobs add column if not exists params jsonb not null default '{}'::jsonb;
alter table public.jobs add column if not exists result_urls text[] not null default '{}';
alter table public.jobs add column if not exists favorite boolean not null default false;
alter table public.jobs add column if not exists hidden boolean not null default false;

-- Límites para que nadie llene la tabla con basura.
alter table public.jobs drop constraint if exists jobs_kind_len;
alter table public.jobs add constraint jobs_kind_len check (kind is null or char_length(kind) <= 24);
alter table public.jobs drop constraint if exists jobs_params_size;
alter table public.jobs add constraint jobs_params_size check (octet_length(params::text) <= 4000);
alter table public.jobs drop constraint if exists jobs_result_urls_max;
alter table public.jobs add constraint jobs_result_urls_max check (cardinality(result_urls) <= 8);

create index if not exists jobs_library_idx on public.jobs (user_id, hidden, created_at desc);

-- El usuario puede escribir estas columnas en sus propios trabajos (las de cobro siguen cerradas).
grant insert (kind, params) on public.jobs to authenticated;
grant update (result_urls, favorite, hidden) on public.jobs to authenticated;
