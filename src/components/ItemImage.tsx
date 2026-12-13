import { useRef, useState } from 'react'
import { deleteImageFiles, uploadItemImage, useItemImage } from '../lib/images'
import type { WorkspaceStore } from '../lib/sync'
import type { Item } from '../lib/types'
import { Icon } from './icons'

/** Vorschaubild bzw. Kamera-Knopf an einem Eintrag, inkl. Vollbild-Ansicht */
export function ItemImage({ item, store }: { item: Item; store: WorkspaceStore }) {
  const fileInput = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const [viewer, setViewer] = useState(false)
  const url = useItemImage(item.image_path)

  async function pick(file: File | undefined) {
    if (!file) return
    setBusy(true)
    try {
      const old = item.image_path
      const path = await uploadItemImage(item, file)
      store.updateItem(item.id, { image_path: path })
      if (old) deleteImageFiles([old])
      setViewer(false)
    } catch (e) {
      alert((e as Error).message)
    } finally {
      setBusy(false)
      if (fileInput.current) fileInput.current.value = ''
    }
  }

  function remove() {
    if (!confirm('Bild entfernen?')) return
    deleteImageFiles([item.image_path])
    store.updateItem(item.id, { image_path: null })
    setViewer(false)
  }

  const input = <input ref={fileInput} type="file" accept="image/*" hidden onChange={(e) => void pick(e.target.files?.[0])} />

  if (!item.image_path) {
    return (
      <>
        <button
          title="Bild hinzufügen"
          aria-label="Bild hinzufügen"
          disabled={busy}
          onClick={() => fileInput.current?.click()}
          className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-ink-3 hover:bg-black/8 hover:text-ink-2 ${
            busy ? 'animate-pulse opacity-100' : 'opacity-0 group-focus-within:opacity-100 group-hover:opacity-100'
          }`}
        >
          <Icon name="camera" size={18} />
        </button>
        {input}
      </>
    )
  }

  return (
    <>
      <button
        title="Bild ansehen"
        aria-label="Bild ansehen"
        onClick={() => setViewer(true)}
        className="ml-1 h-9 w-9 shrink-0 overflow-hidden rounded-md border border-black/10 bg-black/5"
      >
        {url ? <img src={url} alt="" className="h-full w-full object-cover" /> : <Icon name="camera" size={16} className="m-auto text-ink-3" />}
      </button>
      {input}
      {viewer && (
        <div className="fixed inset-0 z-[60] flex flex-col bg-black/95" onClick={() => setViewer(false)}>
          <div className="flex items-center gap-2 p-2 text-white" onClick={(e) => e.stopPropagation()}>
            <button aria-label="Schließen" onClick={() => setViewer(false)} className="flex h-10 w-10 items-center justify-center rounded-full hover:bg-white/10">
              <Icon name="back" />
            </button>
            <span className="min-w-0 flex-1 truncate text-lg">{item.text}</span>
            <button onClick={() => fileInput.current?.click()} disabled={busy} className="rounded px-3 py-2 text-sm hover:bg-white/10">
              {busy ? 'Lädt …' : 'Ersetzen'}
            </button>
            <button onClick={remove} className="rounded px-3 py-2 text-sm hover:bg-white/10">
              Entfernen
            </button>
          </div>
          <div className="flex min-h-0 flex-1 items-center justify-center p-2">
            {url ? (
              <img src={url} alt={item.text} className="max-h-full max-w-full object-contain" onClick={(e) => e.stopPropagation()} />
            ) : (
              <p className="text-white/70">Bild ist offline nicht verfügbar.</p>
            )}
          </div>
        </div>
      )}
    </>
  )
}
