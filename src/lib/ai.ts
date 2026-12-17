import { useEffect, useRef } from 'react'
import { supabase } from './supabase'
import { hasPending, usePendingCount, type WorkspaceStore } from './sync'
import type { Item } from './types'

export { normalizeKey } from './normalize'
export { resizeImage } from './resize'

async function invokeAi<T>(body: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.functions.invoke('ai', { body })
  if (error) {
    // Fehlermeldung der Function auslesen, falls vorhanden
    const ctx = (error as { context?: Response }).context
    const detail = ctx && typeof ctx.json === 'function' ? await ctx.json().catch(() => null) : null
    throw new Error(detail?.error ?? error.message)
  }
  return data as T
}

const RETRY_AFTER = 5 * 60_000

/**
 * Ordnet neue Einträge ohne Kategorie automatisch zu.
 * Wartet, bis ein Eintrag gespeichert ist und 1,5 s nicht mehr bearbeitet wurde.
 * scopeOf: null = Einkauf, Typ-ID = eigener Listentyp, undefined = nicht einsortieren
 */
export function useAutoCategorize(
  store: WorkspaceStore,
  items: Item[],
  online: boolean,
  scopeOf: (item: Item) => string | null | undefined,
) {
  const attempted = useRef(new Map<string, number>())
  const pending = usePendingCount()

  useEffect(() => {
    if (!online) return
    const timer = setTimeout(async () => {
      const now = Date.now()
      const candidates = items
        .filter(
          (i) =>
            !i.category_id &&
            !i.checked &&
            scopeOf(i) !== undefined &&
            i.text.trim().length > 1 &&
            !hasPending(i.id) &&
            now - Date.parse(i.updated_at) > 1500 &&
            now - (attempted.current.get(i.id) ?? 0) > RETRY_AFTER,
        )
        .slice(0, 30)
      if (candidates.length === 0) return
      candidates.forEach((c) => attempted.current.set(c.id, now))
      // Je Listentyp eine Anfrage (andere Kategorien)
      const byScope = new Map<string | null, Item[]>()
      for (const c of candidates) {
        const s = scopeOf(c) as string | null
        byScope.set(s, [...(byScope.get(s) ?? []), c])
      }
      for (const [scope, group] of byScope) {
        try {
          const res = await invokeAi<{ categorized: Record<string, string> }>({
            mode: 'categorize',
            workspace_id: store.workspaceId,
            ...(scope ? { list_type_id: scope } : {}),
            items: group.map((c) => ({ id: c.id, text: c.text })),
          })
          for (const [id, category_id] of Object.entries(res.categorized ?? {})) store.applyServerItemPatch(id, { category_id })
        } catch (e) {
          console.warn('Einsortieren fehlgeschlagen:', (e as Error).message)
        }
      }
    }, 2500)
    return () => clearTimeout(timer)
  }, [items, online, pending, store, scopeOf])
}

export type InboxResult = {
  added: { text: string; quantity: string | null; category_id: string | null; needs_review: boolean }[]
  duplicates: { text: string; existing: string; quantity: string | null }[]
}

/** KI schlägt Kategorien für einen neuen Listentyp vor */
export async function suggestCategories(name: string) {
  const res = await invokeAi<{ categories: string[] }>({ mode: 'suggest_categories', workspace_id: '-', name })
  return res.categories ?? []
}

export function sendToInbox(workspaceId: string, noteId: string, text: string, image: string | null) {
  return invokeAi<InboxResult>({ mode: 'inbox', workspace_id: workspaceId, note_id: noteId, text, image })
}
