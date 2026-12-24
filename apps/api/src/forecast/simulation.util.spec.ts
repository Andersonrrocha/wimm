import { RecurrenceEndMode, RecurrenceFrequency, SourceType, TransactionKind } from '@wimm/shared'
import {
  computeForecast,
  type ForecastInput,
  type ForecastRecurrence,
  type ForecastSource,
} from './forecast.util'
import { everydayByMonth, purchaseRows, simulatePurchase, type EverydayRow } from './simulation.util'

const at = (day: string) => new Date(`${day}T12:00:00.000Z`)
const TODAY = '2026-06-10'

const account = (over: Partial<ForecastSource> = {}): ForecastSource => ({
  id: 'acc',
  name: 'Account',
  type: SourceType.BANK_ACCOUNT,
  closingDay: null,
  dueDay: null,
  balanceCents: 100_000,
  balanceAsOf: at(TODAY),
  balanceSetAt: at(TODAY),
  ...over,
})
// Closes on the 20th, due on the 28th.
const card = account({
  id: 'card',
  name: 'Card',
  type: SourceType.CREDIT_CARD,
  closingDay: 20,
  dueDay: 28,
  balanceCents: null,
  balanceAsOf: null,
  balanceSetAt: null,
})
const rule = (over: Partial<ForecastRecurrence>): ForecastRecurrence => ({
  id: 'rec',
  kind: TransactionKind.EXPENSE,
  amountCents: 5_000,
  description: 'Rent',
  frequency: RecurrenceFrequency.MONTHLY,
  startDate: at('2026-01-15'),
  endMode: RecurrenceEndMode.INDEFINITE,
  endDate: null,
  sourceId: 'acc',
  ...over,
})
const salary = rule({
  id: 'pay',
  kind: TransactionKind.INCOME,
  amountCents: 100_000,
  description: 'Salary',
  startDate: at('2026-01-25'),
})
const input = (over: Partial<ForecastInput> = {}): ForecastInput => ({
  today: TODAY,
  now: at(TODAY),
  sources: [account(), card],
  transactions: [],
  recurrences: [],
  generatedFingerprints: new Set(),
  cardPayments: [],
  ...over,
})
const spent = (month: string, amountCents: number, over: Partial<EverydayRow> = {}): EverydayRow => ({
  sourceId: 'acc',
  kind: TransactionKind.EXPENSE,
  amountCents,
  occurredAt: at(`${month}-10`),
  ...over,
})
const simulate = (
  amountCents: number,
  {
    source = card,
    installments = 1,
    everyday = [],
    ...over
  }: Partial<ForecastInput> & {
    source?: ForecastSource
    installments?: number
    everyday?: EverydayRow[]
  } = {},
) => simulatePurchase(input(over), { source, amountCents, installments }, everyday)

describe('purchaseRows', () => {
  it('puts each installment on its own bill, across the year', () => {
    const rows = purchaseRows({ source: card, amountCents: 10_000, installments: 3 }, '2026-11-25')
    expect(rows.map((r) => [r.expectedDueDate!.toISOString().slice(0, 10), r.amountCents])).toEqual([
      ['2026-12-28', 3_334],
      ['2027-01-28', 3_333],
      ['2027-02-28', 3_333],
    ])
  })
})

describe('everydayByMonth', () => {
  it('averages over the months that have spending and nets refunds', () => {
    const monthly = everydayByMonth([
      spent('2026-04', 10_000),
      spent('2026-05', 20_000),
      spent('2026-05', 9_000, { sourceId: 'card' }),
      spent('2026-05', 5_000, { sourceId: 'card', kind: TransactionKind.INCOME }),
      spent('2026-05', 100, { sourceId: 'x', kind: TransactionKind.INCOME }),
    ])
    expect([...monthly]).toEqual([
      ['acc', 15_000],
      ['card', 2_000],
    ])
  })
})

describe('simulatePurchase', () => {
  it('fits, and only the first installment leaves what is free now', () => {
    const r = simulate(30_000, { installments: 3 })
    expect(r).toMatchObject({ verdict: 'YES', negativeDate: null, everydayPerMonth: null })
    expect(r.forecast).toMatchObject({ free: '900.00', laterBillsTotal: '200.00' })
    expect(r.forecast.bills[0]!.items[0]).toMatchObject({ simulated: true, installmentTotal: 3 })
  })

  it('shows a purchase from the account as something ahead, not as a lower balance', () => {
    const r = simulate(30_000, { source: account() })
    expect(r.forecast).toMatchObject({ balance: '1000.00', free: '700.00' })
    expect(r.forecast.events[0]).toMatchObject({
      date: TODAY,
      simulated: true,
      balanceAfter: '700.00',
    })
    expect(r.payments).toEqual([{ date: TODAY, amount: '300.00' }])
  })

  it('does not fit when what is certain already takes the accounts below zero', () => {
    expect(simulate(100_001)).toMatchObject({
      verdict: 'NO',
      negativeDate: '2026-06-28',
      negativeDateWithout: null,
    })
    expect(simulate(100_000).verdict).toBe('YES')
  })

  it('looks as far as the last installment', () => {
    // 1000 today, 400 a month: the third payment is the one that does not fit.
    const r = simulate(400_000, { installments: 10 })
    expect(r).toMatchObject({ verdict: 'NO', negativeDate: '2026-08-28' })
    expect(r.forecast.horizonEnd).toBe('2026-07-31')
  })

  it('says when the purchase is not the cause', () => {
    const rent = rule({ amountCents: 150_000 })
    const r = simulate(100, { recurrences: [rent] })
    expect(r).toMatchObject({
      verdict: 'NO',
      negativeDate: '2026-06-15',
      negativeDateWithout: '2026-06-15',
    })
  })

  it('is tight when only the everyday average takes it below zero', () => {
    const everyday = [spent('2026-05', 60_000)]
    expect(simulate(1_000, { everyday }).verdict).toBe('TIGHT')
    const r = simulate(50_000, { everyday })
    expect(r).toMatchObject({ verdict: 'TIGHT', everydayPerMonth: '600.00' })
    expect(r.negativeDate! < r.negativeDateWithout!).toBe(true)
    // The preview holds the purchase alone, never the average.
    expect(r.forecast.free).toBe('500.00')
  })

  it('charges everyday card spending when its bill is due', () => {
    const everyday = [spent('2026-05', 365_000, { sourceId: 'card' })]
    // 120 a day from the 11th: the bill closing on the 20th takes 1200 on the 28th.
    expect(simulate(100, { everyday }).negativeDate).toBe('2026-06-28')
  })

  it('depends on income when it takes money that has not arrived', () => {
    const r = simulate(150_000, { recurrences: [salary] })
    expect(r).toMatchObject({ verdict: 'DEPENDS_ON_INCOME', forecast: { free: '-500.00' } })
  })

  it('does not guess without the balance of whoever pays', () => {
    const blank = account({ id: 'other', balanceCents: null })
    const none = { sources: [blank, card] }
    expect(simulate(100, none).verdict).toBe('UNKNOWN')
    expect(simulate(100, { sources: [account(), blank], source: blank }).verdict).toBe('UNKNOWN')
  })

  it('leaves the plain forecast alone', () => {
    const before = computeForecast(input())
    simulate(30_000, { installments: 3 })
    expect(computeForecast(input())).toEqual(before)
  })
})
