import { useEffect, useRef } from 'react'
import { prefersReducedMotion, useEntranceDelay } from '../glass/motion'

export interface ChartMotion {
  /** Recharts' own "auto" ignores the reduced motion setting for some marks. */
  isAnimationActive: boolean
  animationBegin: number
  animationDuration: number
  animationEasing: 'ease-out'
}

/**
 * The first drawing waits for the plate and takes its time; after that the
 * marks only move from the old numbers to the new ones.
 */
export function useChartMotion(drawMs: number): {
  delay: number
  drawn: boolean
  motion: ChartMotion
} {
  const delay = useEntranceDelay()
  const drawn = useRef(false)
  useEffect(() => {
    const timer = setTimeout(() => (drawn.current = true), delay + drawMs)
    return () => clearTimeout(timer)
  }, [delay, drawMs])
  return {
    delay,
    drawn: drawn.current,
    motion: {
      isAnimationActive: !prefersReducedMotion(),
      animationBegin: drawn.current ? 0 : delay,
      animationDuration: drawn.current ? 420 : drawMs,
      animationEasing: 'ease-out',
    },
  }
}
