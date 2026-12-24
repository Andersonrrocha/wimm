import { format, type Locale } from 'date-fns'
import { fromIsoDate } from '../../lib/dates'

export function formatMoney(amount: string | number): string {
  return Number(amount).toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })
}

/** "5 jan" / "Jan 5": the panel puts dates inside sentences, where order matters. */
export function formatDay(isoDay: string, locale: Locale): string {
  const day = fromIsoDate(isoDay)
  if (!day) return isoDay
  return format(day, locale.code?.startsWith('pt') ? 'd MMM' : 'MMM d', { locale })
}
