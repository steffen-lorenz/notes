export type Workspace = { id: string; name: string; role: 'owner' | 'member' }

/**
 * Einkauf = Abteilungen, Läden, Einkaufsmodus, KI · Checkliste = nur abhaken ·
 * custom = eigener Listentyp (list_type_id) mit eigenen Kategorien
 */
export type NoteKind = 'shopping' | 'checklist' | 'custom'

export const isShopping = (n: { kind?: NoteKind } | undefined) => !n || n.kind === undefined || n.kind === 'shopping'

/** Eigener Listentyp, z. B. „Packliste“ */
export type ListType = { id: string; workspace_id: string; name: string; icon: string; position: number; ai_sort: boolean }

/**
 * Kategorie-Bereich einer Liste: null = Einkauf (Supermarkt-Abteilungen),
 * Typ-ID = eigener Listentyp, undefined = keine Kategorien (Checkliste, gelöschter Typ)
 */
export function scopeOf(note: Pick<Note, 'kind' | 'list_type_id'> | undefined, listTypes: { id: string }[]): string | null | undefined {
  if (isShopping(note)) return null
  if (note?.kind === 'custom' && note.list_type_id && listTypes.some((t) => t.id === note.list_type_id)) return note.list_type_id
  return undefined
}

/** Kategorien eines Bereichs */
export const categoriesIn = (categories: Category[], scope: string | null | undefined) =>
  scope === undefined ? [] : categories.filter((c) => (c.list_type_id ?? null) === scope)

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
  /** bei kind = 'custom' */
  list_type_id?: string | null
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

/** list_type_id null/fehlend = Einkauf */
export type Category = { id: string; workspace_id: string; name: string; position: number; list_type_id?: string | null }

/** Laden mit eigener Reihenfolge der Abteilungen */
export type Store = { id: string; workspace_id: string; name: string; position: number; category_order: string[] }

/** Gemerkter Artikel (für Abteilung und Vorschläge beim Tippen) */
export type Memory = { key: string; label: string | null; category_id: string; uses: number }
