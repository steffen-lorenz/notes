// Bilder an Einträgen: privat im Supabase Storage, lokal in IndexedDB gecacht,
// damit sie im Laden auch ohne Empfang angezeigt werden.
import { del, get, set } from 'idb-keyval'
import { useEffect, useState } from 'react'
import { resizeImage } from './resize'
import { supabase } from './supabase'
import type { Item } from './types'

const BUCKET = 'item-images'
const urls = new Map<string, string>() // Pfad → Object-URL (pro Sitzung)
const loading = new Map<string, Promise<string | null>>()

const cacheKey = (path: string) => `img:${path}`

async function dataUrlToBlob(dataUrl: string) {
  return (await fetch(dataUrl)).blob()
}

/** Bild als Object-URL: erst Speicher, dann IndexedDB, dann Download */
export function loadImage(path: string): Promise<string | null> {
  const cached = urls.get(path)
  if (cached) return Promise.resolve(cached)
  let p = loading.get(path)
  if (!p) {
    p = (async () => {
      let blob = await get<Blob>(cacheKey(path))
      if (!blob) {
        if (!navigator.onLine) return null
        const { data, error } = await supabase.storage.from(BUCKET).download(path)
        if (error || !data) return null
        blob = data
        await set(cacheKey(path), blob)
      }
      const url = URL.createObjectURL(blob)
      urls.set(path, url)
      return url
    })().finally(() => loading.delete(path))
    loading.set(path, p)
  }
  return p
}

export function useItemImage(path: string | null | undefined) {
  const [state, setState] = useState<{ path: string; url: string | null } | null>(null)
  useEffect(() => {
    if (!path) return
    let alive = true
    void loadImage(path).then((url) => alive && setState({ path, url }))
    return () => {
      alive = false
    }
  }, [path])
  if (!path) return null
  return state?.path === path ? state.url : (urls.get(path) ?? null)
}

/** Bild verkleinern, hochladen und am Eintrag speichern. Gibt den neuen Pfad zurück. */
export async function uploadItemImage(item: Item, file: File) {
  if (!navigator.onLine) throw new Error('Zum Hinzufügen eines Bildes brauchst du Internet.')
  const dataUrl = await resizeImage(file, 1280)
  const blob = await dataUrlToBlob(dataUrl)
  const path = `${item.workspace_id}/${item.id}/${crypto.randomUUID()}.jpg`
  const { error } = await supabase.storage.from(BUCKET).upload(path, blob, { contentType: 'image/jpeg', cacheControl: '31536000' })
  if (error) throw new Error(`Hochladen fehlgeschlagen: ${error.message}`)
  await set(cacheKey(path), blob)
  urls.set(path, URL.createObjectURL(blob))
  return path
}

/** Dateien im Storage und lokalen Cache entfernen (best effort) */
export function deleteImageFiles(paths: (string | null | undefined)[]) {
  const list = paths.filter((p): p is string => !!p)
  if (list.length === 0) return
  for (const p of list) {
    void del(cacheKey(p))
    const u = urls.get(p)
    if (u) URL.revokeObjectURL(u)
    urls.delete(p)
  }
  void supabase.storage
    .from(BUCKET)
    .remove(list)
    .then(({ error }) => error && console.warn('Bild löschen fehlgeschlagen', error))
}

/** Bilder offener Einträge vorab laden, damit sie im Laden offline da sind */
export async function prefetchImages(items: Item[]) {
  if (!navigator.onLine) return
  for (const it of items) {
    if (it.image_path && !it.checked && !urls.has(it.image_path)) await loadImage(it.image_path)
  }
}
