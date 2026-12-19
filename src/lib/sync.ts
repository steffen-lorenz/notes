// Offline-first Store pro Workspace:
// - Änderungen werden sofort lokal angewendet (optimistisch) und in eine Outbox gelegt.
// - Die Outbox wird in IndexedDB gespeichert und an Supabase geschickt, sobald online.
// - Realtime-Events anderer Geräte werden eingespielt, außer für Zeilen mit
//   noch ausstehenden lokalen Änderungen (lokal gewinnt, bis gesendet).
import type { RealtimeChannel } from '@supabase/supabase-js'
import { get, set } from 'idb-keyval'
import { useSyncExternalStore } from 'react'
import { deleteImageFiles } from './images'
import { offerUndo } from './undo'
import { normalizeKey } from './normalize'
import { trackAdded, trackNoteCreated, trackNoteUpdated, trackRemoved, trackUpdated } from './push'
import { supabase } from './supabase'
import { scopeOf, type Category, type Item, type ListType, type Memory, type Note, type NoteKind, type Store } from './types'

type Table = 'notes' | 'items' | 'categories' | 'stores' | 'list_types'
type Row = Note | Item | Category | Store | ListType

const UUID_PREFIX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}:/

/** Gedächtnis-Schlüssel: Einkauf ohne Präfix, eigene Listentypen mit "<typ-id>:" (wie in der KI-Funktion) */
export function memKey(scope: string | null, text: string) {
  const key = normalizeKey(text)
  return scope && key ? `${scope}:${key}` : key
}
type Op = { table: Table; kind: 'upsert' | 'delete'; id: string; workspace_id: string; row?: Row; keepCreated?: boolean }

/** Gelöschte Daten, damit „Rückgängig“ sie wiederherstellen kann */
export type Trash = { notes: Note[]; items: Item[] }

// ---------------------------------------------------------------------------
// Outbox (global, damit Änderungen auch nach Workspace-Wechsel gesendet werden)
// ---------------------------------------------------------------------------
let outbox: Op[] = []
let outboxLoaded: Promise<void> | null = null
let flushing = false
let flushTimer: ReturnType<typeof setTimeout> | undefined
const outboxListeners = new Set<() => void>()

function loadOutbox() {
  outboxLoaded ??= get<Op[]>('outbox').then((o) => {
    outbox = o ?? []
  })
  return outboxLoaded
}

function persistOutbox() {
  void set('outbox', outbox)
  outboxListeners.forEach((l) => l())
}

export function hasPending(id: string) {
  return outbox.some((o) => o.id === id)
}

function enqueue(op: Op) {
  if (op.kind === 'upsert') {
    const existing = outbox.find((o) => o.id === op.id && o.kind === 'upsert')
    if (existing) {
      existing.row = op.row
      if (op.keepCreated) existing.keepCreated = true
    } else outbox.push(op)
  } else {
    outbox = outbox.filter((o) => o.id !== op.id)
    if (op.table === 'notes') {
      // Einträge einer gelöschten Notiz nicht mehr senden (Server löscht per Cascade)
      outbox = outbox.filter((o) => !(o.table === 'items' && (o.row as Item | undefined)?.note_id === op.id))
    }
    outbox.push(op)
  }
  persistOutbox()
  scheduleFlush(400)
}

function scheduleFlush(ms: number) {
  clearTimeout(flushTimer)
  flushTimer = setTimeout(() => void flush(), ms)
}

function isNetworkError(message: string) {
  return !navigator.onLine || /fetch|network|timeout/i.test(message)
}

