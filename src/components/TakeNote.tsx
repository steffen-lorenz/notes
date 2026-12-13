import { useEffect, useRef, useState } from 'react'
import type { WorkspaceStore } from '../lib/sync'
import { Icon } from './icons'

/** „Liste erstellen …“-Leiste oben, wie in Keep */
export function TakeNote({ store }: { store: WorkspaceStore }) {
  const [expanded, setExpanded] = useState(false)
  const [title, setTitle] = useState('')
  const [rows, setRows] = useState<string[]>([])
  const [focusIdx, setFocusIdx] = useState<number | null>(null)
  const box = useRef<HTMLDivElement>(null)
  const inputs = useRef<(HTMLInputElement | null)[]>([])
  const newRow = useRef<HTMLInputElement>(null)

  function commit() {
    const items = rows.map((r) => r.trim()).filter(Boolean)
    if (title.trim() || items.length) store.createNote({ title: title.trim(), items })
    setTitle('')
    setRows([])
    setExpanded(false)
  }

  // Klick außerhalb speichert und klappt zu
  useEffect(() => {
    if (!expanded) return
    const onDown = (e: PointerEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) commit()
    }
    document.addEventListener('pointerdown', onDown)
    return () => document.removeEventListener('pointerdown', onDown)
  })

  useEffect(() => {
    if (focusIdx !== null) {
      inputs.current[focusIdx]?.focus()
      setFocusIdx(null)
    }
  }, [focusIdx])

  if (!expanded) {
    return (
      <button
        onClick={() => {
          setExpanded(true)
          setTimeout(() => newRow.current?.focus())
        }}
        className="mx-auto mb-6 flex w-full max-w-xl items-center gap-3 rounded-lg border border-line bg-white px-4 py-3 text-left text-ink-2 shadow-[0_1px_2px_rgba(60,64,67,.3),0_2px_6px_2px_rgba(60,64,67,.15)]"
      >
        <span className="flex-1 font-medium">Liste erstellen …</span>
        <Icon name="boxChecked" className="text-ink-2" />
      </button>
    )
  }

  return (
    <div
      ref={box}
      className="mx-auto mb-6 w-full max-w-xl rounded-lg border border-line bg-white shadow-[0_1px_2px_rgba(60,64,67,.3),0_2px_6px_2px_rgba(60,64,67,.15)]"
    >
      <input
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        placeholder="Titel"
        className="w-full bg-transparent px-4 pb-1 pt-3 font-medium placeholder:text-ink-3"
      />
      <div className="px-2">
        {rows.map((r, idx) => (
          <div key={idx} className="flex items-center gap-1">
            <span className="flex h-9 w-9 items-center justify-center text-ink-3">
              <Icon name="boxEmpty" size={20} />
            </span>
            <input
              ref={(el) => {
                inputs.current[idx] = el
              }}
              value={r}
              onChange={(e) => setRows(rows.map((x, j) => (j === idx ? e.target.value : x)))}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault()
                  setRows([...rows.slice(0, idx + 1), '', ...rows.slice(idx + 1)])
                  setFocusIdx(idx + 1)
                } else if (e.key === 'Backspace' && r === '') {
                  e.preventDefault()
                  setRows(rows.filter((_, j) => j !== idx))
                  if (idx > 0) setFocusIdx(idx - 1)
                  else newRow.current?.focus()
                }
              }}
              className="min-w-0 flex-1 bg-transparent py-2"
            />
          </div>
        ))}
        <div className="flex items-center gap-1">
          <span className="flex h-9 w-9 items-center justify-center text-ink-3">
            <Icon name="add" size={20} />
          </span>
          <input
            ref={newRow}
            value=""
            placeholder="Listenelement"
            onChange={(e) => {
              setRows([...rows, e.target.value])
              setFocusIdx(rows.length)
            }}
            className="min-w-0 flex-1 bg-transparent py-2 placeholder:text-ink-2"
          />
        </div>
      </div>
      <div className="flex justify-end px-2 pb-2">
        <button onClick={commit} className="rounded px-6 py-2 text-sm font-medium hover:bg-black/8">
          Schließen
        </button>
      </div>
    </div>
  )
}
