import { Icon } from './icons'

/** „Liste erstellen …“-Leiste oben; öffnet die neue Liste direkt im Editor (Vollbild bzw. Fenster) */
export function TakeNote({ onCreate }: { onCreate: () => void }) {
  return (
    <button
      onClick={onCreate}
      className="mx-auto mb-6 flex w-full max-w-xl items-center gap-3 rounded-lg border border-line bg-white px-4 py-3 text-left text-ink-2 shadow-[0_1px_2px_rgba(60,64,67,.3),0_2px_6px_2px_rgba(60,64,67,.15)]"
    >
      <span className="flex-1 font-medium">Liste erstellen …</span>
      <Icon name="boxChecked" className="text-ink-2" />
    </button>
  )
}
