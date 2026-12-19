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

export type NotifyKind = 'added' | 'shopping' | 'new_list' | 'test'

export type PushDevice = { name: string; thisDevice: boolean; ok: boolean; status?: number; error?: string }

/** Andere Mitglieder des Workspace benachrichtigen (best effort) */
export async function notify(workspaceId: string, kind: NotifyKind, items: string[] = [], title?: string, endpoint?: string) {
  const { data } = await supabase.auth.getSession()
  const token = data.session?.access_token
  if (!token) throw new Error('Nicht angemeldet')
  // keepalive: Anfrage läuft weiter, auch wenn die App gerade in den Hintergrund geht
  const res = await fetch(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/notify`, {
    method: 'POST',
    keepalive: true,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      apikey: import.meta.env.VITE_SUPABASE_ANON_KEY,
    },
    body: JSON.stringify({ workspace_id: workspaceId, kind, items, title, endpoint }),
  })
  const body = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(body.error || `Fehler ${res.status}`)
  return body as { sent: number; devices?: PushDevice[] }
}

/** Test: an alle Geräte im Workspace (auch dieses) senden und Ergebnis je Gerät liefern */
export async function testPush(workspaceId: string) {
  const reg = await navigator.serviceWorker.getRegistration()
  const sub = await reg?.pushManager.getSubscription()
  const res = await notify(workspaceId, 'test', [], undefined, sub?.endpoint)
  const devices = res.devices ?? []
  return { devices, thisRegistered: !!sub && devices.some((d) => d.thisDevice), thisSubscribed: !!sub }
}

// ---------------------------------------------------------------------------
// Neu hinzugefügte Einträge sammeln und gebündelt melden (nach kurzer Ruhepause)
// ---------------------------------------------------------------------------
const QUIET_MS = 60_000
const added = new Map<string, { ws: string; note: string; text: string; name: () => string }>()
/** Auf diesem Gerät neu angelegte Listen: werden als „neue Liste“ gemeldet, sobald sie Inhalt haben */
const newNotes = new Map<string, { ws: string; name: () => string | null }>()
let timer: ReturnType<typeof setTimeout> | undefined

function schedule(ms = QUIET_MS) {
  clearTimeout(timer)
  timer = setTimeout(() => void sendAdded(), ms)
}

async function sendAdded() {
  if (!navigator.onLine) return schedule()
  // Neue Listen: eine Meldung mit Titel und Einträgen statt einzelner Artikel-Meldungen
  for (const [noteId, n] of newNotes) {
    const name = n.name()
    if (name === null) {
      newNotes.delete(noteId)
      continue
    }
    const texts = [...added.values()].filter((a) => a.note === noteId && a.text.trim()).map((a) => a.text.trim())
    if (texts.length === 0 && !hasTitle(noteId)) continue // noch leer → später
    newNotes.delete(noteId)
    titled.delete(noteId)
    for (const [id, a] of added) if (a.note === noteId) added.delete(id)
    try {
      await notify(n.ws, 'new_list', texts, name)
    } catch (e) {
      console.warn('Benachrichtigung fehlgeschlagen:', (e as Error).message)
    }
  }
  // Pro Liste eine Meldung: „Liste“ – wer hat wie viele Einträge ergänzt
  const byNote = new Map<string, { ws: string; name: string; texts: string[] }>()
  for (const [id, a] of added) {
    if (newNotes.has(a.note)) continue
    if (!a.text.trim()) continue
    const g = byNote.get(a.note) ?? { ws: a.ws, name: a.name(), texts: [] }
    g.texts.push(a.text.trim())
    byNote.set(a.note, g)
    added.delete(id)
  }
  for (const { ws, name, texts } of byNote.values()) {
    try {
      await notify(ws, 'added', texts, name)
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
export function trackAdded(ws: string, id: string, text: string, note: string, name: () => string) {
  added.set(id, { ws, note, text, name })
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

/** Neue Liste auf diesem Gerät; name() liefert Titel/Typname oder null, wenn sie wieder gelöscht wurde */
export function trackNoteCreated(ws: string, noteId: string, name: () => string | null) {
  newNotes.set(noteId, { ws, name })
}

/** Titel geändert, seit die Liste angelegt wurde? (dann darf sie auch ohne Einträge gemeldet werden) */
const titled = new Set<string>()
function hasTitle(noteId: string) {
  return titled.has(noteId)
}

/** Neue Liste wurde schon anders gemeldet (z. B. vom Eingang) */
export function forgetNewNote(noteId: string) {
  newNotes.delete(noteId)
  titled.delete(noteId)
}

/** Titel einer neuen Liste geändert → Ruhepause neu starten */
export function trackNoteUpdated(noteId: string) {
  if (!newNotes.has(noteId)) return
  titled.add(noteId)
  schedule()
}
