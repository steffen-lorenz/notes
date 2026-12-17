import { useSyncExternalStore } from 'react'

/** Wie lange „Rückgängig“ angeboten wird */
export const UNDO_MS = 8000

type Pending = { id: number; label: string; undo: () => void; expire: () => void; timer: ReturnType<typeof setTimeout> }

let current: Pending | null = null
let seq = 0
const listeners = new Set<() => void>()
const notify = () => listeners.forEach((l) => l())

/** Zeigt die Leiste „… gelöscht · Rückgängig“; eine vorherige wird damit endgültig */
export function offerUndo(label: string, { undo, expire }: { undo: () => void; expire: () => void }) {
  dismissUndo()
  current = { id: ++seq, label, undo, expire, timer: setTimeout(dismissUndo, UNDO_MS) }
  notify()
}

/** Leiste schließen, Löschen bleibt bestehen */
export function dismissUndo() {
  if (!current) return
  const c = current
  current = null
  clearTimeout(c.timer)
  c.expire()
  notify()
}

export function undoNow() {
  if (!current) return
  const c = current
  current = null
  clearTimeout(c.timer)
  c.undo()
  notify()
}

export function useUndo() {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => current,
  )
}
