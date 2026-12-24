import { format, type Locale } from 'date-fns'
import { fromIsoDate } from '../../lib/dates'

const minus = (text: string): string => text.replace('-', '−')

/** With cents, for a single purchase. */
export function formatExact(amount: string | number): string {
  return minus(
    Number(amount).toLocaleString(undefined, {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }),
  )
}

/** Without cents: a forecast is not exact to the cent, and it reads faster. */
export function formatWhole(amount: string | number): string {
  return minus((Math.round(Number(amount)) || 0).toLocaleString())
}

export function formatCurrency(amount: string | number): string {
  return minus(
    (Math.round(Number(amount)) || 0).toLocaleString(undefined, {
      style: 'currency',
      currency: 'BRL',
      maximumFractionDigits: 0,
    }),
  )
}

const isPortuguese = (locale: Locale): boolean => locale.code?.startsWith('pt') ?? false

/** "5 jan" / "Jan 5": dates go inside sentences here, where the order matters. */
export function formatDay(isoDay: string, locale: Locale): string {
  const day = fromIsoDate(isoDay)
  return day ? format(day, isPortuguese(locale) ? 'd MMM' : 'MMM d', { locale }) : isoDay
}

/** "5 de janeiro" / "January 5" */
export function formatLongDay(isoDay: string, locale: Locale): string {
  const day = fromIsoDate(isoDay)
  return day ? format(day, isPortuguese(locale) ? "d 'de' MMMM" : 'MMMM d', { locale }) : isoDay
}

/** `formatLongDay` with the year once "in March" could mean another one. */
export function formatFarDay(
  isoDay: string,
  today: string,
  locale: Locale,
  formatter = formatLongDay,
): string {
  const [year, month] = isoDay.split('-').map(Number)
  const [thisYear, thisMonth] = today.split('-').map(Number)
  const months = (year! - thisYear!) * 12 + month! - thisMonth!
  const text = formatter(isoDay, locale)
  if (year === thisYear || months < 3) return text
  return isPortuguese(locale) ? `${text} de ${year}` : `${text}, ${year}`
}