export async function flush() {
  await loadOutbox()
  if (flushing || outbox.length === 0 || !navigator.onLine) return
  flushing = true
  try {
    while (outbox.length > 0) {
      const op = outbox[0]
      const sentRow = op.row
      const { error } =
        op.kind === 'upsert'
          ? await supabase.from(op.table).upsert(stripTimestamps(sentRow!, op.keepCreated))
          : await supabase.from(op.table).delete().eq('id', op.id)
      if (error) {
        if (isNetworkError(error.message)) break // später erneut versuchen
        console.warn('Sync-Fehler, Änderung verworfen:', op, error)
      }
      // Nur entfernen, wenn die Op während des Sendens nicht aktualisiert wurde
      if (outbox[0] === op && op.row === sentRow) outbox.shift()
      persistOutbox()
    }
  } finally {
    flushing = false
  }
}

function stripTimestamps(row: Row, keepCreated = false): Record<string, unknown> {
  const { created_at, updated_at: _u, ...rest } = row as Row & { created_at?: string; updated_at?: string }
  // Beim Wiederherstellen das ursprüngliche Erstelldatum behalten
  return keepCreated && created_at ? { ...rest, created_at } : rest
}

if (typeof window !== 'undefined') {
  window.addEventListener('online', () => void flush())
  setInterval(() => void flush(), 15000)
  void loadOutbox().then(() => flush())
}

export function usePendingCount() {
  return useSyncExternalStore(
    (l) => {
      outboxListeners.add(l)
      return () => outboxListeners.delete(l)
    },
    () => outbox.length,
  )
}

export function useOnline() {
  return useSyncExternalStore(
    (l) => {
      window.addEventListener('online', l)
      window.addEventListener('offline', l)
      return () => {
        window.removeEventListener('online', l)
        window.removeEventListener('offline', l)
      }
    },
    () => navigator.onLine,
  )
}

// ---------------------------------------------------------------------------
// Workspace-Store
// ---------------------------------------------------------------------------
export type Snapshot = {
  notes: Note[]
  items: Item[]
  categories: Category[]
  stores: Store[]
  listTypes: ListType[]
  memory: Memory[]
  ready: boolean
}

const now = () => new Date().toISOString()

export class WorkspaceStore {
  private notes = new Map<string, Note>()
  private items = new Map<string, Item>()
  private categories = new Map<string, Category>()
  private stores = new Map<string, Store>()
  private listTypes = new Map<string, ListType>()
  private memory = new Map<string, Memory>()
  private listeners = new Set<() => void>()
  private snapshot: Snapshot = { notes: [], items: [], categories: [], stores: [], listTypes: [], memory: [], ready: false }
  private channel: RealtimeChannel | null = null
  private cacheTimer: ReturnType<typeof setTimeout> | undefined
  private refs = 0
  /** Zählt Starts/Stopps, damit ein überholter (asynchroner) Start abbricht */
  private generation = 0
  readonly workspaceId: string

  constructor(workspaceId: string) {
    this.workspaceId = workspaceId
  }

  subscribe = (l: () => void) => {
    this.listeners.add(l)
    if (this.refs++ === 0) void this.start()
    return () => {
      this.listeners.delete(l)
      if (--this.refs === 0) this.stop()
    }
  }

  getSnapshot = () => this.snapshot

  private emit() {
    const byPos = (a: { position: number }, b: { position: number }) => a.position - b.position
    this.snapshot = {
      notes: [...this.notes.values()].sort((a, b) => b.position - a.position),
      items: [...this.items.values()].sort(byPos),
      categories: [...this.categories.values()].sort(byPos),
      stores: [...this.stores.values()].sort(byPos),
      listTypes: [...this.listTypes.values()].sort(byPos),
      memory: [...this.memory.values()],
      ready: true,
    }
    this.listeners.forEach((l) => l())
    clearTimeout(this.cacheTimer)
    this.cacheTimer = setTimeout(() => {
      void set(`ws:${this.workspaceId}`, {
        notes: [...this.notes.values()],
        items: [...this.items.values()],
        categories: [...this.categories.values()],
        stores: [...this.stores.values()],
        listTypes: [...this.listTypes.values()],
        memory: [...this.memory.values()],
      })
    }, 500)
  }

