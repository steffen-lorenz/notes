import { useRef, useState } from 'react'
import { resizeImage, sendToInbox, type InboxResult } from '../lib/ai'
import { forgetNewNote, notify } from '../lib/push'
import { flush, hasPending, useOnline, type WorkspaceStore } from '../lib/sync'
import type { Category, Item, Note } from '../lib/types'
import { Icon, IconButton } from './icons'

const NEW = '__new__'

function noteLabel(n: Note, items: Item[]) {
  if (n.title.trim()) return n.title
  const first = items.filter((i) => i.note_id === n.id && !i.checked && i.text.trim()).slice(0, 3)
  return first.length ? first.map((i) => i.text).join(', ') + ' …' : 'Unbenannte Liste'
}

function defaultTarget(workspaceId: string, notes: Note[]) {
  const active = notes.filter((n) => !n.archived)
  const saved = localStorage.getItem(`inboxTarget:${workspaceId}`)
  if (saved && active.some((n) => n.id === saved)) return saved
  return active.find((n) => n.pinned)?.id ?? active[0]?.id ?? NEW
}

/** Einkaufsinbox: Text, Nachricht, Foto oder Screenshot → KI → Einträge in einer Liste */
export function InboxDialog({
  store,
  notes,
  items,
  categories,
  initialText = '',
  onClose,
  onOpenNote,
}: {
  store: WorkspaceStore
  notes: Note[]
  items: Item[]
  categories: Category[]
  initialText?: string
  onClose: () => void
  onOpenNote: (id: string) => void
}) {
  const online = useOnline()
  const [target, setTarget] = useState(() => defaultTarget(store.workspaceId, notes))
  const [text, setText] = useState(initialText)
  const [image, setImage] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<(InboxResult & { noteId: string }) | null>(null)
  const fileInput = useRef<HTMLInputElement>(null)

  const activeNotes = notes.filter((n) => !n.archived)
  const catName = (id: string | null) => categories.find((c) => c.id === id)?.name ?? 'Noch nicht einsortiert'

  async function pickImage(file: File | undefined) {
    if (!file) return
    setError(null)
    try {
      setImage(await resizeImage(file))
    } catch {
      setError('Das Bild konnte nicht gelesen werden.')
    }
  }

  async function submit() {
    setBusy(true)
    setError(null)
    try {
      let noteId = target
      const created = noteId === NEW
      if (created) {
        noteId = store.createNote({ title: 'Einkaufsliste' })
        forgetNewNote(noteId)
      }
      // Liste muss auf dem Server existieren, bevor die KI Einträge anlegt
      await flush()
      if (hasPending(noteId)) throw new Error('Die Liste ist noch nicht synchronisiert. Bitte gleich nochmal versuchen.')
      localStorage.setItem(`inboxTarget:${store.workspaceId}`, noteId)
      const res = await sendToInbox(store.workspaceId, noteId, text, image)
      setResult({ ...res, noteId })
      if (res.added.length || created)
        notify(
          store.workspaceId,
          created ? 'new_list' : 'added',
          res.added.map((a) => a.text),
          created ? 'Einkaufsliste' : undefined,
        ).catch(() => {})
      setTarget(noteId)
      void store.refresh()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  function reset() {
    setResult(null)
    setText('')
    setImage(null)
  }

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/50 sm:items-center sm:p-4" onClick={onClose}>
      <div
        className="flex h-full w-full flex-col overflow-hidden bg-white shadow-2xl sm:h-auto sm:max-h-[90vh] sm:max-w-lg sm:rounded-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2 border-b border-line px-2 py-2">
          <IconButton name="back" label="Zurück" onClick={onClose} className="sm:hidden" />
          <Icon name="sparkle" className="ml-2 hidden text-accent sm:block" />
          <h2 className="flex-1 text-lg font-medium">Einkaufsinbox</h2>
          <IconButton name="close" label="Schließen" onClick={onClose} className="hidden sm:inline-flex" />
        </div>

        <div className="flex-1 overflow-y-auto p-4">
          {result ? (
            <div>
              <p className="mb-3 text-base">
                {result.added.length > 0 ? (
                  <>
                    <strong>{result.added.length}</strong> Artikel hinzugefügt
                  </>
                ) : (
                  'Keine neuen Artikel gefunden.'
                )}
              </p>
              <ul className="mb-4 divide-y divide-line rounded-md border border-line">
                {result.added.map((a, i) => (
                  <li key={i} className="flex items-center gap-2 px-3 py-2">
                    <span className="flex-1">
                      {a.text}
                      {a.quantity && <span className="ml-2 rounded bg-black/6 px-1.5 py-0.5 text-xs text-ink-2">{a.quantity}</span>}
                    </span>
                    {a.needs_review && (
                      <span className="rounded-full bg-accent-soft px-2 py-0.5 text-xs font-medium text-[#8a5a00]">prüfen</span>
                    )}
                    <span className="text-xs text-ink-3">{catName(a.category_id)}</span>
                  </li>
                ))}
              </ul>
              {result.duplicates.length > 0 && (
                <p className="mb-4 text-sm text-ink-2">
                  Schon auf der Liste:{' '}
                  {result.duplicates.map((d) => (d.quantity ? `${d.existing} (jetzt ${d.quantity})` : d.existing)).join(', ')}
                </p>
              )}
              <div className="flex gap-2">
                <button
                  onClick={() => onOpenNote(result.noteId)}
                  className="flex-1 rounded-md bg-link px-4 py-2.5 font-medium text-white hover:brightness-110"
                >
                  Liste öffnen
                </button>
                <button onClick={reset} className="flex-1 rounded-md border border-line px-4 py-2.5 font-medium hover:bg-[#f1f3f4]">
                  Weitere hinzufügen
                </button>
              </div>
            </div>
          ) : (
            <>
              <label className="mb-3 block">
                <span className="mb-1 block text-sm text-ink-2">Hinzufügen zu</span>
                <select
                  value={target}
                  onChange={(e) => setTarget(e.target.value)}
                  className="w-full rounded-md border border-line bg-white px-3 py-2 focus:border-link"
                >
                  {activeNotes.map((n) => (
                    <option key={n.id} value={n.id}>
                      {noteLabel(n, items)}
                    </option>
                  ))}
                  <option value={NEW}>+ Neue Liste</option>
                </select>
              </label>

              <textarea
                value={text}
                onChange={(e) => setText(e.target.value)}
                rows={6}
                placeholder={
                  'Nachricht, Liste oder Rezept einfügen …\n\nz. B. „Bring bitte noch 2 Liter Milch, Bananen und was fürs Frühstück mit“'
                }
                className="mb-3 w-full resize-y rounded-md border border-line px-3 py-2 focus:border-link"
              />

              {image ? (
                <div className="relative mb-3 inline-block">
                  <img src={image} alt="Ausgewähltes Bild" className="max-h-48 rounded-md border border-line" />
                  <button
                    aria-label="Bild entfernen"
                    onClick={() => setImage(null)}
                    className="absolute right-1 top-1 flex h-8 w-8 items-center justify-center rounded-full bg-black/60 text-white"
                  >
                    <Icon name="close" size={18} />
                  </button>
                </div>
              ) : (
                <button
                  onClick={() => fileInput.current?.click()}
                  className="mb-3 flex w-full items-center justify-center gap-2 rounded-md border border-dashed border-line px-4 py-3 text-ink-2 hover:bg-[#f1f3f4]"
                >
                  <Icon name="camera" size={20} />
                  Foto oder Screenshot
                </button>
              )}
              <input ref={fileInput} type="file" accept="image/*" hidden onChange={(e) => void pickImage(e.target.files?.[0])} />

              {error && <p className="mb-3 rounded-md bg-red-50 p-3 text-sm text-red-800">{error}</p>}
              {!online && <p className="mb-3 text-sm text-ink-2">Offline: Die Inbox braucht eine Internetverbindung.</p>}

              <button
                onClick={() => void submit()}
                disabled={busy || !online || (!text.trim() && !image)}
                className="flex w-full items-center justify-center gap-2 rounded-md bg-link px-4 py-2.5 font-medium text-white hover:brightness-110 disabled:opacity-50"
              >
                <Icon name="sparkle" size={20} />
                {busy ? 'Wird gelesen …' : 'Einsortieren'}
              </button>
              <p className="mt-3 text-xs text-ink-3">
                Die KI liest die Artikel heraus, überspringt was schon auf der Liste steht und ordnet alles einer Abteilung zu. Unsicheres
                wird mit „prüfen“ markiert.
              </p>
            </>
          )}
        </div>
      </div>
    </div>
  )
}
