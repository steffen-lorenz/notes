import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { CategoriesDialog } from '../components/CategoriesDialog'
import { Drawer, type View } from '../components/Drawer'
import { Icon, IconButton } from '../components/icons'
import { InboxDialog } from '../components/InboxDialog'
import { NoteCard } from '../components/NoteCard'
import { NoteEditor } from '../components/NoteEditor'
import { ShareDialog } from '../components/ShareDialog'
import { TakeNote } from '../components/TakeNote'
import { UndoBar } from '../components/UndoBar'
import { useAutoCategorize } from '../lib/ai'
import { prefetchImages } from '../lib/images'
import { createWorkspace, signOut, useWorkspaces } from '../lib/session'
import { useOnline, usePendingCount, useWorkspace } from '../lib/sync'
import { categoriesIn, isShopping, scopeOf, type Item, type Workspace } from '../lib/types'

export function Home({ userId }: { userId: string }) {
  const { workspaces, reload } = useWorkspaces(userId)
  const [activeId, setActiveId] = useState<string | null>(() => localStorage.getItem('activeWorkspace'))
  const [drawer, setDrawer] = useState(false)
  const [view, setView] = useState<View>('notes')
  const [share, setShare] = useState(false)
  const [categoriesOpen, setCategoriesOpen] = useState(false)

  const active = workspaces?.find((w) => w.id === activeId) ?? workspaces?.[0] ?? null

  useEffect(() => {
    if (active) localStorage.setItem('activeWorkspace', active.id)
  }, [active])

  async function create(name: string) {
    const id = await createWorkspace(name)
    setActiveId(id)
    await reload()
  }

  if (workspaces === null) return <div className="p-6 text-ink-2">Lädt …</div>

  if (!active) return <Onboarding onCreate={create} />

  return (
    <>
      <Board
        key={active.id}
        userId={userId}
        workspace={active}
        view={view}
        onMenu={() => setDrawer(true)}
        onShare={() => setShare(true)}
        categoriesOpen={categoriesOpen}
        onCloseCategories={() => setCategoriesOpen(false)}
      />
      <Drawer
        open={drawer}
        onClose={() => setDrawer(false)}
        workspaces={workspaces}
        activeId={active.id}
        onSelect={setActiveId}
        onCreate={(n) => void create(n)}
        view={view}
        onView={setView}
        onShare={() => setShare(true)}
        onCategories={() => setCategoriesOpen(true)}
        onSignOut={() => void signOut()}
      />
      <UndoBar />
      {share && <ShareDialog workspace={active} userId={userId} onClose={() => setShare(false)} onChanged={() => void reload()} />}
    </>
  )
}

