/**
 * Money as dots, grouped by where it is going. Pure geometry: the component
 * only places what comes out of here, so a dot that changes group can travel.
 */

/** Enough to feel like a quantity, few enough to stay readable. */
const MAX_DOTS = 170
const STEPS = [1, 2, 5]
const ROWS = 5
const MAX_GAP = 28
const MIN_GAP = 14
const MIN_GROUP_WIDTH = 118
const MIN_PITCH = 8
const MAX_PITCH = 17
const DOT_RATIO = 0.7
/** Room above the dots for the name, the amount and a note. */
const LABEL_HEIGHT = 66
const ROW_GAP = 14

export interface DotGroupInput {
  key: string
  value: number
}

export interface DotSpot {
  group: string
  x: number
  y: number
  /** Owed, but there is no money for it yet. */
  uncovered: boolean
}

export interface DotLayout {
  /** What one dot is worth. */
  unit: number
  size: number
  height: number
  groups: Array<{ key: string; x: number; y: number }>
  spots: DotSpot[]
}

export interface PlacedDot extends DotSpot {
  id: number
  /** It came from another group. */
  moved: boolean
}

/** Smallest 1/2/5 x 10^n (from 10 up) that keeps `total` within `maxDots`. */
export function dotUnit(total: number, maxDots = MAX_DOTS): number {
  for (let magnitude = 10; ; magnitude *= 10) {
    for (const step of STEPS) {
      if (total <= step * magnitude * maxDots) return step * magnitude
    }
  }
}

/** `missing` is how much of what is owed the balance does not reach. */
export function layoutDots(groups: DotGroupInput[], width: number, missing = 0): DotLayout {
  const value = groups.reduce((sum, g) => sum + g.value, 0)
  const count = (unit: number): { key: string; count: number }[] =>
    groups.map((g) => ({
      key: g.key,
      count: g.value > 0 ? Math.max(1, Math.round(g.value / unit)) : 0,
    }))
  const widthOf = (dots: number, pitch: number): number =>
    Math.max(Math.ceil(dots / ROWS) * pitch, MIN_GROUP_WIDTH)
  const totalWidth = (pitch: number, gap: number): number =>
    counted.reduce((sum, g) => sum + widthOf(g.count, pitch) + gap, -gap)

  let unit = dotUnit(value)
  let counted = count(unit)
  // One huge group would push the others to a second line: worth more per dot, then.
  const names = groups.length * (MIN_GROUP_WIDTH + MIN_GAP) - MIN_GAP
  for (let dots = MAX_DOTS / 2; names <= width && totalWidth(MIN_PITCH, MIN_GAP) > width; dots /= 2) {
    unit = dotUnit(value, dots)
    counted = count(unit)
  }

  // Tighter before taller: a new row would push the page under the user's hands.
  let pitch = MAX_PITCH
  while (pitch > MIN_PITCH && totalWidth(pitch, MAX_GAP) > width) pitch -= 0.25
  let gap = MAX_GAP
  while (gap > MIN_GAP && totalWidth(pitch, gap) > width) gap -= 1

  const total = counted.reduce((sum, g) => sum + g.count, 0)
  const firstUncovered = total - (missing > 0 ? Math.max(1, Math.round(missing / unit)) : 0)
  const spots: DotSpot[] = []
  const placed: DotLayout['groups'] = []
  let x = 0
  let y = 0
  for (const g of counted) {
    const groupWidth = widthOf(g.count, pitch)
    if (x > 0 && x + groupWidth > width) {
      x = 0
      y += LABEL_HEIGHT + ROWS * pitch + ROW_GAP
    }
    placed.push({ key: g.key, x, y })
    // Column by column, so taking money away eats the group from its right end.
    for (let i = 0; i < g.count; i++) {
      spots.push({
        group: g.key,
        x: x + Math.floor(i / ROWS) * pitch,
        y: y + LABEL_HEIGHT + (i % ROWS) * pitch,
        uncovered: spots.length >= firstUncovered,
      })
    }
    x += groupWidth + gap
  }
  return {
    unit,
    size: Math.round(pitch * DOT_RATIO * 2) / 2,
    // As tall with small dots as with big ones, so what is below stays put.
    height: counted.length > 0 ? y + LABEL_HEIGHT + ROWS * MAX_PITCH : 0,
    groups: placed,
    spots,
  }
}

/**
 * Gives every spot a dot. Dots stay in their group while it has room; only
 * the ones left over change group, and only what is still missing is new.
 */
export function assignDots(previous: PlacedDot[], spots: DotSpot[]): PlacedDot[] {
  const waiting = new Map<string, DotSpot[]>()
  for (const spot of spots) {
    const queue = waiting.get(spot.group)
    if (queue) queue.push(spot)
    else waiting.set(spot.group, [spot])
  }
  const placed: PlacedDot[] = []
  const spare: number[] = []
  let nextId = 0
  for (const dot of previous) {
    nextId = Math.max(nextId, dot.id + 1)
    const spot = waiting.get(dot.group)?.shift()
    if (spot) placed.push({ ...spot, id: dot.id, moved: false })
    else spare.push(dot.id)
  }
  for (const spot of [...waiting.values()].flat()) {
    const id = spare.pop()
    placed.push({ ...spot, id: id ?? nextId++, moved: id !== undefined })
  }
  // A stable order keeps the elements in place, or their transition would restart.
  return placed.sort((a, b) => a.id - b.id)
}
