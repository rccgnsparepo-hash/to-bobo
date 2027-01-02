-- Non-destructive migration: dedicated story_views & story_reactions tables
-- Enforces unique viewers per story, blocks author self-views/self-reactions at the DB level,
-- stores authentic timestamps, and isolates viewer/reaction visibility via RLS.
-- Safe to run multiple times (idempotent).

create table if not exists public.story_views (
  id uuid primary key default gen_random_uuid(),
  story_id uuid not null references public.stories(id) on delete cascade,
  viewer_id uuid not null references public.profiles(id) on delete cascade,
  owner_id uuid not null references public.profiles(id) on delete cascade,
  viewed_at timestamptz not null default now(),
  constraint story_views_unique_viewer unique (story_id, viewer_id),
  constraint story_views_no_self_view check (viewer_id <> owner_id)
);

create index if not exists idx_story_views_story_viewed_at
  on public.story_views (story_id, viewed_at desc);

create index if not exists idx_story_views_owner
  on public.story_views (owner_id, viewed_at desc);

alter table public.story_views enable row level security;

-- Automatically populate & verify owner_id from public.stories so clients cannot spoof ownership
create or replace function public.set_story_interaction_owner()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_owner uuid;
begin
  select s.author_id into v_owner
  from public.stories s
  where s.id = new.story_id;

  if v_owner is null then
    raise exception 'Story not found';
  end if;

  new.owner_id := v_owner;

  if tg_table_name = 'story_views' and new.viewer_id = v_owner then
    raise exception 'Authors cannot record views on their own stories';
  end if;

  if tg_table_name = 'story_reactions' and new.user_id = v_owner then
    raise exception 'Authors cannot react to their own stories';
  end if;

  return new;
end;
$$;

drop trigger if exists trg_story_views_owner on public.story_views;
create trigger trg_story_views_owner
  before insert or update on public.story_views
  for each row execute function public.set_story_interaction_owner();

drop policy if exists "story_views_select_owner_or_self" on public.story_views;
create policy "story_views_select_owner_or_self"
  on public.story_views for select
  to authenticated
  using (auth.uid() = owner_id or auth.uid() = viewer_id);

drop policy if exists "story_views_insert_self" on public.story_views;
create policy "story_views_insert_self"
  on public.story_views for insert
  to authenticated
  with check (auth.uid() = viewer_id and viewer_id <> owner_id);

-- Reactions table: one active reaction per (story, user), supports like/unlike toggle and emoji switching
create table if not exists public.story_reactions (
  id uuid primary key default gen_random_uuid(),
  story_id uuid not null references public.stories(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  owner_id uuid not null references public.profiles(id) on delete cascade,
  emoji text not null default '❤️' check (char_length(emoji) between 1 and 16),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint story_reactions_unique_user unique (story_id, user_id),
  constraint story_reactions_no_self_reaction check (user_id <> owner_id)
);

create index if not exists idx_story_reactions_story_created_at
  on public.story_reactions (story_id, created_at desc);

alter table public.story_reactions enable row level security;

drop trigger if exists trg_story_reactions_owner on public.story_reactions;
create trigger trg_story_reactions_owner
  before insert or update on public.story_reactions
  for each row execute function public.set_story_interaction_owner();

drop policy if exists "story_reactions_select_owner_or_self" on public.story_reactions;
create policy "story_reactions_select_owner_or_self"
  on public.story_reactions for select
  to authenticated
  using (auth.uid() = owner_id or auth.uid() = user_id);

drop policy if exists "story_reactions_insert_self" on public.story_reactions;
create policy "story_reactions_insert_self"
  on public.story_reactions for insert
  to authenticated
  with check (auth.uid() = user_id and user_id <> owner_id);

drop policy if exists "story_reactions_update_self" on public.story_reactions;
create policy "story_reactions_update_self"
  on public.story_reactions for update
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id and user_id <> owner_id);

drop policy if exists "story_reactions_delete_self" on public.story_reactions;
create policy "story_reactions_delete_self"
  on public.story_reactions for delete
  to authenticated
  using (auth.uid() = user_id);

-- Expose tables to Supabase Realtime safely (no error if already added)
do $$
begin
  begin
    alter publication supabase_realtime add table public.story_views;
  exception when duplicate_object then null;
  end;
  begin
    alter publication supabase_realtime add table public.story_reactions;
  exception when duplicate_object then null;
  end;
end $$;
