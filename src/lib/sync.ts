// Offline-first Store pro Workspace:
// - Änderungen werden sofort lokal angewendet (optimistisch) und in eine Outbox gelegt.
// - Die Outbox wird in IndexedDB gespeichert und an Supabase geschickt, sobald online.
// - Realtime-Events anderer Geräte werden eingespielt, außer für Zeilen mit
//   noch ausstehenden lokalen Änderungen (lokal gewinnt, bis gesendet).
import type { RealtimeChannel } from '@supabase/supabase-js'
import { get, set } from 'idb-keyval'
import { useSyncExternalStore } from 'react'
import { supabase } from './supabase'
import type { Item, Note } from './types'

type Table = 'notes' | 'items'
type Row = Note | Item
type Op = { table: Table; kind: 'upsert' | 'delete'; id: string; workspace_id: string; row?: Row }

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

function hasPending(id: string) {
  return outbox.some((o) => o.id === id)
}

function enqueue(op: Op) {
  if (op.kind === 'upsert') {
    const existing = outbox.find((o) => o.id === op.id && o.kind === 'upsert')
    if (existing) existing.row = op.row
    else outbox.push(op)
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
          ? await supabase.from(op.table).upsert(stripTimestamps(sentRow!))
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

function stripTimestamps(row: Row): Record<string, unknown> {
  const { created_at: _c, updated_at: _u, ...rest } = row
  return rest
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
export type Snapshot = { notes: Note[]; items: Item[]; ready: boolean }

const now = () => new Date().toISOString()

export class WorkspaceStore {
  private notes = new Map<string, Note>()
  private items = new Map<string, Item>()
  private listeners = new Set<() => void>()
  private snapshot: Snapshot = { notes: [], items: [], ready: false }
  private channel: RealtimeChannel | null = null
  private cacheTimer: ReturnType<typeof setTimeout> | undefined
  private refs = 0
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
      ready: true,
    }
    this.listeners.forEach((l) => l())
    clearTimeout(this.cacheTimer)
    this.cacheTimer = setTimeout(() => {
      void set(`ws:${this.workspaceId}`, { notes: [...this.notes.values()], items: [...this.items.values()] })
    }, 500)
  }

  private async start() {
    await loadOutbox()
    const cached = await get<{ notes: Note[]; items: Item[] }>(`ws:${this.workspaceId}`)
    if (cached) {
      cached.notes.forEach((n) => this.notes.set(n.id, n))
      cached.items.forEach((i) => this.items.set(i.id, i))
    }
    // Sofort aus dem Cache anzeigen; der Server-Abgleich kann dauern (supabase-js wiederholt Netzwerkfehler)
    this.emit()

    this.channel = supabase
      .channel(`ws-${this.workspaceId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'notes', filter: `workspace_id=eq.${this.workspaceId}` }, (p) =>
        this.applyRemote('notes', p.eventType, (p.new ?? p.old) as Row, p.old as Partial<Row>),
      )
      .on('postgres_changes', { event: '*', schema: 'public', table: 'items', filter: `workspace_id=eq.${this.workspaceId}` }, (p) =>
        this.applyRemote('items', p.eventType, (p.new ?? p.old) as Row, p.old as Partial<Row>),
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
    window.removeEventListener('online', this.refresh)
    if (this.channel) void supabase.removeChannel(this.channel)
    this.channel = null
  }

  refresh = async () => {
    const [n, i] = await Promise.all([
      supabase.from('notes').select('*').eq('workspace_id', this.workspaceId),
      supabase.from('items').select('*').eq('workspace_id', this.workspaceId),
    ]).catch(() => [{ error: true, data: null }, { error: true, data: null }] as const)
    if (n.error || i.error) {
      this.emit()
      return
    }
    const notes = new Map((n.data as Note[]).map((r) => [r.id, r]))
    const items = new Map((i.data as Item[]).map((r) => [r.id, r]))
    // Ausstehende lokale Änderungen oben drauf legen
    for (const op of outbox) {
      if (op.workspace_id !== this.workspaceId) continue
      const map = (op.table === 'notes' ? notes : items) as Map<string, Row>
      if (op.kind === 'delete') map.delete(op.id)
      else map.set(op.id, op.row!)
    }
    this.notes = notes
    this.items = items
    this.emit()
  }

  private applyRemote(table: Table, event: string, row: Row, old: Partial<Row>) {
    const id = row?.id ?? old?.id
    if (!id || hasPending(id)) return
    const map = (table === 'notes' ? this.notes : this.items) as Map<string, Row>
    if (event === 'DELETE') {
      map.delete(id)
      if (table === 'notes') for (const it of [...this.items.values()]) if (it.note_id === id) this.items.delete(it.id)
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
      position: maxPos + 1,
      created_at: now(),
      updated_at: now(),
      ...rest,
    }
    this.notes.set(note.id, note)
    enqueue({ table: 'notes', kind: 'upsert', id: note.id, workspace_id: this.workspaceId, row: note })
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
    this.emit()
  }

  deleteNote(id: string) {
    this.notes.delete(id)
    for (const it of [...this.items.values()]) if (it.note_id === id) this.items.delete(it.id)
    enqueue({ table: 'notes', kind: 'delete', id, workspace_id: this.workspaceId })
    this.emit()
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

  private insertItem(noteId: string, text: string, position: number, emit: boolean) {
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
      created_at: now(),
      updated_at: now(),
    }
    this.items.set(item.id, item)
    enqueue({ table: 'items', kind: 'upsert', id: item.id, workspace_id: this.workspaceId, row: item })
    if (emit) this.emit()
    return item.id
  }

  updateItem(id: string, patch: Partial<Item>) {
    const cur = this.items.get(id)
    if (!cur) return
    const next = { ...cur, ...patch, updated_at: now() }
    this.items.set(id, next)
    enqueue({ table: 'items', kind: 'upsert', id, workspace_id: this.workspaceId, row: next })
    this.emit()
  }

  deleteItem(id: string) {
    this.items.delete(id)
    enqueue({ table: 'items', kind: 'delete', id, workspace_id: this.workspaceId })
    this.emit()
  }

  deleteChecked(noteId: string) {
    for (const it of [...this.items.values()]) {
      if (it.note_id === noteId && it.checked) {
        this.items.delete(it.id)
        enqueue({ table: 'items', kind: 'delete', id: it.id, workspace_id: this.workspaceId })
      }
    }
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
