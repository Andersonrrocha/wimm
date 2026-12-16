import {
  calculateCreditCardBillingCycleContext,
  TransactionKind,
  type ImportParserWarning,
  type OpenCardBill,
  type OpenCardBillItem,
} from '@wimm/shared'
import { addCalendarMonthsUtc } from '../installment-projection.util'
import type { PluggyBill, PluggyTransaction } from './pluggy-client'
import {
  accountCurrencyAmount,
  cardInstallment,
  dateOnly,
  foreignAmountMissingWarning,
} from './pluggy-mapping.util'

/**
 * The running bill of a card, before it closes. Pure: the service fetches,
 * this decides. Nothing here is stored -- pending rows are re-created by the
 * bank when the bill closes, so they only ever live in this computation.
 *
 * Which rows: those whose `creditCardMetadata.billForecastDate` (`YYYY-MM`,
 * the month the bill they are expected on closes) is the open bill's closing
 * month. Pending rows include the pre-posted installments of *several* future
 * bills, so a date window would mix bills; the forecast month does not.
 * Checked against closed bills (step 4 findings): grouping by bill matches
 * the bill total to the cent, a date window is off by up to ~2% because
 * installments are dated outside the cycle. A row without a forecast falls
 * back to "posted after the last closing, up to the estimated closing".
 *
 * Bill payments on the card side are not purchases and are left out.
 */

export type OpenBillInput = {
  accountCurrencyCode: string
  transactions: readonly PluggyTransaction[]
  /** The card's closed bills, any order. */
  bills: readonly PluggyBill[]
  /** The source's configured days, used when the bank returned no closed bill. */
  closingDay: number | null
  dueDay: number | null
  now: Date
}

export type OpenBillComputation = Pick<
  OpenCardBill,
  'closingDate' | 'dueDate' | 'datesFrom' | 'total' | 'items' | 'warnings'
>

function utcMidnight(iso: string): Date {
  return new Date(`${dateOnly(iso)}T00:00:00.000Z`)
}

function isBillPayment(t: PluggyTransaction): boolean {
  return t.operationType === 'PAGAMENTO_FATURA' || t.category === 'Credit card payment'
}

/** Estimated closing and due dates of the bill after the last closed one. */
export function estimateOpenBillDates(input: Pick<OpenBillInput, 'bills' | 'closingDay' | 'dueDay' | 'now'>):
  | { closing: Date; due: Date; lastClosing: Date | null; datesFrom: OpenCardBill['datesFrom'] }
  | null {
  const last = [...input.bills]
    .filter((b) => b.billClosingDate)
    .sort((a, b) => (a.billClosingDate! < b.billClosingDate! ? -1 : 1))
    .at(-1)
  if (last) {
    const lastClosing = utcMidnight(last.billClosingDate!)
    return {
      closing: addCalendarMonthsUtc(lastClosing, 1),
      due: addCalendarMonthsUtc(utcMidnight(last.dueDate), 1),
      lastClosing,
      datesFrom: 'LAST_BILL',
    }
  }
  if (input.closingDay == null || input.dueDay == null) return null
  // The bill a purchase made today lands on.
  const ctx = calculateCreditCardBillingCycleContext(input.now, input.closingDay, input.dueDay)
  const daysInCycleMonth = new Date(Date.UTC(ctx.billingCycleYear, ctx.billingCycleMonth, 0)).getUTCDate()
  return {
    closing: new Date(
      Date.UTC(ctx.billingCycleYear, ctx.billingCycleMonth - 1, Math.min(input.closingDay, daysInCycleMonth)),
    ),
    due: ctx.expectedDueDate,
    lastClosing: null,
    datesFrom: 'SOURCE_SETTINGS',
  }
}

export function computeOpenCardBill(input: OpenBillInput): OpenBillComputation | null {
  const dates = estimateOpenBillDates(input)
  if (!dates) return null
  const closingIso = dates.closing.toISOString().slice(0, 10)
  const closingMonth = closingIso.slice(0, 7)
  const lastClosingIso = dates.lastClosing?.toISOString().slice(0, 10) ?? null

  const items: OpenCardBillItem[] = []
  const warnings: ImportParserWarning[] = []
  let totalCents = 0

  for (const t of input.transactions) {
    // Posted rows with a bill are already on a closed bill.
    if (t.status === 'POSTED' && t.creditCardMetadata?.billId) continue
    if (isBillPayment(t)) continue

    const forecast = t.creditCardMetadata?.billForecastDate?.slice(0, 7)
    const day = dateOnly(t.date ?? '')
    const onOpenBill = forecast
      ? forecast === closingMonth
      : day <= closingIso && (lastClosingIso === null || day > lastClosingIso)
    if (!onOpenBill) continue

    const kind =
      t.type === 'DEBIT' ? TransactionKind.EXPENSE : t.type === 'CREDIT' ? TransactionKind.INCOME : null
    if (!kind) continue
    const description = (t.description ?? '').trim() || (t.category ?? '').trim() || '—'
    const amount = accountCurrencyAmount(t, input.accountCurrencyCode)
    if (amount === null) {
      warnings.push(foreignAmountMissingWarning(t, input.accountCurrencyCode, description))
      continue
    }
    if (amount < 0.01) continue

    const cents = Math.round(amount * 100)
    totalCents += kind === TransactionKind.EXPENSE ? cents : -cents
    items.push({
      date: day,
      description,
      amount: amount.toFixed(2),
      kind,
      ...(cardInstallment(t.creditCardMetadata) ?? {}),
    })
  }

  items.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
  return {
    closingDate: closingIso,
    dueDate: dates.due.toISOString().slice(0, 10),
    datesFrom: dates.datesFrom,
    total: (totalCents / 100).toFixed(2),
    items,
    warnings,
  }
}
