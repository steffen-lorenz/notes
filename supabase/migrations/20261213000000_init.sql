-- Einkauf: Grundschema (Stufe 1)
-- Workspaces, die sich Nutzer teilen; Notizen im Keep-Stil mit Checklisten-Einträgen.


-- ---------------------------------------------------------------------------
-- Profile
-- ---------------------------------------------------------------------------
create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  display_name text not null default '',
  created_at timestamptz not null default now()
);

create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, display_name)
  values (new.id, coalesce(new.raw_user_meta_data ->> 'display_name', split_part(new.email, '@', 1)));
  return new;
end $$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------------------------------------------------------------------------
-- Workspaces
-- ---------------------------------------------------------------------------
create table public.workspaces (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  created_by uuid not null references auth.users (id) default auth.uid(),
  created_at timestamptz not null default now()
);

create table public.workspace_members (
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  role text not null default 'member' check (role in ('owner', 'member')),
  joined_at timestamptz not null default now(),
  primary key (workspace_id, user_id)
);
create index on public.workspace_members (user_id);

create table public.workspace_invites (
  token text primary key default replace(gen_random_uuid()::text, '-', ''),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  created_by uuid not null references auth.users (id) default auth.uid(),
  expires_at timestamptz not null default now() + interval '7 days',
  created_at timestamptz not null default now()
);

-- Abteilungen / Gänge (für Stufe 2: KI-Einsortierung und Ansicht nach Gang)
create table public.categories (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  name text not null,
  position int not null default 0
);
create index on public.categories (workspace_id);

