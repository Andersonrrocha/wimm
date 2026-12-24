import type { ForecastResponse } from '@wimm/shared'

/** Few enough to be counted at a glance, on at most a few rows. */
const MAX_DOTS = 100
const STEPS = [1, 2, 5]

export const FREE_GROUP = 'free'
export const COMMITMENTS_GROUP = 'commitments'

export interface ForecastDot {
  /** `free`, `commitments`, or a bill's key. */
  group: string
  /** Owed, but the balance does not reach it. */
  uncovered: boolean
}

export function billKey(bill: { sourceId: string; dueDate: string }): string {
  return `${bill.sourceId}:${bill.dueDate}`
}

/** Smallest 1/2/5 x 10^n worth per dot that keeps the total within `MAX_DOTS`. */
export function dotUnit(total: number): number {
  for (let magnitude = 1; ; magnitude *= 10) {
    for (const step of STEPS) {
      if (total <= step * magnitude * MAX_DOTS) return step * magnitude
    }
  }
}

/**
 * The balance as dots: free ones first, then what each bill and the account
 * expenses already took. When more is owed than there is, the dots past the
 * balance are marked `uncovered`.
 */
export function forecastDots(
  forecast: Pick<ForecastResponse, 'free' | 'bills' | 'commitmentsTotal'>,
): { unit: number; dots: ForecastDot[] } {
  if (forecast.free === null) return { unit: 1, dots: [] }
  const free = Number(forecast.free)
  const groups = [
    { group: FREE_GROUP, value: Math.max(0, free) },
    ...forecast.bills.map((b) => ({ group: billKey(b), value: Number(b.remaining) })),
    { group: COMMITMENTS_GROUP, value: Number(forecast.commitmentsTotal) },
  ].filter((g) => g.value > 0)

  const unit = dotUnit(groups.reduce((sum, g) => sum + g.value, 0))
  const dots = groups.flatMap(({ group, value }) =>
    Array.from({ length: Math.max(1, Math.round(value / unit)) }, () => ({ group, uncovered: false })),
  )
  if (free < 0) {
    const short = Math.min(dots.length, Math.max(1, Math.round(-free / unit)))
    for (const dot of dots.slice(-short)) dot.uncovered = true
  }
  return { unit, dots }
}
