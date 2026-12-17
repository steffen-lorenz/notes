import { useEffect, useRef, useState } from 'react'
import { suggestCategories } from '../lib/ai'
import { moveInOrder, orderCategories, useActiveStore } from '../lib/stores'
import type { WorkspaceStore } from '../lib/sync'
import { categoriesIn, type Category, type ListType, type Store } from '../lib/types'
import { IconButton } from './icons'

/**
 * Listentypen & Kategorien.
 * Einkauf (eingebaut): Supermarkt-Abteilungen, optional mit eigener Reihenfolge je Laden.
 * Eigene Typen (z. B. Packliste): Name, Symbol, eigene Kategorien, KI-Einsortierung an/aus.
 */
export function CategoriesDialog({
  categories: allCategories,
  listTypes,
  stores,
  store,
  initialType = null,
  onTypeCreated,
  onClose,
}: {
  categories: Category[]
  listTypes: ListType[]
  stores: Store[]
  store: WorkspaceStore
  /** null = Einkauf, Typ-ID, 'new' = gleich einen neuen Typ anlegen */
  initialType?: string | null
  onTypeCreated?: (id: string) => void
  onClose: () => void
}) {
  const [sel, setSel] = useState<string | null>(initialType === 'new' ? null : initialType)
  const [creating, setCreating] = useState(initialType === 'new')
  const [shop, setShop] = useActiveStore(store.workspaceId, stores)
  const listType = listTypes.find((t) => t.id === sel) ?? null
  const scope = listType ? listType.id : null
  const scoped = categoriesIn(allCategories, scope)
  const ordered = listType ? scoped : orderCategories(scoped, shop)

  // Gelöschter oder (noch) unbekannter Typ → zurück zu Einkauf
  useEffect(() => {
    if (sel && !listType) setSel(null)
  }, [sel, listType])

  function move(id: string, dir: -1 | 1) {
    if (!listType && shop) store.updateStore(shop.id, { category_order: moveInOrder(ordered, id, dir) })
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

  const word = listType ? 'Kategorie' : 'Abteilung'

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/40 p-4" onClick={onClose}>
      <div className="flex max-h-[90vh] w-full max-w-md flex-col rounded-xl bg-white p-5 shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-lg font-medium">Listentypen & Kategorien</h2>
          <IconButton name="close" label="Schließen" onClick={onClose} />
        </div>

        {creating ? (
          <NewTypeForm
            store={store}
            onCancel={() => setCreating(false)}
            onCreated={(id) => {
              setSel(id)
              setCreating(false)
              onTypeCreated?.(id)
            }}
          />
        ) : (
          <>
            <div className="mb-3 flex items-center gap-2">
              <label className="text-sm text-ink-2" htmlFor="listtype">
                Typ
              </label>
              <select
                id="listtype"
                value={sel ?? ''}
                onChange={(e) => (e.target.value === '+' ? setCreating(true) : setSel(e.target.value || null))}
                className="min-w-0 flex-1 rounded-md border border-line bg-white px-2 py-2"
              >
                <option value="">🛒 Einkauf</option>
                {listTypes.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.icon} {t.name}
                  </option>
                ))}
                <option value="+">+ Neuer Listentyp …</option>
              </select>
            </div>

            {listType ? (
              <TypeSettings key={listType.id} listType={listType} store={store} onDeleted={() => setSel(null)} />
            ) : (
              <>
                <p className="mb-3 text-sm text-ink-2">
                  Sortiere die Abteilungen so, wie ihr durch den Laden lauft. Für jeden Laden könnt ihr eine eigene Reihenfolge anlegen.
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
              </>
            )}

            <ul className="-mx-2 min-h-0 flex-1 overflow-y-auto">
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
                  <IconButton
                    name="up"
                    label="Nach oben"
                    size={18}
                    onClick={() => move(c.id, -1)}
                    className={idx === 0 ? 'invisible' : ''}
                  />
                  <IconButton
                    name="down"
                    label="Nach unten"
                    size={18}
                    onClick={() => move(c.id, 1)}
                    className={idx === ordered.length - 1 ? 'invisible' : ''}
                  />
                  <IconButton
                    name="delete"
                    label={`${word} löschen`}
                    size={18}
                    onClick={() => confirm(`„${c.name}“ löschen? Einträge darin werden neu einsortiert.`) && store.deleteCategory(c.id)}
                  />
                </li>
              ))}
              {listType && ordered.length === 0 && <SuggestButton listType={listType} store={store} />}
            </ul>

            <AddCategory
              store={store}
              listTypeId={scope}
              placeholder={listType ? 'Neue Kategorie, z. B. Kleidung' : 'Neue Abteilung, z. B. Bio-Regal'}
            />
          </>
        )}
      </div>
    </div>
  )
}

function AddCategory({ store, listTypeId, placeholder }: { store: WorkspaceStore; listTypeId: string | null; placeholder: string }) {
  const [name, setName] = useState('')
  return (
    <form
      className="mt-3 flex gap-2"
      onSubmit={(e) => {
        e.preventDefault()
        if (name.trim()) store.createCategory(name.trim(), listTypeId)
        setName('')
      }}
    >
      <input
        value={name}
        onChange={(e) => setName(e.target.value)}
        placeholder={placeholder}
        className="min-w-0 flex-1 rounded-md border border-line px-3 py-2 focus:border-link"
      />
      <button className="rounded-md bg-link px-4 py-2 font-medium text-white hover:brightness-110">Hinzufügen</button>
    </form>
  )
}

