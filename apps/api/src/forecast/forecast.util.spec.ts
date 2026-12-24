import { RecurrenceEndMode, RecurrenceFrequency, SourceType, TransactionKind } from '@wimm/shared'
import {
  computeForecast,
  type ForecastInput,
  type ForecastRecurrence,
  type ForecastSource,
  type ForecastTransaction,
} from './forecast.util'

const at = (day: string, time = '12:00:00') => new Date(`${day}T${time}.000Z`)
const TODAY = '2026-06-10'
const NOW = at(TODAY, '15:00:00')

const account = (over: Partial<ForecastSource> = {}): ForecastSource => ({
  id: 'acc',
  name: 'Account',
  type: SourceType.BANK_ACCOUNT,
  closingDay: null,
  dueDay: null,
  balanceCents: 100_000,
  balanceAsOf: at('2026-06-08', '00:00:00'),
  balanceSetAt: at('2026-06-08', '15:00:00'),
  ...over,
})
// Closes on the 20th, due on the 28th.
const card = (over: Partial<ForecastSource> = {}): ForecastSource =>
  account({
    id: 'card',
    name: 'Card',
    type: SourceType.CREDIT_CARD,
    closingDay: 20,
    dueDay: 28,
    balanceCents: null,
    balanceAsOf: null,
    balanceSetAt: null,
    ...over,
  })
const tx = (over: Partial<ForecastTransaction> = {}): ForecastTransaction => ({
  sourceId: 'acc',
  kind: TransactionKind.EXPENSE,
  amountCents: 1_000,
  description: 'row',
  occurredAt: at('2026-06-09'),
  createdAt: at('2026-06-09', '13:00:00'),
  isManual: true,
  transferId: null,
  billingCycleMonth: null,
  billingCycleYear: null,
  expectedDueDate: null,
  installmentCurrent: null,
  installmentTotal: null,
  ...over,
})
const purchase = (month: number, amountCents: number, over: Partial<ForecastTransaction> = {}) =>
  tx({
    sourceId: 'card',
    amountCents,
    billingCycleMonth: month,
    billingCycleYear: 2026,
    expectedDueDate: new Date(Date.UTC(2026, month - 1, 28)),
    ...over,
  })
const rule = (over: Partial<ForecastRecurrence> = {}): ForecastRecurrence => ({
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
  amountCents: 300_000,
  description: 'Salary',
  startDate: at('2026-01-25'),
})
const run = (over: Partial<ForecastInput> = {}) =>
  computeForecast({
    today: TODAY,
    now: NOW,
    sources: [account(), card()],
    transactions: [],
    recurrences: [],
    generatedFingerprints: new Set(),
    cardPayments: [],
    ...over,
  })

