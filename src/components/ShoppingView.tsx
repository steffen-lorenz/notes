import { useEffect, useRef, useState } from 'react'
import { notify } from '../lib/push'
import type { WorkspaceStore } from '../lib/sync'
import type { Category, Item, Note, Store } from '../lib/types'
import { Icon, IconButton } from './icons'
import { ItemImage } from './ItemImage'

const LINGER_MS = 1200

/**
 * Einkaufsmodus: nach Abteilungen des gewählten Ladens sortiert, große Tippflächen,
 * Bildschirm bleibt an. Abgehakte Einträge bleiben kurz stehen, dann rutschen sie in „Im Wagen“.
 */
export function ShoppingView({
  note,
  items,
  categories,
  stores,
  shop,
  onShop,
  store,
  onExit,
}: {
  note: Note
  items: Item[]
  /** bereits in Laden-Reihenfolge */
  categories: Category[]
  stores: Store[]
  shop: Store | null
  onShop: (id: string | null) => void
  store: WorkspaceStore
  onExit: () => void
}) {
  const [lingering, setLingering] = useState<Set<string>>(new Set())
  const [showCart, setShowCart] = useState(false)
  const [told, setTold] = useState<'idle' | 'sending' | 'sent' | 'error'>('idle')
  const [reached, setReached] = useState(0)
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>())
  useWakeLock()

  useEffect(() => {
    const t = timers.current
    return () => t.forEach(clearTimeout)
  }, [])

  const real = items.filter((i) => i.text.trim())
  const open = real.filter((i) => !i.checked || lingering.has(i.id))
  const inCart = real.filter((i) => i.checked && !lingering.has(i.id))
  const total = real.length
  const doneCount = real.filter((i) => i.checked).length

  function toggle(item: Item) {
    const checked = !item.checked
    store.updateItem(item.id, { checked })
    const t = timers.current
    clearTimeout(t.get(item.id))
    if (checked) {
      setLingering((s) => new Set(s).add(item.id))
      t.set(
        item.id,
        setTimeout(() => {
          setLingering((s) => {
            const n = new Set(s)
            n.delete(item.id)
            return n
          })
        }, LINGER_MS),
      )
    } else {
      setLingering((s) => {
        const n = new Set(s)
        n.delete(item.id)
        return n
      })
    }
  }

  async function tellOthers() {
    setTold('sending')
    try {
      const r = await notify(store.workspaceId, 'shopping', [note.title || 'Einkaufsliste'])
      setReached(r?.sent ?? 0)
      setTold('sent')
    } catch {
      setTold('error')
    }
  }

  const known = new Set(categories.map((c) => c.id))
  const groups = [
    ...categories.map((c) => ({ id: c.id, name: c.name, items: open.filter((i) => i.category_id === c.id) })),
    { id: 'none', name: 'Sonstiges / nicht einsortiert', items: open.filter((i) => !i.category_id || !known.has(i.category_id)) },
  ].filter((g) => g.items.length > 0)

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-1 px-2 pt-2">
        <IconButton name="back" label="Einkaufsmodus beenden" onClick={onExit} />
        <div className="min-w-0 flex-1 px-1">
          <div className="truncate text-lg font-medium">{note.title || 'Einkaufen'}</div>
          <div className="text-xs text-ink-2">
            {doneCount} von {total} im Wagen
          </div>
        </div>
        {stores.length > 0 && (
          <select
            aria-label="Laden"
            value={shop?.id ?? ''}
            onChange={(e) => onShop(e.target.value || null)}
            className="max-w-[40%] rounded-md border border-black/15 bg-white/70 px-2 py-1.5 text-sm"
          >
            <option value="">Standard</option>
            {stores.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        )}
      </div>

      <div className="mx-3 mt-2 h-1.5 overflow-hidden rounded-full bg-black/10">
        <div className="h-full rounded-full bg-link transition-all" style={{ width: `${total ? (doneCount / total) * 100 : 0}%` }} />
      </div>

      <div className="flex-1 overflow-y-auto px-2 pb-4 pt-1">
        {told !== 'sent' && (
          <button
            onClick={() => void tellOthers()}
            disabled={told === 'sending'}
            className="mx-1 mt-2 flex w-[calc(100%-0.5rem)] items-center gap-2 rounded-lg border border-black/10 bg-white/60 px-3 py-2.5 text-left text-sm active:bg-black/5 disabled:text-ink-2"
          >
            {told === 'sending' ? (
              <span
                aria-hidden
                className="h-[18px] w-[18px] shrink-0 animate-spin rounded-full border-2 border-current border-t-transparent"
              />
            ) : (
              <Icon name="bell" size={18} />
            )}
            <span className="flex-1">
              {told === 'sending'
                ? 'Wird gesendet …'
                : told === 'error'
                  ? 'Senden fehlgeschlagen – nochmal versuchen'
                  : 'Bescheid geben: „Ich bin im Laden – fehlt noch was?“'}
            </span>
          </button>
        )}
        {told === 'sent' && (
          <p className="mx-2 mt-2 flex items-start gap-2 text-sm text-ink-2">
            {reached > 0 ? (
              <>
                <Icon name="check" size={18} className="shrink-0 text-link" />
                Bescheid gegeben ({reached} {reached === 1 ? 'Gerät' : 'Geräte'}). Neue Einträge erscheinen hier automatisch.
              </>
            ) : (
              'Gesendet, aber kein anderes Gerät hat Benachrichtigungen aktiviert.'
            )}
          </p>
        )}

        {groups.length === 0 && (
          <div className="py-12 text-center">
            <div className="text-lg font-medium">Alles im Wagen 🎉</div>
            {inCart.length > 0 && (
              <button
                onClick={() => {
                  store.deleteWithUndo(`${inCart.length} abgehakte gelöscht`, () => store.deleteChecked(note.id, true))
                  onExit()
                }}
                className="mt-4 rounded-md bg-link px-4 py-2.5 font-medium text-white"
              >
                Abgehakte löschen und beenden
              </button>
            )}
          </div>
        )}

        {groups.map((g) => (
          <section key={g.id} className="mt-2">
            <h3 className="px-2 pb-1 pt-2 text-xs font-medium uppercase tracking-wide text-ink-2">{g.name}</h3>
            {g.items.map((i) => (
              <ShopRow key={i.id} item={i} store={store} onToggle={() => toggle(i)} />
            ))}
          </section>
        ))}

        {inCart.length > 0 && (
          <div className="mt-3 border-t border-black/10 pt-1">
            <button onClick={() => setShowCart(!showCart)} className="flex h-11 items-center gap-2 pl-1 text-sm text-ink-2">
              <Icon name={showCart ? 'expand' : 'chevron'} size={20} />
              Im Wagen ({inCart.length})
            </button>
            {showCart && inCart.map((i) => <ShopRow key={i.id} item={i} store={store} onToggle={() => toggle(i)} />)}
          </div>
        )}
      </div>
    </div>
  )
}