function Board({
  workspace,
  view,
  onMenu,
  onShare,
  categoriesOpen,
  onCloseCategories,
  userId,
}: {
  userId: string
  workspace: Workspace
  view: View
  onMenu: () => void
  onShare: () => void
  categoriesOpen: boolean
  onCloseCategories: () => void
}) {
  const { store, notes, items, categories, stores, listTypes, ready } = useWorkspace(workspace.id)
  // Dialog „Listentypen & Kategorien“ (aus dem Menü oder aus dem Editor); initial = Typ-ID, null = Einkauf, 'new'
  const [typeDialog, setTypeDialog] = useState<{ initial: string | null; noteId?: string } | null>(null)
  const location = useLocation()
  const [inbox, setInbox] = useState<{ text: string } | null>(null)
  const [query, setQuery] = useState('')
  const [params, setParams] = useSearchParams()
  const navigate = useNavigate()
  const online = useOnline()
  const pending = usePendingCount()

  // KI-Einsortierung nur für Einkaufslisten
  // KI-Einsortierung: Einkauf und eigene Typen (wenn KI-Sortierung an), keine Checklisten
  const noteById = useMemo(() => new Map(notes.map((n) => [n.id, n])), [notes])
  const scopeOfItem = useCallback(
    (i: Item) => {
      const s = scopeOf(noteById.get(i.note_id), listTypes)
      if (s && !listTypes.find((t) => t.id === s)?.ai_sort) return undefined
      // Typ ohne Kategorien (z. B. KI-Vorschläge laufen noch): erst später versuchen
      if (s && !categories.some((c) => c.list_type_id === s)) return undefined
      return s
    },
    [noteById, listTypes, categories],
  )
  useAutoCategorize(store, items, online, scopeOfItem)

  // Bilder vorab laden, damit sie im Laden auch ohne Empfang da sind
  useEffect(() => {
    if (online) void prefetchImages(items)
  }, [items, online])

  // Android-Teilen-Ziel: /share?title=…&text=…&url=… (siehe Manifest share_target)
  useEffect(() => {
    if (location.pathname !== '/share') return
    const p = new URLSearchParams(location.search)
    const shared = [p.get('title'), p.get('text'), p.get('url')].filter(Boolean).join('\n')
    setInbox({ text: shared })
    navigate('/', { replace: true })
  }, [location.pathname, location.search, navigate])

  const editingId = params.get('note')
  const openNote = (id: string) => setParams({ note: id })
  const closeNote = useCallback(() => {
    if (window.history.state?.idx > 0) navigate(-1)
    else setParams({}, { replace: true })
  }, [navigate, setParams])

  // Neue Liste: sofort anlegen und im Editor öffnen, erste Zeile fokussieren
  const fresh = useRef(new Set<string>())
  const [focusItem, setFocusItem] = useState<string | null>(null)
  function createList() {
    const id = store.createNote()
    setFocusItem(store.addItem(id, ''))
    fresh.current.add(id)
    openNote(id)
  }

  const itemsByNote = useMemo(() => {
    const m = new Map<string, Item[]>()
    for (const i of items) {
      const arr = m.get(i.note_id)
      if (arr) arr.push(i)
      else m.set(i.note_id, [i])
    }
    return m
  }, [items])

  const q = query.trim().toLowerCase()
  const visible = notes.filter((n) => {
    if (n.archived !== (view === 'archive')) return false
    if (!q) return true
    return n.title.toLowerCase().includes(q) || (itemsByNote.get(n.id) ?? []).some((i) => i.text.toLowerCase().includes(q))
  })
  const pinned = visible.filter((n) => n.pinned)
  const others = visible.filter((n) => !n.pinned)
  const editing = editingId ? notes.find((n) => n.id === editingId) : undefined

  // Neu angelegte Liste ohne Inhalt beim Verlassen wieder verwerfen (wie in Keep);
  // greift bei Zurück-Pfeil, Zurück-Geste, Escape und Klick daneben
  const prevEditing = useRef<string | null>(null)
  useEffect(() => {
    const prev = prevEditing.current
    prevEditing.current = editingId
    if (!prev || prev === editingId) return
    const n = notes.find((x) => x.id === prev)
    if (!n) return
    const its = itemsByNote.get(prev) ?? []
    if (fresh.current.delete(prev) && !n.title.trim() && !its.some((i) => i.text.trim())) {
      store.deleteNote(prev)
      return
    }
    // Leere Zeilen nicht behalten; nur eigene, damit eine gerade angefangene Zeile
    // der anderen Person nicht verschwindet. Zeilen mit Bild bleiben.
    for (const i of its) {
      if (!i.text.trim() && !i.image_path && (!i.created_by || i.created_by === userId)) store.deleteItem(i.id)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editingId])

  // Nachräumen, falls die Liste nie „geschlossen“ wurde (App weggewischt, vom System beendet,
  // anderes Gerät mit alter Version): leere Zeilen außerhalb der offenen Liste entfernen –
  // eigene nach 2 Minuten, die der anderen erst nach 30 Minuten (falls sie gerade tippen).
  useEffect(() => {
    if (!ready) return
    const sweep = () => {
      const t = Date.now()
      for (const i of items) {
        if (i.note_id === editingId || i.text.trim() || i.image_path) continue
        const mine = !i.created_by || i.created_by === userId
        const age = t - new Date(i.updated_at).getTime()
        if (age > (mine ? 2 : 30) * 60_000) store.deleteItem(i.id)
      }
    }
    sweep()
    const id = setInterval(sweep, 60_000)
    return () => clearInterval(id)
  }, [ready, items, editingId, userId, store])

  const card = (n: (typeof notes)[number]) => (
    <NoteCard key={n.id} note={n} items={itemsByNote.get(n.id) ?? []} listTypes={listTypes} store={store} onOpen={() => openNote(n.id)} />
  )

  return (
    <div className="min-h-full">
      <header className="sticky top-0 z-20 flex h-16 items-center gap-1 border-b border-line bg-white px-2 sm:px-3">
        <IconButton name="menu" label="Hauptmenü" onClick={onMenu} />
        <div className="mr-2 hidden min-w-0 items-center gap-2 sm:flex">
          <span className="flex h-10 w-10 items-center justify-center rounded-lg bg-accent text-white">
            <Icon name="bulb" />
          </span>
          <span className="truncate text-[22px] text-ink-2">{view === 'archive' ? 'Archiv' : workspace.name}</span>
        </div>
        <label className="mx-auto flex h-12 min-w-0 max-w-3xl flex-1 items-center gap-2 rounded-lg bg-[#f1f3f4] px-3 focus-within:bg-white focus-within:shadow-[0_1px_1px_rgba(65,69,73,.3),0_1px_3px_1px_rgba(65,69,73,.15)]">
          <Icon name="search" className="text-ink-2" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={view === 'archive' ? 'Archiv durchsuchen' : `In „${workspace.name}“ suchen`}
            className="min-w-0 flex-1 bg-transparent"
          />
          {query && <IconButton name="close" label="Suche löschen" size={20} onClick={() => setQuery('')} />}
        </label>
        <span
          title={
            !online
              ? 'Offline – Änderungen werden später synchronisiert'
              : pending
                ? `${pending} Änderung(en) werden gesendet`
                : 'Synchronisiert'
          }
          className={`flex h-10 w-10 items-center justify-center ${!online ? 'text-ink-2' : pending ? 'text-link' : 'text-ink-3/50'}`}
        >
          <Icon name={online ? 'cloudUp' : 'cloudOff'} />
        </span>
        <IconButton name="inbox" label="Einkaufsinbox" onClick={() => setInbox({ text: '' })} />
        <IconButton name="personAdd" label="Workspace teilen" onClick={onShare} className="hidden sm:inline-flex" />
      </header>

      <main className={`px-3 pt-6 sm:px-6 ${view === 'notes' ? 'pb-24' : 'pb-6'}`}>
        {view === 'notes' && <TakeNote onCreate={createList} />}

        {!ready ? (
          <p className="text-center text-ink-2">Lädt …</p>
        ) : visible.length === 0 ? (
          <div className="mt-20 flex flex-col items-center text-ink-3">
            <Icon name={view === 'archive' ? 'archive' : 'bulb'} size={96} className="opacity-25" />
            <p className="mt-4 text-[22px]">
              {q
                ? 'Keine passenden Notizen'
                : view === 'archive'
                  ? 'Archivierte Notizen werden hier angezeigt'
                  : 'Hier werden deine Listen angezeigt'}
            </p>
          </div>
        ) : (
          <div className="mx-auto max-w-[1200px]">
            {pinned.length > 0 && (
              <>
                <h2 className="mb-2 ml-2 text-[11px] font-medium uppercase tracking-wider text-ink-2">Angeheftet</h2>
                <div className="note-grid mb-6">{pinned.map(card)}</div>
                {others.length > 0 && <h2 className="mb-2 ml-2 text-[11px] font-medium uppercase tracking-wider text-ink-2">Andere</h2>}
              </>
            )}
            <div className="note-grid">{others.map(card)}</div>
          </div>
        )}
      </main>

      {view === 'notes' && (
        <button
          onClick={createList}
          aria-label="Neue Liste"
          title="Neue Liste"
          style={{ bottom: 'calc(1rem + env(safe-area-inset-bottom))' }}
          className="fixed right-4 z-30 flex h-14 w-14 items-center justify-center rounded-2xl bg-accent-soft text-ink shadow-[0_1px_3px_rgba(60,64,67,.3),0_4px_8px_3px_rgba(60,64,67,.15)] active:scale-95 sm:right-6"
        >
          <Icon name="add" size={32} />
        </button>
      )}

      {editing && (
        <NoteEditor
          note={editing}
          items={itemsByNote.get(editing.id) ?? []}
          categories={categories}
          listTypes={listTypes}
          stores={stores}
          store={store}
          onManageTypes={(initial) => setTypeDialog({ initial, noteId: editing.id })}
          onDuplicate={(id) => setParams({ note: id }, { replace: true })}
          initialFocusId={editing.id && fresh.current.has(editing.id) ? focusItem : null}
          onClose={closeNote}
        />
      )}
      {inbox && (
        <InboxDialog
          store={store}
          notes={notes.filter(isShopping)}
          items={items}
          categories={categoriesIn(categories, null)}
          initialText={inbox.text}
          onClose={() => setInbox(null)}
          onOpenNote={(id) => {
            setInbox(null)
            openNote(id)
          }}
        />
      )}
      {(categoriesOpen || typeDialog) && (
        <CategoriesDialog
          categories={categories}
          listTypes={listTypes}
          stores={stores}
          store={store}
          initialType={typeDialog?.initial ?? null}
          // Aus einer Liste heraus angelegt → die Liste bekommt gleich den neuen Typ
          onTypeCreated={(id) => typeDialog?.noteId && store.setNoteType(typeDialog.noteId, id)}
          onClose={() => {
            setTypeDialog(null)
            onCloseCategories()
          }}
        />
      )}
    </div>
  )
}

function Onboarding({ onCreate }: { onCreate: (name: string) => Promise<void> }) {
  const [name, setName] = useState('Zuhause')
  const [error, setError] = useState<string | null>(null)
  return (
    <div className="flex min-h-full items-center justify-center bg-[#f1f3f4] p-4">
      <form
        className="w-full max-w-sm rounded-xl border border-line bg-white p-6 shadow-sm"
        onSubmit={(e) => {
          e.preventDefault()
          onCreate(name.trim() || 'Zuhause').catch((err: Error) => setError(err.message))
        }}
      >
        <h1 className="mb-1 text-lg font-medium">Erster Workspace</h1>
        <p className="mb-4 text-sm text-ink-2">
          Ein Workspace ist euer gemeinsamer Bereich, z. B. der Haushalt. Danach kannst du ihn per Link teilen.
        </p>
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          className="mb-3 w-full rounded-md border border-line px-3 py-2 focus:border-link"
        />
        {error && <p className="mb-3 text-sm text-red-700">{error}</p>}
        <button className="w-full rounded-md bg-link px-4 py-2.5 font-medium text-white hover:brightness-110">Anlegen</button>
        <p className="mt-4 text-sm text-ink-2">Eingeladen worden? Öffne einfach den Einladungslink.</p>
      </form>
    </div>
  )
}
