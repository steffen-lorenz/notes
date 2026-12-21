import { useEffect, useRef, useState } from 'react'
import { colorBg, noteColors } from '../lib/colors'
import { normalizeKey } from '../lib/normalize'
import { orderCategories, useActiveStore } from '../lib/stores'
import type { WorkspaceStore } from '../lib/sync'
import { categoriesIn, isShopping, scopeOf, type Category, type Item, type ListType, type Note, type Store } from '../lib/types'
import { Icon, IconButton } from './icons'
import { ItemImage } from './ItemImage'
import { useLinger } from '../lib/useLinger'
import { ShoppingView } from './ShoppingView'

const GROUP_KEY = 'groupByCategory'

export function NoteEditor({
  note,
  items,
  categories: allCategories,
  listTypes,
  stores,
  store,
  onManageTypes,
  onDuplicate,
  initialFocusId = null,
  onClose,
}: {
  note: Note
  items: Item[]
  categories: Category[]
  listTypes: ListType[]
  stores: Store[]
  store: WorkspaceStore
  /** Dialog „Listentypen & Kategorien“ öffnen (Typ-ID, null = Einkauf, 'new' = neuer Typ) */
  onManageTypes: (initial: string | null) => void
  onDuplicate: (id: string) => void
  /** Zeile, die beim Öffnen den Fokus bekommt (neue Liste) */
  initialFocusId?: string | null
  onClose: () => void
}) {
  const [focusId, setFocusId] = useState<string | null>(initialFocusId)
  const [showDone, setShowDone] = useState(true)
  const [palette, setPalette] = useState(false)
  const [groupPref, setGroupPref] = useState(() => localStorage.getItem(GROUP_KEY) === '1')
  const [kindMenu, setKindMenu] = useState(false)
  const shoppingList = isShopping(note)
  // Kategorie-Bereich: null = Einkauf, Typ-ID = eigener Typ, undefined = keine Kategorien
  const scope = scopeOf(note, listTypes)
  const listType = listTypes.find((t) => t.id === scope)
  const scoped = categoriesIn(allCategories, scope)
  const grouped = groupPref && scoped.length > 0
  const [shopping, setShopping] = useState(false)
  const [shop, setShop] = useActiveStore(store.workspaceId, stores)
  const categories = shoppingList ? orderCategories(scoped, shop) : scoped
  const choice: string = shoppingList ? 'shopping' : (listType?.id ?? 'checklist')
  // Abgehakte bleiben kurz stehen, damit beim schnellen Abhaken nichts verrutscht
  const { lingering, hold, release, touch } = useLinger()
  const open = items.filter((i) => !i.checked || lingering.has(i.id))
  const done = items.filter((i) => i.checked && !lingering.has(i.id))
  function toggle(i: Item) {
    const checked = !i.checked
    store.updateItem(i.id, { checked })
    if (checked) hold(i.id)
    else release(i.id)
  }
  const openKeys = new Set(open.map((i) => normalizeKey(i.text)))

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  function toggleGrouped() {
    localStorage.setItem(GROUP_KEY, groupPref ? '0' : '1')
    setGroupPref(!groupPref)
  }

  function addAfter(afterId?: string) {
    setFocusId(store.addItem(note.id, '', afterId))
  }

  function removeAndFocusPrev(item: Item) {
    const idx = open.findIndex((i) => i.id === item.id)
    store.deleteItem(item.id)
    setFocusId(open[idx - 1]?.id ?? null)
  }

  const row = (i: Item) => (
    <ItemRow
      key={i.id}
      item={i}
      store={store}
      categories={grouped ? categories : null}
      openKeys={scope !== undefined ? openKeys : null}
      scope={scope ?? null}
      focus={focusId === i.id}
      onFocused={() => setFocusId(null)}
      onEnter={() => addAfter(i.id)}
      onBackspaceEmpty={() => removeAndFocusPrev(i)}
      onToggle={() => toggle(i)}
    />
  )

  // Gruppen in der Reihenfolge der Gänge; noch nicht Einsortiertes am Ende
  const groups = grouped
    ? [
        ...categories.map((c) => ({ id: c.id, name: c.name, items: open.filter((i) => i.category_id === c.id) })),
        {
          id: 'none',
          name: 'Noch nicht einsortiert',
          items: open.filter((i) => !i.category_id || !categories.some((c) => c.id === i.category_id)),
        },
      ].filter((g) => g.items.length > 0)
    : []

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/50 sm:items-center sm:p-4" onClick={onClose}>
      <div
        style={{ background: colorBg(note.color) }}
        className="flex h-full w-full flex-col overflow-hidden shadow-2xl sm:h-auto sm:max-h-[85vh] sm:max-w-xl sm:rounded-lg"
        onClick={(e) => e.stopPropagation()}
      >
        {shopping ? (
          <ShoppingView
            note={note}
            items={items}
            categories={categories}
            stores={stores}
            shop={shop}
            onShop={setShop}
            store={store}
            onExit={() => setShopping(false)}
          />
        ) : (
          <>
            {/* Kopf (mobil mit Zurück-Pfeil wie in der Android-App) */}
            <div className="flex items-center gap-1 px-2 pt-2">
              <IconButton name="back" label="Zurück" onClick={onClose} className="sm:hidden" />
              <input
                value={note.title}
                onChange={(e) => store.updateNote(note.id, { title: e.target.value })}
                placeholder="Titel"
                className="min-w-0 flex-1 bg-transparent px-2 py-2 text-[22px] leading-7 placeholder:text-ink-3"
              />
              {shoppingList && <IconButton name="cart" label="Einkaufen" onClick={() => setShopping(true)} />}
              {scoped.length > 0 && (
                <IconButton
                  name="sort"
                  label={grouped ? 'In eingegebener Reihenfolge' : shoppingList ? 'Nach Abteilung sortieren' : 'Nach Kategorie sortieren'}
                  active={grouped}
                  className={grouped ? 'bg-black/8' : ''}
                  onClick={toggleGrouped}
                />
              )}
              <IconButton
                name="pin"
                label={note.pinned ? 'Loslösen' : 'Anheften'}
                active={note.pinned}
                onClick={() => store.updateNote(note.id, { pinned: !note.pinned })}
              />
            </div>

            <div className="flex-1 overflow-y-auto px-2 pb-3" onPointerDown={touch}>
              {grouped && shoppingList && stores.length > 0 && (
                <div className="flex items-center gap-2 px-2 pt-1 text-sm text-ink-2">
                  <span>Reihenfolge:</span>
                  <select
                    aria-label="Laden"
                    value={shop?.id ?? ''}
                    onChange={(e) => setShop(e.target.value || null)}
                    className="rounded border border-black/15 bg-white/60 px-1.5 py-1"
                  >
                    <option value="">Standard</option>
                    {stores.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}
              {grouped
                ? groups.map((g) => (
                    <section key={g.id} className="mb-1">
                      <h3 className="px-2 pb-0.5 pt-3 text-xs font-medium uppercase tracking-wide text-ink-2">{g.name}</h3>
                      {g.items.map(row)}
                    </section>
                  ))
                : open.map(row)}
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
                      <ItemRow
                        key={i.id}
                        item={i}
                        store={store}
                        categories={null}
                        openKeys={openKeys}
                        focus={false}
                        onFocused={() => {}}
                        onEnter={() => {}}
                        onBackspaceEmpty={() => store.deleteItem(i.id)}
                        onToggle={() => toggle(i)}
                      />
                    ))}
                </div>
              )}
            </div>

            <div className="relative flex items-center gap-0.5 px-2 py-1.5">
              <button
                onClick={() => {
                  setKindMenu(!kindMenu)
                  setPalette(false)
                }}
                aria-label="Listentyp ändern"
                className="mr-1 flex h-8 shrink-0 items-center gap-1 rounded-full border border-black/15 bg-white/50 pl-2 pr-1 text-xs font-medium text-ink-2 hover:bg-black/5"
              >
                {listType ? (
                  <span className="text-sm leading-none">{listType.icon}</span>
                ) : (
                  <Icon name={shoppingList ? 'cart' : 'boxChecked'} size={16} />
                )}
                <span className="max-w-24 truncate">{shoppingList ? 'Einkauf' : (listType?.name ?? 'Checkliste')}</span>
                <Icon name="expand" size={16} />
              </button>
              <IconButton
                name="palette"
                label="Hintergrund"
                size={20}
                onClick={() => {
                  setPalette(!palette)
                  setKindMenu(false)
                }}
              />
              <IconButton
                name={note.archived ? 'unarchive' : 'archive'}
                label={note.archived ? 'Aus Archiv holen' : 'Archivieren'}
                size={20}
                onClick={() => {
                  store.updateNote(note.id, { archived: !note.archived, pinned: false })
                  onClose()
                }}
              />
              <IconButton
                name="copy"
                label="Liste kopieren"
                size={20}
                onClick={() => {
                  const id = store.duplicateNote(note.id)
                  if (id) onDuplicate(id)
                }}
              />
              {done.length > 0 && !shoppingList && (
                <IconButton name="replay" label="Alle Haken entfernen" size={20} onClick={() => store.uncheckAll(note.id)} />
              )}
              {done.length > 0 && shoppingList && (
                <IconButton
                  name="sweep"
                  label="Erledigte Elemente löschen"
                  size={20}
                  onClick={() =>
                    store.deleteWithUndo(
                      done.length === 1 ? '1 erledigtes Element gelöscht' : `${done.length} erledigte Elemente gelöscht`,
                      () => store.deleteChecked(note.id, true),
                    )
                  }
                />
              )}
              <IconButton
                name="delete"
                label="Notiz löschen"
                size={20}
                onClick={() => {
                  store.deleteWithUndo('Liste gelöscht', () => store.deleteNote(note.id, true))
                  onClose()
                }}
              />
              <span
                className="ml-auto min-w-0 truncate pr-2 text-xs text-ink-3"
                title={`Bearbeitet ${new Date(note.updated_at).toLocaleString('de-DE', { dateStyle: 'medium', timeStyle: 'short' })}`}
              >
                <span className="hidden sm:inline">Erstellt </span>
                {formatCreated(note.created_at)}
              </span>
              <button onClick={onClose} className="hidden rounded px-6 py-2 text-sm font-medium hover:bg-black/8 sm:block">
                Schließen
              </button>

              {kindMenu && (
                <KindMenu
                  choice={choice}
                  listTypes={listTypes}
                  onPick={(c) => {
                    if (c !== choice) store.setNoteType(note.id, c)
                    setKindMenu(false)
                  }}
                  onManage={(initial) => {
                    setKindMenu(false)
                    onManageTypes(initial)
                  }}
                />
              )}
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
          </>
        )}
      </div>
    </div>
  )
}

