-- Stufe 2: eigene Listentypen mit eigenen Kategorien.
-- Einkauf bleibt der eingebaute Typ: Kategorien ohne list_type_id = Supermarkt-Abteilungen.

create table if not exists public.list_types (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  name text not null,
  icon text not null default '📋',
  position double precision not null default 0,
  ai_sort boolean not null default true,
  created_at timestamptz not null default now()
);
create index if not exists list_types_workspace_id_idx on public.list_types (workspace_id);

alter table public.list_types enable row level security;
grant select, insert, update, delete on public.list_types to authenticated;
drop policy if exists "list_types: Mitglieder" on public.list_types;
create policy "list_types: Mitglieder" on public.list_types
  for all using (public.is_member(workspace_id)) with check (public.is_member(workspace_id));

alter table public.list_types replica identity full;
do $$ begin
  alter publication supabase_realtime add table public.list_types;
exception when duplicate_object then null;
end $$;

-- Kategorien gehören zu einem Typ (null = Einkauf)
alter table public.categories
  add column if not exists list_type_id uuid references public.list_types (id) on delete cascade;
create index if not exists categories_list_type_id_idx on public.categories (list_type_id);

-- Listen: kind 'custom' + list_type_id
alter table public.notes
  add column if not exists list_type_id uuid references public.list_types (id) on delete set null;
alter table public.notes drop constraint if exists notes_kind_check;
alter table public.notes
  add constraint notes_kind_check check (kind in ('shopping', 'checklist', 'custom'));
