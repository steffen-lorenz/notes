import { dismissUndo, undoNow, useUndo } from '../lib/undo'
import { IconButton } from './icons'

/** Schwarze Leiste unten (wie in Keep/Gmail); liegt über Editor und Einkaufsmodus */
export function UndoBar() {
  const pending = useUndo()
  if (!pending) return null
  return (
    <div
      key={pending.id}
      role="status"
      className="fixed inset-x-3 bottom-16 z-[70] mx-auto flex max-w-md items-center gap-2 rounded-lg bg-[#323232] py-1.5 pl-4 pr-1.5 text-sm text-white shadow-lg sm:bottom-6"
      style={{ marginBottom: 'env(safe-area-inset-bottom)' }}
    >
      <span className="flex-1">{pending.label}</span>
      <button onClick={undoNow} className="rounded px-3 py-2 font-medium text-[#fbbc04] hover:bg-white/10">
        Rückgängig
      </button>
      <IconButton name="close" label="Schließen" size={18} className="text-white/70 hover:bg-white/10" onClick={dismissUndo} />
    </div>
  )
}
