-- Listentyp: Einkauf (mit Abteilungen, Läden, Einkaufsmodus, KI) oder Checkliste (nur abhaken)
alter table public.notes
  add column if not exists kind text not null default 'shopping';

alter table public.notes drop constraint if exists notes_kind_check;
alter table public.notes
  add constraint notes_kind_check check (kind in ('shopping', 'checklist'));
