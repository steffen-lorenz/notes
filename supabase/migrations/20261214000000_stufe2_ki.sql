-- Stufe 2: KI-Einsortierung und Einkaufsinbox

-- Einträge, bei denen die KI unsicher war, werden markiert ("Bitte prüfen")
alter table public.items add column if not exists needs_review boolean not null default false;

-- Gelernte Zuordnung Artikel -> Abteilung pro Workspace.
-- key = normalisierter Artikelname (klein, ohne Mengenangabe), siehe normalizeKey() in App und Edge Function.
create table public.item_memory (
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  key text not null,
  category_id uuid not null references public.categories (id) on delete cascade,
  source text not null default 'ai', -- ai | manual
  updated_at timestamptz not null default now(),
  primary key (workspace_id, key)
);

alter table public.item_memory enable row level security;

create policy "item_memory: Mitglieder" on public.item_memory
  for all using (public.is_member(workspace_id)) with check (public.is_member(workspace_id));

grant select, insert, update, delete on public.item_memory to authenticated;

-- Abteilungen live synchronisieren (Reihenfolge, Umbenennen)
alter table public.categories replica identity full;
alter publication supabase_realtime add table public.categories;
