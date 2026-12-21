import { useCallback, useEffect, useRef, useState } from 'react'

/**
 * Abgehakte Einträge bleiben kurz an ihrem Platz, damit beim schnellen Abhaken mehrerer
 * Einträge nichts unter dem Finger wegrutscht. Ein gemeinsamer Timer: erst wenn eine Weile
 * nicht mehr getippt wurde, rutschen alle zusammen nach unten.
 */
export function useLinger(ms = 800) {
  const [lingering, setLingering] = useState<Set<string>>(() => new Set())
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const active = useRef(false)

  useEffect(() => () => clearTimeout(timer.current), [])

  const restart = useCallback(() => {
    clearTimeout(timer.current)
    timer.current = setTimeout(() => {
      active.current = false
      setLingering(new Set())
    }, ms)
  }, [ms])

  /** Eintrag wurde abgehakt: stehen lassen und Timer neu starten */
  const hold = useCallback(
    (id: string) => {
      active.current = true
      setLingering((s) => new Set(s).add(id))
      restart()
    },
    [restart],
  )

  /** Haken wieder entfernt: nicht mehr festhalten */
  const release = useCallback((id: string) => {
    setLingering((s) => {
      if (!s.has(id)) return s
      const n = new Set(s)
      n.delete(id)
      return n
    })
  }, [])

  /** Finger auf der Liste: solange noch etwas steht, mit dem Wegrutschen warten */
  const touch = useCallback(() => {
    if (active.current) restart()
  }, [restart])

  return { lingering, hold, release, touch }
}
