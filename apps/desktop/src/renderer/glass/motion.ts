import { useState } from 'react'

export const prefersReducedMotion = (): boolean =>
  window.matchMedia('(prefers-reduced-motion: reduce)').matches

/** The plate settles first; what is on it comes after. */
const CONTENT_AFTER_MS = 250

let contentAt = 0

/** A screen is about to come in: what mounts now waits for its plate. */
export function announceEntrance(): void {
  contentAt = performance.now() + CONTENT_AFTER_MS
}

export const entranceDelay = (): number =>
  prefersReducedMotion() ? 0 : Math.max(0, contentAt - performance.now())

/** How long this component should wait before it starts to move, fixed when it mounts. */
export function useEntranceDelay(): number {
  return useState(entranceDelay)[0]
}
