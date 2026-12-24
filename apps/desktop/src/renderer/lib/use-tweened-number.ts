import { useEffect, useRef, useState } from 'react'

const DURATION_MS = 450

/**
 * Follows `value`, counting from the previous one when it changes. The first
 * value shows at once: motion here says "this just changed", nothing else.
 */
export function useTweenedNumber(value: number | null): number | null {
  const [shown, setShown] = useState(value)
  const shownRef = useRef(value)

  useEffect(() => {
    const from = shownRef.current
    const set = (v: number | null): void => {
      shownRef.current = v
      setShown(v)
    }
    if (
      from === null ||
      value === null ||
      from === value ||
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    ) {
      set(value)
      return
    }
    const start = performance.now()
    let frame = requestAnimationFrame(function step(time) {
      const progress = Math.min(1, Math.max(0, (time - start) / DURATION_MS))
      set(progress === 1 ? value : from + (value - from) * (1 - (1 - progress) ** 3))
      if (progress < 1) frame = requestAnimationFrame(step)
    })
    return () => cancelAnimationFrame(frame)
  }, [value])

  return shown
}
