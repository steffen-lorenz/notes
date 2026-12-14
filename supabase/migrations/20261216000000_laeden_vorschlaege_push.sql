-- Läden mit eigener Abteilungs-Reihenfolge, Vorschläge beim Tippen, Push-Benachrichtigungen

-- ---------------------------------------------------------------------------
-- Vorschläge: Anzeigename und Häufigkeit gekaufter Artikel
-- ---------------------------------------------------------------------------
alter table public.item_memory
  add column if not exists label text,
  add column if not exists uses integer not null default 0;

-- Beim Abhaken aufrufen: zählt den Artikel als gekauft und merkt sich die Schreibweise
create or replace function public.note_bought(p_workspace uuid, p_key text, p_label text, p_category uuid)
returns void language plpgsql security invoker set search_path = public as $$
begin
  if p_key is null or p_key = '' then return; end if;
  update public.item_memory
     set uses = uses + 1, label = coalesce(nullif(p_label, ''), label), updated_at = now()
   where workspace_id = p_workspace and key = p_key;
  if not found and p_category is not null then
    insert into public.item_memory (workspace_id, key, category_id, source, label, uses)
    values (p_workspace, p_key, p_category, 'manual', nullif(p_label, ''), 1)
    on conflict (workspace_id, key) do nothing;
  end if;
end $$;

revoke execute on function public.note_bought(uuid, text, text, uuid) from public, anon;
grant execute on function public.note_bought(uuid, text, text, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Läden: eigene Reihenfolge der Abteilungen (Liste von Kategorie-IDs)
-- ---------------------------------------------------------------------------
create table public.stores (
  id uuid primary key,
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  name text not null,
  position double precision not null default 0,
  category_order uuid[] not null default '{}'
);
create index on public.stores (workspace_id);

alter table public.stores enable row level security;
create policy "stores: Mitglieder" on public.stores
  for all using (public.is_member(workspace_id)) with check (public.is_member(workspace_id));
grant select, insert, update, delete on public.stores to authenticated;

alter table public.stores replica identity full;
alter publication supabase_realtime add table public.stores;

-- ---------------------------------------------------------------------------
-- Push: Web-Push-Abos je Gerät (nur für den eigenen Nutzer sichtbar)
-- ---------------------------------------------------------------------------
create table public.push_subscriptions (
  endpoint text primary key,
  user_id uuid not null references public.profiles (id) on delete cascade default auth.uid(),
  p256dh text not null,
  auth text not null,
  created_at timestamptz not null default now()
);
create index on public.push_subscriptions (user_id);

alter table public.push_subscriptions enable row level security;
create policy "push_subscriptions: eigene" on public.push_subscriptions
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());
grant select, insert, update, delete on public.push_subscriptions to authenticated;
