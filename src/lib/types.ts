export type Workspace = { id: string; name: string; role: 'owner' | 'member' }

/** Einkauf = Abteilungen, Läden, Einkaufsmodus, KI · Checkliste = nur abhaken */
export type NoteKind = 'shopping' | 'checklist'

export const isShopping = (n: { kind?: NoteKind } | undefined) => n?.kind !== 'checklist'

export type Note = {
  id: string
  workspace_id: string
  title: string
  color: string
  pinned: boolean
  archived: boolean
  position: number
  /** Listentyp; fehlt bei alten Cache-Einträgen → Einkauf */
  kind?: NoteKind
  created_at: string
  updated_at: string
}

export type Item = {
  id: string
  note_id: string
  workspace_id: string
  text: string
  checked: boolean
  position: number
  quantity: string | null
  category_id: string | null
  source: string
  needs_review: boolean
  image_path: string | null
  /** vom Server gesetzt (auth.uid()); bei lokal angelegten noch leer */
  created_by?: string | null
  created_at: string
  updated_at: string
}

export type Member = { user_id: string; role: string; display_name: string }

export type Category = { id: string; workspace_id: string; name: string; position: number }

/** Laden mit eigener Reihenfolge der Abteilungen */
export type Store = { id: string; workspace_id: string; name: string; position: number; category_order: string[] }

/** Gemerkter Artikel (für Abteilung und Vorschläge beim Tippen) */
export type Memory = { key: string; label: string | null; category_id: string; uses: number }
