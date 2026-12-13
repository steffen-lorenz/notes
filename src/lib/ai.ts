import { useEffect, useRef } from 'react'
import { supabase } from './supabase'
import { hasPending, usePendingCount, type WorkspaceStore } from './sync'
import type { Item } from './types'

export { normalizeKey } from './normalize'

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
 * Ordnet neue Einträge ohne Abteilung automatisch zu.
 * Wartet, bis ein Eintrag gespeichert ist und 1,5 s nicht mehr bearbeitet wurde.
 */
export function useAutoCategorize(store: WorkspaceStore, items: Item[], online: boolean) {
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
            i.text.trim().length > 1 &&
            !hasPending(i.id) &&
            now - Date.parse(i.updated_at) > 1500 &&
            now - (attempted.current.get(i.id) ?? 0) > RETRY_AFTER,
        )
        .slice(0, 30)
      if (candidates.length === 0) return
      candidates.forEach((c) => attempted.current.set(c.id, now))
      try {
        const res = await invokeAi<{ categorized: Record<string, string> }>({
          mode: 'categorize',
          workspace_id: store.workspaceId,
          items: candidates.map((c) => ({ id: c.id, text: c.text })),
        })
        for (const [id, category_id] of Object.entries(res.categorized ?? {})) store.applyServerItemPatch(id, { category_id })
      } catch (e) {
        console.warn('Einsortieren fehlgeschlagen:', (e as Error).message)
      }
    }, 2500)
    return () => clearTimeout(timer)
  }, [items, online, pending, store])
}

export type InboxResult = {
  added: { text: string; quantity: string | null; category_id: string | null; needs_review: boolean }[]
  duplicates: { text: string; existing: string }[]
}

export function sendToInbox(workspaceId: string, noteId: string, text: string, image: string | null) {
  return invokeAi<InboxResult>({ mode: 'inbox', workspace_id: workspaceId, note_id: noteId, text, image })
}

/** Bild verkleinern (max. 1600 px), damit Upload und KI-Kosten klein bleiben */
export async function resizeImage(file: File, max = 1600): Promise<string> {
  const bitmap = await createImageBitmap(file)
  const scale = Math.min(1, max / Math.max(bitmap.width, bitmap.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(bitmap.width * scale)
  canvas.height = Math.round(bitmap.height * scale)
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  bitmap.close()
  return canvas.toDataURL('image/jpeg', 0.85)
}
