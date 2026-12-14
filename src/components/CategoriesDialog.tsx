import { useState } from 'react'
import { moveInOrder, orderCategories, useActiveStore } from '../lib/stores'
import type { WorkspaceStore } from '../lib/sync'
import type { Category, Store } from '../lib/types'
import { IconButton } from './icons'

/** Abteilungen in der Reihenfolge eurer Gänge im Laden – optional je Laden */
export function CategoriesDialog({
  categories,
  stores,
  store,
  onClose,
}: {
  categories: Category[]
  stores: Store[]
  store: WorkspaceStore
  onClose: () => void
}) {
  const [newName, setNewName] = useState('')
  const [shop, setShop] = useActiveStore(store.workspaceId, stores)
  const ordered = orderCategories(categories, shop)

  function move(id: string, dir: -1 | 1) {
    if (shop) store.updateStore(shop.id, { category_order: moveInOrder(ordered, id, dir) })
    else store.moveCategory(id, dir)
  }

  function newShop() {
    const name = prompt('Name des Ladens, z. B. „Rewe“ oder „Aldi“')?.trim()
    // Startet mit der aktuell angezeigten Reihenfolge
    if (name)
      setShop(
        store.createStore(
          name,
          ordered.map((c) => c.id),
        ),
      )
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={onClose}>
      <div className="flex max-h-[90vh] w-full max-w-md flex-col rounded-xl bg-white p-5 shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="mb-1 flex items-center justify-between">
          <h2 className="text-lg font-medium">Abteilungen</h2>
          <IconButton name="close" label="Schließen" onClick={onClose} />
        </div>
        <p className="mb-3 text-sm text-ink-2">
          Sortiere sie so, wie ihr durch den Laden lauft. Für jeden Laden könnt ihr eine eigene Reihenfolge anlegen.
        </p>

        <div className="mb-3 flex items-center gap-1">
          <label className="text-sm text-ink-2" htmlFor="shop">
            Laden
          </label>
          <select
            id="shop"
            value={shop?.id ?? ''}
            onChange={(e) => (e.target.value === '+' ? newShop() : setShop(e.target.value || null))}
            className="min-w-0 flex-1 rounded-md border border-line bg-white px-2 py-2"
          >
            <option value="">Standard</option>
            {stores.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
            <option value="+">+ Neuer Laden …</option>
          </select>
          {shop && (
            <>
              <IconButton
                name="edit"
                label="Laden umbenennen"
                size={18}
                onClick={() => {
                  const name = prompt('Neuer Name', shop.name)?.trim()
                  if (name) store.updateStore(shop.id, { name })
                }}
              />
              <IconButton
                name="delete"
                label="Laden löschen"
                size={18}
                onClick={() => {
                  if (confirm(`Laden „${shop.name}“ löschen?`)) {
                    store.deleteStore(shop.id)
                    setShop(null)
                  }
                }}
              />
            </>
          )}
        </div>

        <ul className="-mx-2 flex-1 overflow-y-auto">
          {ordered.map((c, idx) => (
            <li key={c.id} className="flex items-center gap-1 px-2">
              <span className="w-6 shrink-0 text-right text-sm text-ink-3">{idx + 1}</span>
              <input
                defaultValue={c.name}
                onBlur={(e) => {
                  const v = e.target.value.trim()
                  if (v && v !== c.name) store.updateCategory(c.id, { name: v })
                  else e.target.value = c.name
                }}
                className="min-w-0 flex-1 rounded px-2 py-2 hover:bg-[#f1f3f4] focus:bg-[#f1f3f4]"
              />
              <IconButton name="up" label="Nach oben" size={18} onClick={() => move(c.id, -1)} className={idx === 0 ? 'invisible' : ''} />
              <IconButton
                name="down"
                label="Nach unten"
                size={18}
                onClick={() => move(c.id, 1)}
                className={idx === ordered.length - 1 ? 'invisible' : ''}
              />
              <IconButton
                name="delete"
                label="Abteilung löschen"
                size={18}
                onClick={() => confirm(`„${c.name}“ löschen? Einträge darin werden neu einsortiert.`) && store.deleteCategory(c.id)}
              />
            </li>
          ))}
        </ul>

        <form
          className="mt-3 flex gap-2"
          onSubmit={(e) => {
            e.preventDefault()
            if (newName.trim()) store.createCategory(newName.trim())
            setNewName('')
          }}
        >
          <input
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder="Neue Abteilung, z. B. Bio-Regal"
            className="min-w-0 flex-1 rounded-md border border-line px-3 py-2 focus:border-link"
          />
          <button className="rounded-md bg-link px-4 py-2 font-medium text-white hover:brightness-110">Hinzufügen</button>
        </form>
      </div>
    </div>
  )
}
