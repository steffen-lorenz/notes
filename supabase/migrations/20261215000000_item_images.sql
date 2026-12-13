-- Bilder an einzelnen Einträgen ("so sieht das aus, was ich meine")

-- Pfad im Storage-Bucket item-images: <workspace_id>/<item_id>/<zufall>.jpg
alter table public.items add column if not exists image_path text;

-- Privater Bucket: Bilder nur für Mitglieder des Workspaces sichtbar
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('item-images', 'item-images', false, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;

-- Der erste Ordner im Pfad ist die Workspace-ID → Mitgliedschaft prüfen
create or replace function public.storage_workspace(object_name text)
returns uuid language sql immutable as $$
  select case
    when (storage.foldername(object_name))[1] ~ '^[0-9a-f-]{36}$'
    then ((storage.foldername(object_name))[1])::uuid
  end;
$$;

create policy "item-images: Mitglieder lesen" on storage.objects
  for select to authenticated
  using (bucket_id = 'item-images' and public.is_member(public.storage_workspace(name)));

create policy "item-images: Mitglieder hochladen" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'item-images' and public.is_member(public.storage_workspace(name)));

create policy "item-images: Mitglieder loeschen" on storage.objects
  for delete to authenticated
  using (bucket_id = 'item-images' and public.is_member(public.storage_workspace(name)));
