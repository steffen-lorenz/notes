import { useState } from 'react'
import type { Category, Store } from './types'

/** Abteilungen in der Reihenfolge des Ladens; ohne Laden die Standard-Reihenfolge */
export function orderCategories(categories: Category[], store: Store | null): Category[] {
  if (!store) return categories
  const byId = new Map(categories.map((c) => [c.id, c]))
  const ordered = store.category_order.map((id) => byId.get(id)).filter((c): c is Category => !!c)
  const rest = categories.filter((c) => !store.category_order.includes(c.id))
  return [...ordered, ...rest]
}

/** Abteilung im Laden um eine Stelle verschieben; liefert die neue Reihenfolge */
export function moveInOrder(ordered: Category[], id: string, dir: -1 | 1): string[] {
  const ids = ordered.map((c) => c.id)
  const idx = ids.indexOf(id)
  const j = idx + dir
  if (idx < 0 || j < 0 || j >= ids.length) return ids
  ;[ids[idx], ids[j]] = [ids[j], ids[idx]]
  return ids
}

/** Gewählter Laden je Workspace (gerätespezifisch) */
export function useActiveStore(workspaceId: string, stores: Store[]) {
  const key = `store:${workspaceId}`
  const [id, setId] = useState<string | null>(() => localStorage.getItem(key))
  const store = stores.find((s) => s.id === id) ?? null
  const select = (next: string | null) => {
    if (next) localStorage.setItem(key, next)
    else localStorage.removeItem(key)
    setId(next)
  }
  return [store, select] as const
}
