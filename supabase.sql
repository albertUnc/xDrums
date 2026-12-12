-- Run once in the Supabase SQL editor. Every user can only see and change their own data.

create table if not exists public.songs (
  id uuid primary key,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  meta jsonb not null
);
create table if not exists public.playlists (
  user_id uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  data jsonb not null
);

alter table public.songs enable row level security;
alter table public.playlists enable row level security;

grant select, insert, update, delete on public.songs to authenticated;
grant select, insert, update, delete on public.playlists to authenticated;

create policy "own songs" on public.songs for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy "own playlists" on public.playlists for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

-- Private bucket for the audio files; each user can only touch the folder named after their id.
insert into storage.buckets (id, name, public) values ('songs', 'songs', false)
  on conflict (id) do nothing;

create policy "own song files" on storage.objects for all to authenticated
  using (bucket_id = 'songs' and (storage.foldername(name))[1] = auth.uid()::text)
  with check (bucket_id = 'songs' and (storage.foldername(name))[1] = auth.uid()::text);
