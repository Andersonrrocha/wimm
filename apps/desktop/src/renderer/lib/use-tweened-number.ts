import { useEffect, useRef, useState } from 'react'
import { entranceDelay, prefersReducedMotion } from '../glass/motion'

const CHANGE_MS = 450
const ENTRANCE_MS = 620

/** What each counter showed last, so coming back to a page does not count again. */
const last = new Map<string, number>()

/**
 * Follows `value`, counting from the previous one when it changes. With an `id`
 * it also counts up from zero the first time it is shown; without one, the
 * first value shows at once.
 */
export function useTweenedNumber(value: number | null, id?: string): number | null {
  const rest = id === undefined ? null : (last.get(id) ?? 0)
  const [shown, setShown] = useState(value === null ? null : (rest ?? value))
  const shownRef = useRef(shown)

  useEffect(() => {
    const from = shownRef.current ?? rest
    const set = (v: number | null): void => {
      shownRef.current = v
      setShown(v)
    }
    const settle = (): void => {
      set(value)
      if (id !== undefined && value !== null) last.set(id, value)
    }
    if (from === null || value === null || from === value || prefersReducedMotion()) {
      settle()
      return
    }
    set(from)
    const entering = id !== undefined && !last.has(id)
    const duration = entering ? ENTRANCE_MS : CHANGE_MS
    const start = performance.now() + (entering ? entranceDelay() : 0)
    let frame = requestAnimationFrame(function step(time) {
      const t = Math.min(1, Math.max(0, (time - start) / duration))
      if (t === 1) return settle()
      const eased = entering ? 1 - 2 ** (-10 * t) : 1 - (1 - t) ** 3
      set(from + (value - from) * eased)
      frame = requestAnimationFrame(step)
    })
    return () => cancelAnimationFrame(frame)
    // `rest` is only where the count starts.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value, id])

  return shown
}
