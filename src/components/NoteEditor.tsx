import { useEffect, useRef, useState } from 'react'
import { colorBg, noteColors } from '../lib/colors'
import type { WorkspaceStore } from '../lib/sync'
import type { Item, Note } from '../lib/types'
import { Icon, IconButton } from './icons'

export function NoteEditor({ note, items, store, onClose }: { note: Note; items: Item[]; store: WorkspaceStore; onClose: () => void }) {
  const [focusId, setFocusId] = useState<string | null>(null)
  const [showDone, setShowDone] = useState(true)
  const [palette, setPalette] = useState(false)
  const open = items.filter((i) => !i.checked)
  const done = items.filter((i) => i.checked)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  function addAfter(afterId?: string) {
    setFocusId(store.addItem(note.id, '', afterId))
  }

  function removeAndFocusPrev(item: Item) {
    const idx = open.findIndex((i) => i.id === item.id)
    store.deleteItem(item.id)
    setFocusId(open[idx - 1]?.id ?? null)
  }

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/50 sm:items-center sm:p-4" onClick={onClose}>
      <div
        style={{ background: colorBg(note.color) }}
        className="flex h-full w-full flex-col overflow-hidden shadow-2xl sm:h-auto sm:max-h-[85vh] sm:max-w-xl sm:rounded-lg"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Kopf (mobil mit Zurück-Pfeil wie in der Android-App) */}
        <div className="flex items-center gap-1 px-2 pt-2">
          <IconButton name="back" label="Zurück" onClick={onClose} className="sm:hidden" />
          <input
            value={note.title}
            onChange={(e) => store.updateNote(note.id, { title: e.target.value })}
            placeholder="Titel"
            className="min-w-0 flex-1 bg-transparent px-2 py-2 text-[22px] leading-7 placeholder:text-ink-3"
          />
          <IconButton
            name="pin"
            label={note.pinned ? 'Loslösen' : 'Anheften'}
            active={note.pinned}
            onClick={() => store.updateNote(note.id, { pinned: !note.pinned })}
          />
        </div>

        <div className="flex-1 overflow-y-auto px-2 pb-3">
          {open.map((i) => (
            <ItemRow
              key={i.id}
              item={i}
              store={store}
              focus={focusId === i.id}
              onFocused={() => setFocusId(null)}
              onEnter={() => addAfter(i.id)}
              onBackspaceEmpty={() => removeAndFocusPrev(i)}
            />
          ))}
          <button onClick={() => addAfter()} className="flex h-10 w-full items-center gap-3 pl-2 text-left text-ink-2 hover:text-ink">
            <Icon name="add" size={20} />
            <span>Listenelement</span>
          </button>

          {done.length > 0 && (
            <div className="mt-1 border-t border-black/10 pt-1">
              <button onClick={() => setShowDone(!showDone)} className="flex h-10 items-center gap-2 pl-1 text-sm text-ink-2">
                <Icon name={showDone ? 'expand' : 'chevron'} size={20} />
                {done.length} erledigte{done.length === 1 ? 's' : ''} Element{done.length === 1 ? '' : 'e'}
              </button>
              {showDone &&
                done.map((i) => (
                  <ItemRow key={i.id} item={i} store={store} focus={false} onFocused={() => {}} onEnter={() => {}} onBackspaceEmpty={() => store.deleteItem(i.id)} />
                ))}
            </div>
          )}
        </div>

        <div className="relative flex items-center gap-0.5 px-2 py-1.5">
          <IconButton name="palette" label="Hintergrund" size={20} onClick={() => setPalette(!palette)} />
          <IconButton
            name={note.archived ? 'unarchive' : 'archive'}
            label={note.archived ? 'Aus Archiv holen' : 'Archivieren'}
            size={20}
            onClick={() => {
              store.updateNote(note.id, { archived: !note.archived, pinned: false })
              onClose()
            }}
          />
          {done.length > 0 && (
            <IconButton name="sweep" label="Erledigte Elemente löschen" size={20} onClick={() => store.deleteChecked(note.id)} />
          )}
          <IconButton
            name="delete"
            label="Notiz löschen"
            size={20}
            onClick={() => {
              if (confirm('Notiz löschen?')) {
                store.deleteNote(note.id)
                onClose()
              }
            }}
          />
          <span className="ml-auto hidden pr-2 text-xs text-ink-2 sm:inline">
            Bearbeitet {new Date(note.updated_at).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' })}
          </span>
          <button onClick={onClose} className="hidden rounded px-6 py-2 text-sm font-medium hover:bg-black/8 sm:block">
            Schließen
          </button>

          {palette && (
            <div className="absolute bottom-full left-2 mb-1 flex max-w-[calc(100vw-1rem)] flex-wrap gap-1 rounded-lg bg-white p-2 shadow-lg">
              {noteColors.map((c) => (
                <button
                  key={c.id}
                  title={c.label}
                  aria-label={c.label}
                  onClick={() => {
                    store.updateNote(note.id, { color: c.id })
                    setPalette(false)
                  }}
                  style={{ background: c.bg }}
                  className={`h-8 w-8 rounded-full border-2 ${note.color === c.id ? 'border-link' : c.id === 'default' ? 'border-line' : 'border-transparent'} hover:border-ink-2`}
                />
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

function ItemRow({
  item,
  store,
  focus,
  onFocused,
  onEnter,
  onBackspaceEmpty,
}: {
  item: Item
  store: WorkspaceStore
  focus: boolean
  onFocused: () => void
  onEnter: () => void
  onBackspaceEmpty: () => void
}) {
  const ref = useRef<HTMLInputElement>(null)
  // Lokaler Text, damit Echtzeit-Updates nicht in die laufende Eingabe funken
  const [text, setText] = useState(item.text)
  const [editing, setEditing] = useState(false)

  useEffect(() => {
    if (!editing) setText(item.text)
  }, [item.text, editing])

  useEffect(() => {
    if (focus) {
      ref.current?.focus()
      onFocused()
    }
  }, [focus, onFocused])

  return (
    <div className="group flex items-center gap-1 rounded focus-within:shadow-[inset_0_-1px_0_rgba(0,0,0,.15),inset_0_1px_0_rgba(0,0,0,.15)]">
      <button
        aria-label={item.checked ? 'Abhaken aufheben' : 'Abhaken'}
        onClick={() => store.updateItem(item.id, { checked: !item.checked })}
        className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-ink-2 hover:bg-black/8"
      >
        <Icon name={item.checked ? 'boxChecked' : 'boxEmpty'} size={20} />
      </button>
      <input
        ref={ref}
        value={text}
        onFocus={() => setEditing(true)}
        onBlur={() => setEditing(false)}
        onChange={(e) => {
          setText(e.target.value)
          store.updateItem(item.id, { text: e.target.value })
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault()
            onEnter()
          } else if (e.key === 'Backspace' && text === '') {
            e.preventDefault()
            onBackspaceEmpty()
          }
        }}
        className={`min-w-0 flex-1 bg-transparent py-2 ${item.checked ? 'text-ink-2 line-through' : ''}`}
      />
      <IconButton
        name="close"
        label="Element löschen"
        size={18}
        className="opacity-0 group-focus-within:opacity-100 group-hover:opacity-100"
        onClick={() => store.deleteItem(item.id)}
      />
    </div>
  )
}
