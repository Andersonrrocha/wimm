/** Position in the page, in CSS pixels. */
export interface Rect {
  x: number
  y: number
  w: number
  h: number
}

/** One plate on the move: where it was, and which of the new plates it becomes. */
export interface PlatePair {
  from: Rect
  to: number
}

const MOVE_MS = 340
const STAGGER_MS = 14
const STAGGERED = 8
export const MORPH_MS = MOVE_MS + STAGGER_MS * STAGGERED
const MAX_GOO = 22

const overlap = (a: Rect, b: Rect): number =>
  Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) *
  Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y))

const distance = (a: Rect, b: Rect): number =>
  Math.hypot(a.x + a.w / 2 - b.x - b.w / 2, a.y + a.h / 2 - b.y - b.h / 2)

/** The one sharing the most area; the closest when none overlaps. */
function nearest(rect: Rect, among: Rect[]): number {
  let best = 0
  for (let i = 1; i < among.length; i++) {
    const gain = overlap(rect, among[i]!) - overlap(rect, among[best]!)
    if (gain > 0 || (gain === 0 && distance(rect, among[i]!) < distance(rect, among[best]!))) {
      best = i
    }
  }
  return best
}

/**
 * Every new plate comes out of an old one, and every old plate that is left
 * over flows into a neighbour, so nothing appears or disappears.
 */
export function pairPlates(from: Rect[], to: Rect[]): PlatePair[] {
  if (from.length === 0 || to.length === 0) return []
  const used = new Set<number>()
  const pairs = to.map((rect, index) => {
    const source = nearest(rect, from)
    used.add(source)
    return { from: from[source]!, to: index }
  })
  from.forEach((rect, i) => {
    if (!used.has(i)) pairs.push({ from: rect, to: nearest(rect, to) })
  })
  return pairs
}

/** Settles with a barely visible overshoot. */
const spring = (t: number): number =>
  t <= 0 ? 0 : t >= 1 ? 1 : 1 - Math.exp(-7 * t) * (Math.cos(5 * t) + 1.4 * Math.sin(5 * t))

/** The plates `elapsed` ms into the morph; `to` is read live, so it may move. */
export function platesAt(pairs: PlatePair[], to: Rect[], elapsed: number): Rect[] {
  return pairs.map((pair, i) => {
    const a = pair.from
    const b = to[pair.to] ?? a
    const t = spring((elapsed - Math.min(i, STAGGERED) * STAGGER_MS) / MOVE_MS)
    const mix = (p: number, q: number): number => p + (q - p) * t
    return { x: mix(a.x, b.x), y: mix(a.y, b.y), w: mix(a.w, b.w), h: mix(a.h, b.h) }
  })
}

/** How far apart two plates still pull on each other: none, then a lot, then none. */
export function gooAt(elapsed: number): number {
  const t = Math.min(1, Math.max(0, (elapsed / MORPH_MS) * 1.15))
  return t >= 1 ? 0 : MAX_GOO * Math.sin(Math.PI * t ** 0.78) ** 0.8
}

/** One sheet covering them all: what the first screen splits out of. */
export function hull(rects: Rect[]): Rect[] {
  if (rects.length === 0) return []
  const x = Math.min(...rects.map((r) => r.x))
  const y = Math.min(...rects.map((r) => r.y))
  const right = Math.max(...rects.map((r) => r.x + r.w))
  const bottom = Math.max(...rects.map((r) => r.y + r.h))
  return [{ x, y, w: right - x, h: bottom - y }]
}
