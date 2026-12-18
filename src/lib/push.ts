// Web-Push: Abo je Gerät verwalten und andere Workspace-Mitglieder benachrichtigen.
// Der Versand läuft über die Edge Function "notify" (privater VAPID-Schlüssel nur dort).
import { useSyncExternalStore } from 'react'
import { supabase } from './supabase'

/** Öffentlicher VAPID-Schlüssel (darf im Client stehen) */
const VAPID_PUBLIC_KEY = 'BKSXW9TGbBGtW1X8O47-g_9Lrfn1481N9GPQxblb6ZEccJJ7AsDjxO_aXUznqwcOK4zcGclHKLX3tsia0k3u3kc'

export type PushState = 'unsupported' | 'denied' | 'off' | 'on'

const listeners = new Set<() => void>()
let state: PushState = 'off'

export const pushSupported = () =>
  typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window

async function readState() {
  if (!pushSupported()) state = 'unsupported'
  else if (Notification.permission === 'denied') state = 'denied'
  else {
    const reg = await navigator.serviceWorker.getRegistration()
    const sub = await reg?.pushManager.getSubscription()
    state = sub && Notification.permission === 'granted' ? 'on' : 'off'
  }
  listeners.forEach((l) => l())
}
if (typeof window !== 'undefined') void readState().catch(() => {})

export function usePushState() {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => state,
  )
}

function keyBytes(base64url: string) {
  const b64 = base64url.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (base64url.length % 4)) % 4)
  return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))
}

export async function enablePush() {
  if (!pushSupported()) throw new Error('Dieses Gerät unterstützt keine Benachrichtigungen. Tipp: App zum Startbildschirm hinzufügen.')
  const perm = await Notification.requestPermission()
  if (perm !== 'granted') {
    await readState()
    throw new Error('Benachrichtigungen wurden nicht erlaubt.')
  }
  const reg = await navigator.serviceWorker.ready
  const sub =
    (await reg.pushManager.getSubscription()) ??
    (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(VAPID_PUBLIC_KEY) }))
  const json = sub.toJSON()
  const { error } = await supabase
    .from('push_subscriptions')
    .upsert({ endpoint: sub.endpoint, p256dh: json.keys?.p256dh, auth: json.keys?.auth })
  if (error) throw new Error(error.message)
  await readState()
}

export async function disablePush() {
  const reg = await navigator.serviceWorker.getRegistration()
  const sub = await reg?.pushManager.getSubscription()
  if (sub) {
    await supabase.from('push_subscriptions').delete().eq('endpoint', sub.endpoint)
    await sub.unsubscribe()
  }
  await readState()
}

export type NotifyKind = 'added' | 'shopping' | 'new_list'

/** Andere Mitglieder des Workspace benachrichtigen (best effort) */
export async function notify(workspaceId: string, kind: NotifyKind, items: string[] = [], title?: string) {
  const { error } = await supabase.functions.invoke('notify', { body: { workspace_id: workspaceId, kind, items, title } })
  if (error) throw error
}

// ---------------------------------------------------------------------------
// Neu hinzugefügte Einträge sammeln und gebündelt melden (nach kurzer Ruhepause)
// ---------------------------------------------------------------------------
const QUIET_MS = 60_000
const added = new Map<string, { ws: string; note: string; text: string }>()
/** Auf diesem Gerät neu angelegte Listen: werden als „neue Liste“ gemeldet, sobald sie Inhalt haben */
const newNotes = new Map<string, { ws: string; info: () => { title: string; label: string } | null }>()
let timer: ReturnType<typeof setTimeout> | undefined

function schedule(ms = QUIET_MS) {
  clearTimeout(timer)
  timer = setTimeout(() => void sendAdded(), ms)
}

async function sendAdded() {
  if (!navigator.onLine) return schedule()
  // Neue Listen: eine Meldung mit Titel und Einträgen statt einzelner Artikel-Meldungen
  for (const [noteId, n] of newNotes) {
    const info = n.info()
    if (!info) {
      newNotes.delete(noteId)
      continue
    }
    const texts = [...added.values()].filter((a) => a.note === noteId && a.text.trim()).map((a) => a.text.trim())
    if (!info.title.trim() && texts.length === 0) continue // noch leer → später
    newNotes.delete(noteId)
    for (const [id, a] of added) if (a.note === noteId) added.delete(id)
    try {
      await notify(n.ws, 'new_list', texts, info.title.trim() || info.label)
    } catch (e) {
      console.warn('Benachrichtigung fehlgeschlagen:', (e as Error).message)
    }
  }
  const byWs = new Map<string, string[]>()
  for (const [id, a] of added) {
    if (newNotes.has(a.note)) continue
    if (!a.text.trim()) continue
    byWs.set(a.ws, [...(byWs.get(a.ws) ?? []), a.text.trim()])
    added.delete(id)
  }
  for (const [ws, texts] of byWs) {
    try {
      await notify(ws, 'added', texts)
    } catch (e) {
      console.warn('Benachrichtigung fehlgeschlagen:', (e as Error).message)
    }
  }
}

// App in den Hintergrund → gleich senden (z. B. Liste fertig geschrieben)
if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && (added.size || newNotes.size)) void sendAdded()
  })
}

/** Vom Sync-Store aufgerufen, wenn auf diesem Gerät ein Eintrag entsteht oder sich ändert */
export function trackAdded(ws: string, id: string, text: string, note: string) {
  added.set(id, { ws, note, text })
  schedule()
}

export function trackUpdated(id: string, text: string) {
  const a = added.get(id)
  if (!a) return
  a.text = text
  schedule()
}

export function trackRemoved(id: string) {
  added.delete(id)
}

/** Neue Liste auf diesem Gerät; info() liefert Titel/Typname oder null, wenn sie wieder gelöscht wurde */
export function trackNoteCreated(ws: string, noteId: string, info: () => { title: string; label: string } | null) {
  newNotes.set(noteId, { ws, info })
}

/** Neue Liste wurde schon anders gemeldet (z. B. vom Eingang) */
export function forgetNewNote(noteId: string) {
  newNotes.delete(noteId)
}

/** Titel einer neuen Liste geändert → Ruhepause neu starten */
export function trackNoteUpdated(noteId: string) {
  if (newNotes.has(noteId)) schedule()
}