-- ---------------------------------------------------------------------------
-- Notizen und Einträge
-- IDs werden vom Client erzeugt (crypto.randomUUID), damit offline angelegte
-- Notizen idempotent per upsert synchronisiert werden können.
-- ---------------------------------------------------------------------------
create table public.notes (
  id uuid primary key,
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  title text not null default '',
  color text not null default 'default',
  pinned boolean not null default false,
  archived boolean not null default false,
  position double precision not null default 0,
  created_by uuid references auth.users (id) default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on public.notes (workspace_id);

create table public.items (
  id uuid primary key,
  note_id uuid not null references public.notes (id) on delete cascade,
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  text text not null default '',
  checked boolean not null default false,
  position double precision not null default 0,
  quantity text,
  category_id uuid references public.categories (id) on delete set null,
  source text not null default 'manual', -- manual | inbox | ai
  created_by uuid references auth.users (id) default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on public.items (note_id);
create index on public.items (workspace_id);

create or replace function public.touch_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end $$;

create trigger notes_touch before update on public.notes
  for each row execute function public.touch_updated_at();
create trigger items_touch before update on public.items
  for each row execute function public.touch_updated_at();

-- Einträge müssen im selben Workspace wie ihre Notiz liegen
create or replace function public.items_check_workspace()
returns trigger language plpgsql as $$
begin
  if new.workspace_id <> (select workspace_id from public.notes where id = new.note_id) then
    raise exception 'item.workspace_id passt nicht zur Notiz';
  end if;
  return new;
end $$;

create trigger items_workspace_check before insert or update on public.items
  for each row execute function public.items_check_workspace();

-- ---------------------------------------------------------------------------
-- Hilfsfunktionen und RPCs
-- ---------------------------------------------------------------------------
create or replace function public.is_member(ws uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.workspace_members
    where workspace_id = ws and user_id = auth.uid()
  );
$$;

create or replace function public.shares_workspace(other uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.workspace_members a
    join public.workspace_members b on a.workspace_id = b.workspace_id
    where a.user_id = auth.uid() and b.user_id = other
  );
$$;

-- Workspace anlegen: Mitgliedschaft als Owner + Standard-Abteilungen
create or replace function public.create_workspace(ws_name text)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  ws_id uuid;
  cats text[] := array[
    'Obst & Gemüse', 'Brot & Backwaren', 'Kühlregal', 'Fleisch & Fisch',
    'Tiefkühl', 'Vorrat & Konserven', 'Gewürze & Backen', 'Snacks & Süßes',
    'Getränke', 'Drogerie', 'Haushalt', 'Sonstiges'
  ];
  i int;
begin
  if auth.uid() is null then
    raise exception 'nicht angemeldet';
  end if;
  insert into public.workspaces (name, created_by) values (ws_name, auth.uid()) returning id into ws_id;
  insert into public.workspace_members (workspace_id, user_id, role) values (ws_id, auth.uid(), 'owner');
  for i in 1 .. array_length(cats, 1) loop
    insert into public.categories (workspace_id, name, position) values (ws_id, cats[i], i);
  end loop;
  return ws_id;
end $$;

-- Einladung annehmen
create or replace function public.accept_invite(invite_token text)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  ws_id uuid;
begin
  if auth.uid() is null then
    raise exception 'nicht angemeldet';
  end if;
  select workspace_id into ws_id from public.workspace_invites
  where token = invite_token and expires_at > now();
  if ws_id is null then
    raise exception 'Einladung ungültig oder abgelaufen';
  end if;
  insert into public.workspace_members (workspace_id, user_id, role)
  values (ws_id, auth.uid(), 'member')
  on conflict do nothing;
  return ws_id;
end $$;

-- Name des Workspaces zu einer Einladung (für die Einladungsseite, vor dem Beitritt)
create or replace function public.invite_info(invite_token text)
returns text language sql stable security definer set search_path = public as $$
  select w.name from public.workspace_invites i
  join public.workspaces w on w.id = i.workspace_id
  where i.token = invite_token and i.expires_at > now();
$$;

-- ---------------------------------------------------------------------------
-- Rechte für die Data API (explizit, unabhängig von der Projekt-Einstellung
-- "Grant API access to new tables automatically"). Zugriff regelt danach RLS.
-- ---------------------------------------------------------------------------
grant usage on schema public to anon, authenticated;
grant select, insert, update, delete on
  public.profiles, public.workspaces, public.workspace_members, public.workspace_invites,
  public.categories, public.notes, public.items
  to authenticated;

revoke execute on function public.create_workspace(text) from public, anon;
revoke execute on function public.accept_invite(text) from public, anon;
grant execute on function public.create_workspace(text) to authenticated;
grant execute on function public.accept_invite(text) to authenticated;
grant execute on function public.invite_info(text) to anon, authenticated;
grant execute on function public.is_member(uuid) to authenticated;
grant execute on function public.shares_workspace(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Row Level Security
-- ---------------------------------------------------------------------------
alter table public.profiles enable row level security;
alter table public.workspaces enable row level security;
alter table public.workspace_members enable row level security;
alter table public.workspace_invites enable row level security;
alter table public.categories enable row level security;
alter table public.notes enable row level security;
alter table public.items enable row level security;

create policy "profiles: selbst und Mitbewohner lesen" on public.profiles
  for select using (id = auth.uid() or public.shares_workspace(id));
create policy "profiles: selbst ändern" on public.profiles
  for update using (id = auth.uid());

create policy "workspaces: Mitglieder lesen" on public.workspaces
  for select using (public.is_member(id));
create policy "workspaces: Mitglieder umbenennen" on public.workspaces
  for update using (public.is_member(id));
create policy "workspaces: Owner löscht" on public.workspaces
  for delete using (exists (
    select 1 from public.workspace_members
    where workspace_id = id and user_id = auth.uid() and role = 'owner'));

create policy "members: Mitglieder lesen" on public.workspace_members
  for select using (public.is_member(workspace_id));
create policy "members: selbst austreten" on public.workspace_members
  for delete using (user_id = auth.uid());

create policy "invites: Mitglieder lesen" on public.workspace_invites
  for select using (public.is_member(workspace_id));
create policy "invites: Mitglieder erstellen" on public.workspace_invites
  for insert with check (public.is_member(workspace_id) and created_by = auth.uid());
create policy "invites: Mitglieder löschen" on public.workspace_invites
  for delete using (public.is_member(workspace_id));

create policy "categories: Mitglieder" on public.categories
  for all using (public.is_member(workspace_id)) with check (public.is_member(workspace_id));

create policy "notes: Mitglieder" on public.notes
  for all using (public.is_member(workspace_id)) with check (public.is_member(workspace_id));

create policy "items: Mitglieder" on public.items
  for all using (public.is_member(workspace_id)) with check (public.is_member(workspace_id));

-- ---------------------------------------------------------------------------
-- Realtime
-- replica identity full, damit DELETE-Events die workspace_id mitliefern
-- ---------------------------------------------------------------------------
alter table public.notes replica identity full;
alter table public.items replica identity full;
alter table public.workspace_members replica identity full;

alter publication supabase_realtime add table public.notes;
alter publication supabase_realtime add table public.items;
alter publication supabase_realtime add table public.workspace_members;