  private async start() {
    const gen = ++this.generation
    await loadOutbox()
    const cached = await get<{
      notes: Note[]
      items: Item[]
      categories?: Category[]
      stores?: Store[]
      listTypes?: ListType[]
      memory?: Memory[]
    }>(`ws:${this.workspaceId}`)
    if (cached) {
      cached.notes.forEach((n) => this.notes.set(n.id, n))
      cached.items.forEach((i) => this.items.set(i.id, i))
      cached.categories?.forEach((c) => this.categories.set(c.id, c))
      cached.stores?.forEach((c) => this.stores.set(c.id, c))
      cached.listTypes?.forEach((c) => this.listTypes.set(c.id, c))
      cached.memory?.forEach((m) => this.memory.set(m.key, m))
    }
    // Inzwischen gestoppt (z. B. React StrictMode, schneller Workspace-Wechsel)?
    if (gen !== this.generation) return
    // Sofort aus dem Cache anzeigen; der Server-Abgleich kann dauern (supabase-js wiederholt Netzwerkfehler)
    this.emit()

    this.channel = supabase
      // Eindeutiger Name: supabase.channel() liefert sonst einen schon abonnierten Kanal zurück
      .channel(`ws-${this.workspaceId}-${gen}-${Math.random().toString(36).slice(2, 8)}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'notes', filter: `workspace_id=eq.${this.workspaceId}` }, (p) =>
        this.applyRemote('notes', p.eventType, (p.new ?? p.old) as Row, p.old as Partial<Row>),
      )
      .on('postgres_changes', { event: '*', schema: 'public', table: 'items', filter: `workspace_id=eq.${this.workspaceId}` }, (p) =>
        this.applyRemote('items', p.eventType, (p.new ?? p.old) as Row, p.old as Partial<Row>),
      )
      .on('postgres_changes', { event: '*', schema: 'public', table: 'categories', filter: `workspace_id=eq.${this.workspaceId}` }, (p) =>
        this.applyRemote('categories', p.eventType, (p.new ?? p.old) as Row, p.old as Partial<Row>),
      )
      .on('postgres_changes', { event: '*', schema: 'public', table: 'stores', filter: `workspace_id=eq.${this.workspaceId}` }, (p) =>
        this.applyRemote('stores', p.eventType, (p.new ?? p.old) as Row, p.old as Partial<Row>),
      )
      .on('postgres_changes', { event: '*', schema: 'public', table: 'list_types', filter: `workspace_id=eq.${this.workspaceId}` }, (p) =>
        this.applyRemote('list_types', p.eventType, (p.new ?? p.old) as Row, p.old as Partial<Row>),
      )
      .subscribe((status) => {
        // Nach (Wieder-)Verbindung vollständig neu laden, um verpasste Events nachzuholen
        if (status === 'SUBSCRIBED') void this.refresh()
      })

    // Sofort laden (bei Fehler wird trotzdem emittiert, damit die UI nicht hängt)
    void this.refresh()
    window.addEventListener('online', this.refresh)
  }

  private stop() {
    this.generation++
    window.removeEventListener('online', this.refresh)
    if (this.channel) void supabase.removeChannel(this.channel)
    this.channel = null
  }

  refresh = async () => {
    const fail = { error: true, data: null } as const
    const [n, i, c, st, m, lt] = await Promise.all([
      supabase.from('notes').select('*').eq('workspace_id', this.workspaceId),
      supabase.from('items').select('*').eq('workspace_id', this.workspaceId),
      supabase.from('categories').select('*').eq('workspace_id', this.workspaceId),
      supabase.from('stores').select('*').eq('workspace_id', this.workspaceId),
      supabase.from('item_memory').select('key, label, category_id, uses').eq('workspace_id', this.workspaceId),
      supabase.from('list_types').select('*').eq('workspace_id', this.workspaceId),
    ]).catch(() => [fail, fail, fail, fail, fail, fail] as const)
    if (n.error || i.error || c.error) {
      this.emit()
      return
    }
    const notes = new Map((n.data as Note[]).map((r) => [r.id, r]))
    const items = new Map((i.data as Item[]).map((r) => [r.id, r]))
    const categories = new Map((c.data as Category[]).map((r) => [r.id, r]))
    // Läden/Gedächtnis optional, damit die App auch vor der Migration läuft
    const stores = st.error ? this.stores : new Map((st.data as Store[]).map((r) => [r.id, r]))
    const listTypes = lt.error ? this.listTypes : new Map((lt.data as ListType[]).map((r) => [r.id, r]))
    if (!m.error) this.memory = new Map((m.data as Memory[]).map((r) => [r.key, r]))
    // Ausstehende lokale Änderungen oben drauf legen
    for (const op of outbox) {
      if (op.workspace_id !== this.workspaceId) continue
      const map = (
        op.table === 'notes'
          ? notes
          : op.table === 'items'
            ? items
            : op.table === 'stores'
              ? stores
              : op.table === 'list_types'
                ? listTypes
                : categories
      ) as Map<string, Row>
      if (op.kind === 'delete') map.delete(op.id)
      else map.set(op.id, op.row!)
    }
    this.notes = notes
    this.items = items
    this.categories = categories
    this.stores = stores
    this.listTypes = listTypes
    this.emit()
  }

  private applyRemote(table: Table, event: string, row: Row, old: Partial<Row>) {
    const id = row?.id ?? old?.id
    if (!id || hasPending(id)) return
    const map = (
      table === 'notes'
        ? this.notes
        : table === 'items'
          ? this.items
          : table === 'stores'
            ? this.stores
            : table === 'list_types'
              ? this.listTypes
              : this.categories
    ) as Map<string, Row>
    if (event === 'DELETE') {
      map.delete(id)
      if (table === 'notes') for (const it of [...this.items.values()]) if (it.note_id === id) this.items.delete(it.id)
      if (table === 'list_types') for (const c of [...this.categories.values()]) if (c.list_type_id === id) this.categories.delete(c.id)
    } else {
      map.set(id, row)
    }
    this.emit()
  }

  // ------------------------------------------------------------------ Aktionen

  createNote(init: Partial<Note> & { items?: string[] } = {}) {
    const { items: texts = [], ...rest } = init
    const maxPos = Math.max(0, ...[...this.notes.values()].map((n) => n.position))
    const note: Note = {
      id: crypto.randomUUID(),
      workspace_id: this.workspaceId,
      title: '',
      color: 'default',
      pinned: false,
      archived: false,
      kind: 'shopping',
      position: maxPos + 1,
      created_at: now(),
      updated_at: now(),
      ...rest,
    }
    this.notes.set(note.id, note)
    enqueue({ table: 'notes', kind: 'upsert', id: note.id, workspace_id: this.workspaceId, row: note })
    trackNoteCreated(this.workspaceId, note.id, () => (this.notes.has(note.id) ? this.noteName(note.id) : null))
    texts.forEach((t, idx) => this.insertItem(note.id, t, idx + 1, false))
    this.emit()
    return note.id
  }

  updateNote(id: string, patch: Partial<Note>) {
    const cur = this.notes.get(id)
    if (!cur) return
    const next = { ...cur, ...patch, updated_at: now() }
    this.notes.set(id, next)
    enqueue({ table: 'notes', kind: 'upsert', id, workspace_id: this.workspaceId, row: next })
    if (patch.title !== undefined) trackNoteUpdated(id)
    this.emit()
  }

  /** Löscht eine Notiz samt Einträgen. keepImages = Bilder erst mit purge() entfernen (für „Rückgängig“) */
  deleteNote(id: string, keepImages = false): Trash {
    const note = this.notes.get(id)
    const items = [...this.items.values()].filter((i) => i.note_id === id)
    if (!keepImages) deleteImageFiles(items.map((i) => i.image_path))
    this.notes.delete(id)
    for (const it of items) {
      trackRemoved(it.id)
      this.items.delete(it.id)
    }
    enqueue({ table: 'notes', kind: 'delete', id, workspace_id: this.workspaceId })
    this.emit()
    return { notes: note ? [note] : [], items }
  }

  /** Gelöschtes wiederherstellen (gleiche IDs, ursprüngliches Erstelldatum) */
  restore(trash: Trash) {
    for (const n of trash.notes) {
      this.notes.set(n.id, n)
      enqueue({ table: 'notes', kind: 'upsert', id: n.id, workspace_id: this.workspaceId, row: n, keepCreated: true })
    }
    for (const i of trash.items) {
      if (!this.notes.has(i.note_id)) continue
      this.items.set(i.id, i)
      enqueue({ table: 'items', kind: 'upsert', id: i.id, workspace_id: this.workspaceId, row: i, keepCreated: true })
    }
    this.emit()
  }

  /** Bilder endgültig löschen, wenn „Rückgängig“ nicht mehr möglich ist */
  purge(trash: Trash) {
    const restored = (p: string | null) => [...this.items.values()].some((i) => i.image_path === p)
    deleteImageFiles(trash.items.map((i) => i.image_path).filter((p) => p && !restored(p)))
  }

  /** Neuen Eintrag anlegen; afterId = direkt hinter diesem Eintrag einfügen */
  addItem(noteId: string, text = '', afterId?: string) {
    const siblings = [...this.items.values()].filter((i) => i.note_id === noteId).sort((a, b) => a.position - b.position)
    let position: number
    const idx = afterId ? siblings.findIndex((s) => s.id === afterId) : -1
    if (idx >= 0) {
      const a = siblings[idx].position
      const b = siblings[idx + 1]?.position ?? a + 2
      position = (a + b) / 2
    } else {
      position = (siblings.at(-1)?.position ?? 0) + 1
    }
    const id = this.insertItem(noteId, text, position, true)
    this.touchNote(noteId)
    return id
  }

  /** Liste kopieren: Titel, Farbe, Typ und Einträge (ohne Haken, ohne Bilder); liefert die neue ID */
  /** Name einer Liste für Benachrichtigungen: Titel, sonst Typname */
  noteName(id: string) {
    const n = this.notes.get(id)
    if (!n) return 'Liste'
    const type = n.kind === 'custom' && n.list_type_id ? this.listTypes.get(n.list_type_id) : undefined
    return n.title.trim() || (type ? type.name : n.kind === 'checklist' ? 'Checkliste' : 'Einkaufsliste')
  }

  duplicateNote(id: string) {
    const src = this.notes.get(id)
    if (!src) return null
    const newId = this.createNote({ title: src.title, color: src.color, kind: src.kind, list_type_id: src.list_type_id ?? null })
    const its = [...this.items.values()].filter((i) => i.note_id === id && i.text.trim()).sort((a, b) => a.position - b.position)
    its.forEach((i, idx) =>
      this.insertItem(newId, i.text, idx + 1, false, { quantity: i.quantity, category_id: i.category_id, needs_review: i.needs_review }),
    )
    this.emit()
    return newId
  }

  private insertItem(noteId: string, text: string, position: number, emit: boolean, extra: Partial<Item> = {}) {
    const item: Item = {
      id: crypto.randomUUID(),
      note_id: noteId,
      workspace_id: this.workspaceId,
      text,
      checked: false,
      position,
      quantity: null,
      category_id: null,
      source: 'manual',
      needs_review: false,
      image_path: null,
      created_at: now(),
      updated_at: now(),
      ...extra,
    }
    this.items.set(item.id, item)
    trackAdded(this.workspaceId, item.id, text, noteId, () => this.noteName(noteId))
    enqueue({ table: 'items', kind: 'upsert', id: item.id, workspace_id: this.workspaceId, row: item })
    if (emit) this.emit()
    return item.id
  }

  updateItem(id: string, patch: Partial<Item>) {
    const cur = this.items.get(id)
    if (!cur) return
    const next = { ...cur, ...patch, updated_at: now() }
    // Ins Gedächtnis (Vorschläge, Kategorien): Einkauf und eigene Typen, keine Checklisten-Punkte
    if (patch.checked && !cur.checked) {
      const scope = this.scopeOfNote(cur.note_id)
      if (scope !== undefined) this.noteBought(next, scope)
    }
    if (patch.text !== undefined) trackUpdated(id, patch.text)
    this.items.set(id, next)
    enqueue({ table: 'items', kind: 'upsert', id, workspace_id: this.workspaceId, row: next })
    this.emit()
  }

  deleteItem(id: string, keepImages = false): Trash {
    const it = this.items.get(id)
    if (!keepImages) deleteImageFiles([it?.image_path])
    trackRemoved(id)
    this.items.delete(id)
    enqueue({ table: 'items', kind: 'delete', id, workspace_id: this.workspaceId })
    this.emit()
    return { notes: [], items: it ? [it] : [] }
  }

  deleteChecked(noteId: string, keepImages = false): Trash {
    const removed: Item[] = []
    for (const it of [...this.items.values()]) {
      if (it.note_id === noteId && it.checked) {
        if (!keepImages) deleteImageFiles([it.image_path])
        this.items.delete(it.id)
        removed.push(it)
        enqueue({ table: 'items', kind: 'delete', id: it.id, workspace_id: this.workspaceId })
      }
    }
    this.emit()
    return { notes: [], items: removed }
  }

  /** Alle Haken entfernen (wiederkehrende Checklisten), mit „Rückgängig“ */
  uncheckAll(noteId: string) {
    const ids = [...this.items.values()].filter((i) => i.note_id === noteId && i.checked).map((i) => i.id)
    if (ids.length === 0) return
    for (const id of ids) this.updateItem(id, { checked: false })
    offerUndo(ids.length === 1 ? '1 Haken entfernt' : `${ids.length} Haken entfernt`, {
      undo: () => ids.forEach((id) => this.updateItem(id, { checked: true })),
      expire: () => {},
    })
  }

  /** Löschen mit „Rückgängig“-Leiste; Bilder werden erst nach Ablauf entfernt */
  deleteWithUndo(label: string, run: () => Trash) {
    const trash = run()
    if (trash.notes.length + trash.items.length === 0) return
    offerUndo(label, {
      undo: () => this.restore(trash),
      expire: () => this.purge(trash),
    })
  }

  // ------------------------------------------------------------ Abteilungen

  /** Abteilung eines Eintrags manuell setzen und für die Zukunft merken */
  setItemCategory(itemId: string, categoryId: string | null) {
    const item = this.items.get(itemId)
    if (!item) return
    this.updateItem(itemId, { category_id: categoryId, needs_review: false })
    const scope = this.scopeOfNote(item.note_id)
    if (scope === undefined) return
    const key = memKey(scope, item.text)
    if (categoryId && key) {
      const m = this.memory.get(key)
      this.memory.set(key, { key, label: item.text.trim(), category_id: categoryId, uses: m?.uses ?? 0 })
      void supabase
        .from('item_memory')
        .upsert({
          workspace_id: this.workspaceId,
          key,
          category_id: categoryId,
          source: 'manual',
          label: item.text.trim(),
          updated_at: now(),
        })
        .then(({ error }) => error && console.warn('item_memory', error))
    }
  }

  /** Kategorie-Bereich einer Liste (null = Einkauf, Typ-ID, undefined = keine Kategorien) */
  scopeOfNote(noteId: string) {
    return scopeOf(this.notes.get(noteId), [...this.listTypes.values()])
  }

  private inScope(listTypeId: string | null) {
    return [...this.categories.values()].filter((c) => (c.list_type_id ?? null) === listTypeId).sort((a, b) => a.position - b.position)
  }

  createCategory(name: string, listTypeId: string | null = null) {
    const maxPos = Math.max(0, ...this.inScope(listTypeId).map((c) => c.position))
    const cat: Category = { id: crypto.randomUUID(), workspace_id: this.workspaceId, name, position: maxPos + 1 }
    if (listTypeId) cat.list_type_id = listTypeId
    this.categories.set(cat.id, cat)
    enqueue({ table: 'categories', kind: 'upsert', id: cat.id, workspace_id: this.workspaceId, row: cat })
    this.emit()
  }

  updateCategory(id: string, patch: Partial<Category>) {
    const cur = this.categories.get(id)
    if (!cur) return
    const next = { ...cur, ...patch }
    this.categories.set(id, next)
    enqueue({ table: 'categories', kind: 'upsert', id, workspace_id: this.workspaceId, row: next })
    this.emit()
  }

  deleteCategory(id: string) {
    this.categories.delete(id)
    for (const it of this.items.values()) if (it.category_id === id) this.items.set(it.id, { ...it, category_id: null })
    enqueue({ table: 'categories', kind: 'delete', id, workspace_id: this.workspaceId })
    this.emit()
  }

  /** Abteilung um eine Stelle nach oben (-1) oder unten (+1) schieben */
  moveCategory(id: string, dir: -1 | 1) {
    const list = this.inScope(this.categories.get(id)?.list_type_id ?? null)
    const idx = list.findIndex((c) => c.id === id)
    const other = list[idx + dir]
    if (idx < 0 || !other) return
    const a = list[idx].position
    this.updateCategory(id, { position: other.position })
    this.updateCategory(other.id, { position: a })
  }

  // ------------------------------------------------------------ Vorschläge

  /** Abgehakt = gekauft: Häufigkeit und Schreibweise für Vorschläge merken */
  private noteBought(item: Item, scope: string | null) {
    const key = memKey(scope, item.text)
    if (!key) return
    const label = item.text.trim()
    const m = this.memory.get(key)
    const category_id = item.category_id ?? m?.category_id
    if (category_id) this.memory.set(key, { key, label, category_id, uses: (m?.uses ?? 0) + 1 })
    void supabase
      .rpc('note_bought', { p_workspace: this.workspaceId, p_key: key, p_label: label, p_category: item.category_id })
      .then(({ error }) => error && console.warn('note_bought', error.message))
  }

  /** Bisher gekaufte Artikel, die zur Eingabe passen (häufigste zuerst) */
  suggest(query: string, exclude: Set<string>, scope: string | null = null, limit = 4) {
    const q = normalizeKey(query)
    if (q.length < 2) return []
    const prefix = scope ? `${scope}:` : ''
    const bare = (m: Memory) => m.key.slice(prefix.length)
    const label = (m: Memory) => m.label || bare(m).charAt(0).toUpperCase() + bare(m).slice(1)
    return [...this.memory.values()]
      .filter((m) => (scope ? m.key.startsWith(prefix) : !UUID_PREFIX.test(m.key)))
      .filter((m) => bare(m) !== q && !exclude.has(bare(m)) && (bare(m).includes(q) || label(m).toLowerCase().includes(q)))
      .map((m) => ({ ...m, key: bare(m), label: label(m), score: (bare(m).startsWith(q) ? 1000 : 0) + m.uses }))
      .sort((a, b) => b.score - a.score || a.label.localeCompare(b.label))
      .slice(0, limit)
  }

  // ------------------------------------------------------------ Listentypen

  createListType(name: string, icon = '📋') {
    const maxPos = Math.max(0, ...[...this.listTypes.values()].map((t) => t.position))
    const lt: ListType = { id: crypto.randomUUID(), workspace_id: this.workspaceId, name, icon, position: maxPos + 1, ai_sort: true }
    this.listTypes.set(lt.id, lt)
    enqueue({ table: 'list_types', kind: 'upsert', id: lt.id, workspace_id: this.workspaceId, row: lt })
    this.emit()
    return lt.id
  }

  updateListType(id: string, patch: Partial<ListType>) {
    const cur = this.listTypes.get(id)
    if (!cur) return
    const next = { ...cur, ...patch }
    this.listTypes.set(id, next)
    enqueue({ table: 'list_types', kind: 'upsert', id, workspace_id: this.workspaceId, row: next })
    this.emit()
  }

  /** Typ löschen: seine Kategorien fallen weg (Server: Cascade), Listen werden zu Checklisten */
  deleteListType(id: string) {
    this.listTypes.delete(id)
    for (const c of [...this.categories.values()]) if (c.list_type_id === id) this.categories.delete(c.id)
    enqueue({ table: 'list_types', kind: 'delete', id, workspace_id: this.workspaceId })
    this.emit()
  }

  /** Typ einer Liste ändern; bei anderem Kategorie-Bereich werden die Einträge neu einsortiert */
  setNoteType(noteId: string, choice: 'shopping' | 'checklist' | string) {
    const before = this.scopeOfNote(noteId)
    const patch: { kind: NoteKind; list_type_id: string | null } =
      choice === 'shopping' || choice === 'checklist' ? { kind: choice, list_type_id: null } : { kind: 'custom', list_type_id: choice }
    this.updateNote(noteId, patch)
    if (this.scopeOfNote(noteId) === before) return
    for (const it of [...this.items.values()]) {
      if (it.note_id === noteId && (it.category_id || it.needs_review)) this.updateItem(it.id, { category_id: null, needs_review: false })
    }
  }

  // ------------------------------------------------------------------ Läden

  createStore(name: string, categoryOrder: string[]) {
    const maxPos = Math.max(0, ...[...this.stores.values()].map((c) => c.position))
    const st: Store = { id: crypto.randomUUID(), workspace_id: this.workspaceId, name, position: maxPos + 1, category_order: categoryOrder }
    this.stores.set(st.id, st)
    enqueue({ table: 'stores', kind: 'upsert', id: st.id, workspace_id: this.workspaceId, row: st })
    this.emit()
    return st.id
  }

  updateStore(id: string, patch: Partial<Store>) {
    const cur = this.stores.get(id)
    if (!cur) return
    const next = { ...cur, ...patch }
    this.stores.set(id, next)
    enqueue({ table: 'stores', kind: 'upsert', id, workspace_id: this.workspaceId, row: next })
    this.emit()
  }

  deleteStore(id: string) {
    this.stores.delete(id)
    enqueue({ table: 'stores', kind: 'delete', id, workspace_id: this.workspaceId })
    this.emit()
  }

  /** Vom Server (Edge Function) gesetzte Werte lokal übernehmen, ohne Outbox */
  applyServerItemPatch(id: string, patch: Partial<Item>) {
    const cur = this.items.get(id)
    if (!cur || hasPending(id)) return
    this.items.set(id, { ...cur, ...patch })
    this.emit()
  }

  private touchNote(noteId: string) {
    const n = this.notes.get(noteId)
    if (n) this.notes.set(noteId, { ...n, updated_at: now() })
  }
}

const stores = new Map<string, WorkspaceStore>()

export function getStore(workspaceId: string) {
  let s = stores.get(workspaceId)
  if (!s) {
    s = new WorkspaceStore(workspaceId)
    stores.set(workspaceId, s)
  }
  return s
}

export function useWorkspace(workspaceId: string) {
  const store = getStore(workspaceId)
  const snap = useSyncExternalStore(store.subscribe, store.getSnapshot)
  return { store, ...snap }
}