/** Auswahl des Listentyps: Einkauf, Checkliste, eigene Typen */
function KindMenu({
  choice,
  listTypes,
  onPick,
  onManage,
}: {
  choice: string
  listTypes: ListType[]
  onPick: (c: string) => void
  onManage: (initial: string | null) => void
}) {
  const entries = [
    { id: 'shopping', label: 'Einkauf', hint: 'Abteilungen, Läden, Einkaufsmodus, KI', icon: <Icon name="cart" size={20} /> },
    { id: 'checklist', label: 'Checkliste', hint: 'Nur abhaken, ohne Kategorien', icon: <Icon name="boxChecked" size={20} /> },
    ...listTypes.map((t) => ({
      id: t.id,
      label: t.name,
      hint: t.ai_sort ? 'Eigene Kategorien, KI sortiert ein' : 'Eigene Kategorien',
      icon: <span className="w-5 text-center text-lg leading-none">{t.icon}</span>,
    })),
  ]
  return (
    <div role="menu" className="absolute bottom-full left-2 z-10 mb-1 max-h-[60vh] w-72 overflow-y-auto rounded-lg bg-white py-1 shadow-lg">
      {entries.map((k) => (
        <button
          key={k.id}
          role="menuitemradio"
          aria-checked={k.id === choice}
          onClick={() => onPick(k.id)}
          className="flex w-full items-center gap-3 px-3 py-2 text-left hover:bg-black/5"
        >
          <span className="flex w-5 shrink-0 justify-center text-ink-2">{k.icon}</span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-medium">{k.label}</span>
            <span className="block text-xs text-ink-2">{k.hint}</span>
          </span>
          {k.id === choice && <Icon name="check" size={18} className="shrink-0 text-link" />}
        </button>
      ))}
      <div className="my-1 border-t border-line" />
      <button onClick={() => onManage('new')} className="flex w-full items-center gap-3 px-3 py-2 text-left text-sm hover:bg-black/5">
        <Icon name="add" size={20} className="shrink-0 text-ink-2" />
        Neuer Listentyp …
      </button>
      <button
        onClick={() => onManage(choice === 'checklist' ? null : choice === 'shopping' ? null : choice)}
        className="flex w-full items-center gap-3 px-3 py-2 text-left text-sm hover:bg-black/5"
      >
        <Icon name="label" size={20} className="shrink-0 text-ink-2" />
        Typen & Kategorien bearbeiten
      </button>
    </div>
  )
}