function ShopRow({ item, store, onToggle }: { item: Item; store: WorkspaceStore; onToggle: () => void }) {
  return (
    <div
      role="checkbox"
      aria-checked={item.checked}
      tabIndex={0}
      onClick={onToggle}
      onKeyDown={(e) => (e.key === ' ' || e.key === 'Enter') && (e.preventDefault(), onToggle())}
      className={`flex min-h-14 cursor-pointer select-none items-center gap-3 rounded-lg px-2 transition-opacity active:bg-black/8 ${item.checked ? 'opacity-50' : ''}`}
    >
      <Icon name={item.checked ? 'boxChecked' : 'boxEmpty'} size={26} className="shrink-0 text-ink-2" />
      <span className={`min-w-0 flex-1 py-2 text-[17px] ${item.checked ? 'line-through' : ''}`}>{item.text}</span>
      {item.quantity && <span className="shrink-0 rounded bg-black/6 px-2 py-1 text-sm text-ink-2">{item.quantity}</span>}
      {item.image_path && (
        <span onClick={(e) => e.stopPropagation()} className="shrink-0">
          <ItemImage item={item} store={store} />
        </span>
      )}
    </div>
  )
}

/** Bildschirm während des Einkaufs anlassen (wo unterstützt) */
function useWakeLock() {
  useEffect(() => {
    let lock: WakeLockSentinel | null = null
    let active = true
    const request = async () => {
      try {
        if ('wakeLock' in navigator && document.visibilityState === 'visible' && active) lock = await navigator.wakeLock.request('screen')
      } catch {
        // z. B. Energiesparmodus – dann eben ohne
      }
    }
    const onVis = () => void request()
    void request()
    document.addEventListener('visibilitychange', onVis)
    return () => {
      active = false
      document.removeEventListener('visibilitychange', onVis)
      void lock?.release()
    }
  }, [])
}