describe('computeForecast', () => {
  describe('balance line', () => {
    it('goes back from the balance today through what is recorded', () => {
      const r = run({
        transactions: [
          tx({ occurredAt: at('2026-06-09'), amountCents: 1_000 }),
          tx({ occurredAt: at('2026-06-05'), amountCents: 20_000, isManual: false }),
          // A purchase on a card does not move the account.
          purchase(6, 7_000, { occurredAt: at('2026-06-05') }),
        ],
      })
      const on = (date: string) => r.history.find((p) => p.date === date)?.balance
      expect(r.history).toHaveLength(24)
      expect(r.history[23]!.date).toBe('2026-06-09')
      expect(on('2026-06-09')).toBe(r.balance)
      expect(on('2026-06-08')).toBe('1000.00')
      expect(on('2026-06-04')).toBe('1200.00')
    })

    it('tells what the accounts hold after each event', () => {
      const r = run({ recurrences: [rule(), salary] })
      expect(r.events.slice(0, 2).map((e) => [e.description, e.balanceAfter])).toEqual([
        ['Rent', '950.00'],
        ['Salary', '3950.00'],
      ])
    })

    it('has no line and no running balance while the balance is unknown', () => {
      const r = run({ sources: [account({ balanceCents: null })], recurrences: [rule()] })
      expect(r.history).toEqual([])
      expect(r.events[0]!.balanceAfter).toBeNull()
    })
  })

  describe('balance today', () => {
    it('adds what was recorded after the balance was stated', () => {
      const r = run({
        transactions: [tx(), tx({ kind: TransactionKind.INCOME, amountCents: 2_500 })],
      })
      expect(r.balance).toBe('1015.00')
      expect(r.accounts).toEqual([
        { sourceId: 'acc', name: 'Account', balance: '1015.00', balanceAsOf: '2026-06-08' },
      ])
    })

    it('ignores rows the stated balance already holds', () => {
      const r = run({
        transactions: [
          // Older, imported later.
          tx({ occurredAt: at('2026-06-05'), isManual: false }),
          // Same day, imported later: most likely before the user looked.
          tx({ occurredAt: at('2026-06-08'), isManual: false }),
          // Same day, already recorded when the balance was stated.
          tx({ occurredAt: at('2026-06-08', '11:00:00'), createdAt: at('2026-06-08', '11:00:00') }),
        ],
      })
      expect(r.balance).toBe('1000.00')
    })

    it('counts a row typed in later on the stated day', () => {
      const r = run({
        transactions: [
          tx({ occurredAt: at('2026-06-08', '18:00:00'), createdAt: at('2026-06-08', '18:00:00') }),
        ],
      })
      expect(r.balance).toBe('990.00')
    })

    it('treats an evening row that is already tomorrow in UTC as past', () => {
      const r = run({
        now: at('2026-06-11', '01:30:00'),
        transactions: [tx({ occurredAt: at('2026-06-11', '01:00:00') })],
      })
      expect(r.balance).toBe('990.00')
      expect(r.events).toEqual([])
    })

    it('counts rows without a source, and transfer legs', () => {
      const r = run({ transactions: [tx({ sourceId: null }), tx({ transferId: 't' })] })
      expect(r.balance).toBe('980.00')
    })

    it('accepts zero and negative balances as known', () => {
      expect(run({ sources: [account({ balanceCents: 0 })] }).free).toBe('0.00')
      const r = run({ sources: [account({ balanceCents: -5_000 })] })
      expect(r.free).toBe('-50.00')
      expect(r.freePerDay).toBe('0.00')
      expect(r.firstNegativeDate).toBe(TODAY)
    })

    it('has no free amount without a stated balance, but still lists what is ahead', () => {
      const r = run({
        sources: [account({ balanceCents: null, balanceAsOf: null, balanceSetAt: null }), card()],
        transactions: [purchase(6, 7_000)],
        recurrences: [rule()],
      })
      expect(r).toMatchObject({ balance: null, free: null, freePerDay: null, series: [], lowest: null })
      expect(r.billsTotal).toBe('70.00')
      expect(r.commitmentsTotal).toBe('50.00')
    })

    it('leaves an account without a balance out of both sides', () => {
      const r = run({
        sources: [
          account(),
          account({ id: 'b', name: 'B', balanceCents: null, balanceAsOf: null, balanceSetAt: null }),
        ],
        transactions: [tx({ sourceId: 'b' })],
        recurrences: [rule({ sourceId: 'b' })],
      })
      expect(r.free).toBe('1000.00')
      expect(r.accounts.map((a) => a.balance)).toEqual(['1000.00', null])
    })
  })

  describe('card bills', () => {
    it('takes purchases already made out of the free amount, refunds back in', () => {
      const r = run({
        transactions: [
          purchase(6, 20_000),
          purchase(6, 3_000, { kind: TransactionKind.INCOME }),
        ],
      })
      expect(r.free).toBe('830.00')
      expect(r.bills).toHaveLength(1)
      expect(r.bills[0]).toMatchObject({
        closingDate: '2026-06-20',
        dueDate: '2026-06-28',
        status: 'OPEN',
        total: '170.00',
        remaining: '170.00',
      })
    })

    it('keeps installments of later bills apart, but on the balance line', () => {
      const r = run({ transactions: [purchase(6, 1_000), purchase(7, 1_000), purchase(8, 1_000)] })
      expect(r.billsTotal).toBe('10.00')
      expect(r.laterBillsTotal).toBe('20.00')
      expect(r.free).toBe('990.00')
      // August is past the horizon (end of July).
      expect(r.series.at(-1)).toEqual({ date: '2026-07-31', balance: '980.00' })
    })

    it('does not charge a bill that was already paid', () => {
      const paid = run({
        today: '2026-06-24',
        now: at('2026-06-24'),
        transactions: [
          purchase(6, 20_000),
          tx({ occurredAt: at('2026-06-22'), createdAt: at('2026-06-22'), amountCents: 20_000, transferId: 't' }),
        ],
        cardPayments: [{ cardId: 'card', amountCents: 20_000, paidAt: at('2026-06-22') }],
      })
      expect(paid.balance).toBe('800.00')
      expect(paid.free).toBe('800.00')
      expect(paid.bills[0]).toMatchObject({ status: 'CLOSED', paid: '200.00', remaining: '0.00' })
      expect(paid.events).toEqual([])
    })

    it('charges only the rest of a partly paid bill', () => {
      const r = run({
        today: '2026-06-24',
        now: at('2026-06-24'),
        transactions: [purchase(6, 20_000)],
        cardPayments: [{ cardId: 'card', amountCents: 5_000, paidAt: at('2026-06-22') }],
      })
      expect(r.bills[0]!.remaining).toBe('150.00')
    })

    it('does not take a late payment of the last bill off the open one', () => {
      const r = run({
        transactions: [purchase(6, 20_000)],
        cardPayments: [{ cardId: 'card', amountCents: 9_000, paidAt: at('2026-06-02') }],
      })
      expect(r.bills[0]!.remaining).toBe('200.00')
    })

    it('keeps a bill due since the balance was stated until a payment shows up', () => {
      const input = { today: '2026-06-30', now: at('2026-06-30'), transactions: [purchase(6, 20_000)] }
      const r = run(input)
      expect(r.bills[0]).toMatchObject({ status: 'OVERDUE', remaining: '200.00' })
      expect(r.free).toBe('800.00')
      // A balance stated after the due date already reflects the payment.
      const restated = run({ ...input, sources: [account({ balanceAsOf: at('2026-06-29') }), card()] })
      expect(restated.bills).toEqual([])
    })

    it('puts a recurring charge on the bill it will land on', () => {
      const r = run({ recurrences: [rule({ sourceId: 'card', description: 'Streaming' })] })
      expect(r.bills[0]!.items).toEqual([
        expect.objectContaining({ date: '2026-06-15', description: 'Streaming', expected: true }),
      ])
      expect(r.commitmentsTotal).toBe('0.00')
    })
  })

  describe('until the next income', () => {
    it('reserves account expenses before it, not after', () => {
      const r = run({
        recurrences: [
          rule(),
          rule({ id: 'late', description: 'Gym', startDate: at('2026-01-27'), amountCents: 700 }),
          salary,
        ],
      })
      expect(r.nextIncome).toMatchObject({ date: '2026-06-25', description: 'Salary', amount: '3000.00' })
      expect(r.until).toBe('2026-06-25')
      expect(r.commitments.map((c) => c.description)).toEqual(['Rent'])
      expect(r.free).toBe('950.00')
      // 15 days, the salary day not included.
      expect(r.freePerDay).toBe('63.33')
    })

    it('falls back to the end of the month, inclusive', () => {
      const r = run({ recurrences: [rule({ startDate: at('2026-01-30') })] })
      expect(r.nextIncome).toBeNull()
      expect(r.until).toBe('2026-06-30')
      expect(r.commitmentsTotal).toBe('50.00')
    })

    it('does not count an occurrence that is already a transaction', () => {
      const r = run({
        transactions: [tx({ occurredAt: at('2026-06-15'), amountCents: 5_000, isManual: false })],
        recurrences: [rule()],
        generatedFingerprints: new Set(['recurrence:rec:2026-06-15']),
      })
      expect(r.commitmentsTotal).toBe('50.00')
    })

    it('stops a rule at its end date', () => {
      const r = run({
        recurrences: [
          rule({ endMode: RecurrenceEndMode.UNTIL_DATE, endDate: at('2026-06-14', '00:00:00') }),
        ],
      })
      expect(r.events).toEqual([])
    })
  })

  it('draws the balance line and finds its lowest and first negative day', () => {
    const r = run({
      transactions: [purchase(6, 120_000)],
      recurrences: [rule(), { ...salary, startDate: at('2026-01-05') }],
    })
    expect(r.series[0]).toEqual({ date: TODAY, balance: '1000.00' })
    expect(r.series).toHaveLength(52)
    expect(r.firstNegativeDate).toBe('2026-06-28')
    expect(r.lowest).toEqual({ date: '2026-06-28', balance: '-250.00' })
    expect(r.series.find((p) => p.date === '2026-07-05')!.balance).toBe('2750.00')
  })
})