/** Name, Symbol, KI an/aus, löschen */
function TypeSettings({ listType, store, onDeleted }: { listType: ListType; store: WorkspaceStore; onDeleted: () => void }) {
  return (
    <div className="mb-3 space-y-2">
      <div className="flex items-center gap-2">
        <input
          aria-label="Symbol"
          defaultValue={listType.icon}
          maxLength={8}
          onBlur={(e) => {
            const v = e.target.value.trim()
            if (v && v !== listType.icon) store.updateListType(listType.id, { icon: v })
            else e.target.value = listType.icon
          }}
          className="w-12 rounded-md border border-line px-2 py-2 text-center text-lg"
        />
        <input
          aria-label="Name des Listentyps"
          defaultValue={listType.name}
          onBlur={(e) => {
            const v = e.target.value.trim()
            if (v && v !== listType.name) store.updateListType(listType.id, { name: v })
            else e.target.value = listType.name
          }}
          className="min-w-0 flex-1 rounded-md border border-line px-3 py-2"
        />
        <IconButton
          name="delete"
          label="Listentyp löschen"
          size={20}
          onClick={() => {
            if (confirm(`Listentyp „${listType.name}“ löschen?\nListen dieses Typs werden zu Checklisten, ihre Kategorien entfallen.`)) {
              store.deleteListType(listType.id)
              onDeleted()
            }
          }}
        />
      </div>
      <label className="flex items-center gap-2 text-sm text-ink-2">
        <input
          type="checkbox"
          checked={listType.ai_sort}
          onChange={(e) => store.updateListType(listType.id, { ai_sort: e.target.checked })}
          className="h-4 w-4 accent-[#1a73e8]"
        />
        Neue Einträge per KI in die Kategorien einsortieren
      </label>
    </div>
  )
}

/** Neuen Typ anlegen; die KI schlägt danach gleich Kategorien vor */
function NewTypeForm({ store, onCancel, onCreated }: { store: WorkspaceStore; onCancel: () => void; onCreated: (id: string) => void }) {
  const [name, setName] = useState('')
  const [icon, setIcon] = useState('🧳')
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => input.current?.focus(), [])
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        const n = name.trim()
        if (!n) return
        const id = store.createListType(n, icon.trim() || '📋')
        onCreated(id)
        fillSuggestions(store, id, n).catch((err: Error) => console.warn('Kategorie-Vorschläge fehlgeschlagen:', err.message))
      }}
    >
      <p className="mb-3 text-sm text-ink-2">
        Zum Beispiel „Packliste“ oder „Baumarkt“. Die KI schlägt danach passende Kategorien vor, die ihr anpassen könnt.
      </p>
      <div className="mb-4 flex items-center gap-2">
        <input
          aria-label="Symbol"
          value={icon}
          maxLength={8}
          onChange={(e) => setIcon(e.target.value)}
          className="w-12 rounded-md border border-line px-2 py-2 text-center text-lg"
        />
        <input
          ref={input}
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Name, z. B. Packliste"
          className="min-w-0 flex-1 rounded-md border border-line px-3 py-2 focus:border-link"
        />
      </div>
      <div className="flex justify-end gap-2">
        <button type="button" onClick={onCancel} className="rounded-md px-4 py-2 text-sm font-medium hover:bg-black/5">
          Abbrechen
        </button>
        <button
          className="rounded-md bg-link px-4 py-2 text-sm font-medium text-white hover:brightness-110 disabled:opacity-50"
          disabled={!name.trim()}
        >
          Anlegen
        </button>
      </div>
    </form>
  )
}

// Läuft auch weiter, wenn der Dialog inzwischen geschlossen wurde
const suggesting = new Set<string>()
const suggestListeners = new Set<() => void>()

async function fillSuggestions(store: WorkspaceStore, listTypeId: string, name: string) {
  suggesting.add(listTypeId)
  suggestListeners.forEach((l) => l())
  try {
    const cats = await suggestCategories(name)
    for (const c of cats) store.createCategory(c, listTypeId)
  } finally {
    suggesting.delete(listTypeId)
    suggestListeners.forEach((l) => l())
  }
}

function SuggestButton({ listType, store }: { listType: ListType; store: WorkspaceStore }) {
  const [, rerender] = useState(0)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    const l = () => rerender((n) => n + 1)
    suggestListeners.add(l)
    return () => void suggestListeners.delete(l)
  }, [])
  const busy = suggesting.has(listType.id)
  return (
    <li className="px-2 py-4 text-center text-sm text-ink-2">
      {busy ? (
        'Die KI schlägt Kategorien vor …'
      ) : (
        <>
          <p className="mb-2">Noch keine Kategorien.</p>
          <button
            onClick={() => {
              setError(null)
              fillSuggestions(store, listType.id, listType.name).catch((e: Error) => setError(e.message))
            }}
            className="rounded-full border border-line px-4 py-1.5 font-medium text-link hover:bg-black/5"
          >
            ✨ Von der KI vorschlagen lassen
          </button>
          {error && <p className="mt-2 text-red-700">{error}</p>}
        </>
      )}
    </li>
  )
}
