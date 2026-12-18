import { colorBg } from '../lib/colors'
import type { WorkspaceStore } from '../lib/sync'
import { isShopping, scopeOf, type Item, type ListType, type Note } from '../lib/types'
import { Icon, IconButton } from './icons'

/** Höchstens so viele offene Einträge auf der Karte, damit mehr Listen auf den Startbildschirm passen */
const PREVIEW = 5

export function NoteCard({
  note,
  items,
  listTypes,
  store,
  onOpen,
}: {
  note: Note
  items: Item[]
  listTypes: ListType[]
  store: WorkspaceStore
  onOpen: () => void
}) {
  const scope = scopeOf(note, listTypes)
  const listType = scope ? listTypes.find((t) => t.id === scope) : undefined
  const open = items.filter((i) => !i.checked)
  const done = items.length - open.length
  const more = Math.max(0, open.length - PREVIEW)
  const bg = colorBg(note.color)

  return (
    <article
      onClick={onOpen}
      style={{ background: bg }}
      className={`group relative mb-2 cursor-default rounded-lg border px-3 py-2 transition-shadow hover:shadow-[0_1px_2px_rgba(60,64,67,.3),0_1px_3px_1px_rgba(60,64,67,.15)] sm:mb-3 ${
        note.color === 'default' ? 'border-line' : 'border-transparent'
      }`}
    >
      <IconButton
        name="pin"
        label={note.pinned ? 'Loslösen' : 'Anheften'}
        size={20}
        active={note.pinned}
        className={`absolute right-1 top-1 ${note.pinned ? '' : 'opacity-0 group-hover:opacity-100'}`}
        onClick={(e) => {
          e.stopPropagation()
          store.updateNote(note.id, { pinned: !note.pinned })
        }}
      />
      {note.title && <h3 className="mb-0.5 truncate pr-7 text-[15px] font-medium leading-6">{note.title}</h3>}
      {open.length === 0 && done === 0 && !note.title && <p className="py-1 text-base text-ink-3">Leere Liste</p>}
      <ul>
        {open.slice(0, PREVIEW).map((i) => (
          <li key={i.id} className="flex items-start gap-0.5 text-sm leading-5">
            <button
              aria-label={`${i.text} abhaken`}
              onClick={(e) => {
                e.stopPropagation()
                store.updateItem(i.id, { checked: true })
              }}
              className="-ml-1 flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-ink-2 hover:bg-black/8"
            >
              <Icon name="boxEmpty" size={16} />
            </button>
            <span className="min-w-0 truncate pt-0.5">{i.text}</span>
            {i.image_path && <Icon name="camera" size={14} className="mt-1 shrink-0 text-ink-3" />}
          </li>
        ))}
      </ul>
      {(more > 0 || done > 0 || !isShopping(note)) && (
        <div className="mt-0.5 flex items-center gap-2 text-xs text-ink-2">
          <span className="flex-1 truncate">
            {[more > 0 && `+ ${more} weitere`, done > 0 && `${done} erledigt`].filter(Boolean).join(' · ')}
          </span>
          {!isShopping(note) && (
            <span title={listType?.name ?? 'Checkliste'} className="ml-auto text-ink-3">
              {listType ? <span className="text-sm">{listType.icon}</span> : <Icon name="boxChecked" size={16} />}
            </span>
          )}
        </div>
      )}
    </article>
  )
}
