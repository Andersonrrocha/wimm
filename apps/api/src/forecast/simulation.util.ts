import {
  calculateCreditCardBillingCycleContext,
  fromCents,
  SourceType,
  TransactionKind,
  type ForecastSimulationResponse,
  type SimulationVerdict,
} from '@wimm/shared'
import { toUtcDateKey } from '../recurrences/recurrence-dates'
import { resolveTransactionBillingFields } from '../transactions/transaction-billing.util'
import {
  addDays,
  computeForecast,
  endOfMonth,
  type ForecastInput,
  type ForecastSource,
  type ForecastTransaction,
} from './forecast.util'

/**
 * Whether a purchase fits, answered by running the forecast again with rows
 * that do not exist: the purchase itself and, separately, everyday spending
 * going on as usual. What is certain and what is an average are never mixed.
 */

export type SimulatedPurchase = {
  source: ForecastSource
  amountCents: number
  installments: number
}

/** A past row that counts as everyday spending, whatever paid for it. */
export type EverydayRow = {
  sourceId: string | null
  kind: TransactionKind
  amountCents: number
  occurredAt: Date
}

const noon = (day: string): Date => new Date(`${day}T12:00:00.000Z`)

function hypothetical(
  source: ForecastSource | null,
  day: string,
  amountCents: number,
  billingDay: string = day,
): ForecastTransaction {
  return {
    sourceId: source?.id ?? null,
    kind: TransactionKind.EXPENSE,
    amountCents,
    description: '',
    occurredAt: noon(day),
    createdAt: noon(day),
    isManual: true,
    transferId: null,
    installmentCurrent: null,
    installmentTotal: null,
    simulated: true,
    ...resolveTransactionBillingFields(source, noon(billingDay)),
  }
}

/** One row per installment; the cents that do not divide go on the first. */
export function purchaseRows(purchase: SimulatedPurchase, today: string): ForecastTransaction[] {
  const { source, amountCents, installments } = purchase
  if (source.type !== SourceType.CREDIT_CARD) return [hypothetical(source, today, amountCents)]
  const each = Math.floor(amountCents / installments)
  const first = calculateCreditCardBillingCycleContext(noon(today), source.closingDay!, source.dueDay!)
  return Array.from({ length: installments }, (_, i) => {
    // The 1st never comes after the closing day, so it names its month's cycle.
    const cycle = new Date(Date.UTC(first.billingCycleYear, first.billingCycleMonth - 1 + i, 1))
    return {
      ...hypothetical(
        source,
        today,
        i === 0 ? amountCents - each * (installments - 1) : each,
        toUtcDateKey(cycle),
      ),
      installmentCurrent: installments > 1 ? i + 1 : null,
      installmentTotal: installments > 1 ? installments : null,
    }
  })
}

/** Average monthly spending per source, over the months that have any. */
export function everydayByMonth(rows: EverydayRow[]): Map<string | null, number> {
  const months = new Set(rows.map((r) => toUtcDateKey(r.occurredAt).slice(0, 7))).size
  const totals = new Map<string | null, number>()
  for (const r of rows) {
    const cents = r.kind === TransactionKind.EXPENSE ? r.amountCents : -r.amountCents
    totals.set(r.sourceId, (totals.get(r.sourceId) ?? 0) + cents)
  }
  return new Map(
    [...totals].flatMap(([id, total]) =>
      total > 0 ? [[id, Math.round(total / months)] as const] : [],
    ),
  )
}

/** That average spread over the days after today, each source paying its share. */
function everydayRows(
  monthly: Map<string | null, number>,
  sources: ForecastSource[],
  today: string,
  until: string,
): ForecastTransaction[] {
  const rows: ForecastTransaction[] = []
  for (const [id, cents] of monthly) {
    const source = sources.find((s) => s.id === id) ?? null
    if (id !== null && !source) continue
    // Without its days a card has no bill to put the spending on.
    if (source?.type === SourceType.CREDIT_CARD && (!source.closingDay || !source.dueDay)) continue
    const perDay = Math.round((cents * 12) / 365)
    for (let day = addDays(today, 1); day <= until; day = addDays(day, 1)) {
      rows.push(hypothetical(source, day, perDay))
    }
  }
  return rows
}

export function simulatePurchase(
  input: ForecastInput,
  purchase: SimulatedPurchase,
  everyday: EverydayRow[],
): ForecastSimulationResponse {
  const { today, transactions } = input
  const added = purchaseRows(purchase, today)
  const leavesOn = (t: ForecastTransaction): string =>
    toUtcDateKey(t.expectedDueDate ?? t.occurredAt)
  const forecast = computeForecast({ ...input, transactions: [...transactions, ...added] })

  // Far enough to see the last installment being paid.
  const lastMonth = endOfMonth(leavesOn(added[added.length - 1]!))
  const horizonEnd = lastMonth > forecast.horizonEnd ? lastMonth : forecast.horizonEnd
  const negativeWith = (extra: ForecastTransaction[]): string | null =>
    computeForecast({ ...input, horizonEnd, transactions: [...transactions, ...extra] })
      .firstNegativeDate

  const monthly = everydayByMonth(everyday)
  const usual = everydayRows(monthly, input.sources, today, horizonEnd)
  const perMonth = [...monthly.values()].reduce((a, b) => a + b, 0)

  const isCard = purchase.source.type === SourceType.CREDIT_CARD
  const unknown =
    forecast.free === null || (!isCard && purchase.source.balanceCents === null)

  let verdict: SimulationVerdict = 'UNKNOWN'
  let negativeDate: string | null = null
  let negativeDateWithout: string | null = null
  if (!unknown) {
    const certain = negativeWith(added)
    const atUsualPace = certain ?? (usual.length > 0 ? negativeWith([...added, ...usual]) : null)
    if (certain) {
      verdict = 'NO'
      negativeDateWithout = negativeWith([])
    } else if (atUsualPace) {
      verdict = 'TIGHT'
      negativeDateWithout = negativeWith(usual)
    } else {
      verdict = Number(forecast.free) < 0 ? 'DEPENDS_ON_INCOME' : 'YES'
    }
    negativeDate = atUsualPace
  }

  return {
    verdict,
    payments: added.map((t) => ({ date: leavesOn(t), amount: fromCents(t.amountCents) })),
    negativeDate,
    negativeDateWithout,
    everydayPerMonth: perMonth > 0 ? fromCents(perMonth) : null,
    forecast,
  }
}