/** „heute, 14:32“ · „gestern, 09:10“ · „12. Dez. 2026“ */
function formatCreated(iso: string) {
  const d = new Date(iso)
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime()
  const diff = Math.round((day(new Date()) - day(d)) / 86_400_000)
  const time = d.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })
  if (diff === 0) return `heute, ${time}`
  if (diff === 1) return `gestern, ${time}`
  return d.toLocaleDateString('de-DE', { day: 'numeric', month: 'short', year: 'numeric' })
}

function ItemRow({
  item,
  store,
  categories,
  openKeys,
  scope,
  focus,
  onFocused,
  onEnter,
  onBackspaceEmpty,
  onToggle,
}: {
  item: Item
  store: WorkspaceStore
  /** gesetzt = Abteilungsauswahl anzeigen */
  categories: Category[] | null
  /** Artikel, die schon offen auf der Liste stehen (nicht vorschlagen) */
  openKeys: Set<string> | null
  /** Kategorie-Bereich für Vorschläge (null = Einkauf) */
  scope?: string | null
  focus: boolean
  onFocused: () => void
  onEnter: () => void
  onBackspaceEmpty: () => void
  onToggle: () => void
}) {
  const ref = useRef<HTMLInputElement>(null)
  // Lokaler Text, damit Echtzeit-Updates nicht in die laufende Eingabe funken
  const [text, setText] = useState(item.text)
  const [editing, setEditing] = useState(false)
  const keyAtFocus = useRef('')

  useEffect(() => {
    if (!editing) setText(item.text)
  }, [item.text, editing])

  useEffect(() => {
    if (focus) {
      ref.current?.focus()
      onFocused()
    }
  }, [focus, onFocused])

  // Vorschläge aus dem Gedächtnis dieses Listentyps (openKeys = null bei Checklisten)
  const suggestions = editing && !item.checked && openKeys ? store.suggest(text, openKeys, scope ?? null) : []

  function pick(label: string, categoryId: string) {
    setText(label)
    keyAtFocus.current = normalizeKey(label)
    store.updateItem(item.id, { text: label, category_id: categoryId, needs_review: false })
  }

  return (
    <div>
      <div className="group flex items-center gap-1 rounded focus-within:shadow-[inset_0_-1px_0_rgba(0,0,0,.15),inset_0_1px_0_rgba(0,0,0,.15)]">
        <button
          aria-label={item.checked ? 'Abhaken aufheben' : 'Abhaken'}
          onClick={onToggle}
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-ink-2 hover:bg-black/8"
        >
          <Icon name={item.checked ? 'boxChecked' : 'boxEmpty'} size={20} />
        </button>
        <input
          ref={ref}
          value={text}
          onFocus={() => {
            setEditing(true)
            keyAtFocus.current = normalizeKey(item.text)
          }}
          onBlur={() => {
            setEditing(false)
            // Artikel geändert → neu einsortieren lassen
            if (item.category_id && normalizeKey(text) !== keyAtFocus.current) {
              store.updateItem(item.id, { category_id: null })
            }
          }}
          onChange={(e) => {
            setText(e.target.value)
            store.updateItem(item.id, { text: e.target.value, ...(item.needs_review ? { needs_review: false } : {}) })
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
        {item.quantity && <span className="shrink-0 rounded bg-black/6 px-1.5 py-0.5 text-xs text-ink-2">{item.quantity}</span>}
        {item.needs_review && !item.checked && (
          <button
            title="Von der KI unsicher erkannt – antippen, wenn es passt"
            onClick={() => store.updateItem(item.id, { needs_review: false })}
            className="shrink-0 rounded-full bg-accent-soft px-2 py-0.5 text-xs font-medium text-[#8a5a00]"
          >
            prüfen
          </button>
        )}
        <ItemImage item={item} store={store} />
        {categories && (
          <label
            title="Abteilung ändern"
            className="relative flex h-10 w-10 shrink-0 cursor-pointer items-center justify-center rounded-full text-ink-3 hover:bg-black/8 hover:text-ink-2"
          >
            <Icon name="label" size={18} />
            <select
              aria-label="Abteilung ändern"
              value={item.category_id ?? ''}
              onChange={(e) => store.setItemCategory(item.id, e.target.value || null)}
              className="absolute inset-0 cursor-pointer opacity-0"
            >
              <option value="">Noch nicht einsortiert</option>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <IconButton
          name="close"
          label="Element löschen"
          size={18}
          // unsichtbar = auch nicht antippbar (sonst löscht ein Tipp aufs Zeilenende)
          className="invisible group-focus-within:visible group-hover:visible"
          onClick={() => store.deleteWithUndo(`„${item.text.trim() || 'Element'}“ gelöscht`, () => store.deleteItem(item.id, true))}
        />
      </div>
      {suggestions.length > 0 && (
        <div className="flex flex-wrap gap-1.5 pb-1.5 pl-11 pr-2">
          {suggestions.map((s) => (
            <button
              key={s.key}
              // Fokus im Eingabefeld behalten, damit der Klick ankommt
              onPointerDown={(e) => e.preventDefault()}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => pick(s.label, s.category_id)}
              className="rounded-full border border-black/15 bg-white/70 px-3 py-1 text-sm hover:bg-white"
            >
              {s.label}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
