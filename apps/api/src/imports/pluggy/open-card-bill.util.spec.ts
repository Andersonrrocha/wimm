import { TransactionKind } from '@wimm/shared'
import type { PluggyBill, PluggyTransaction } from './pluggy-client'
import { computeOpenCardBill, estimateOpenBillDates } from './open-card-bill.util'

// Fictitious card: closes around the 5th, due around the 15th.
const lastBill: PluggyBill = {
  id: 'bill-dec',
  dueDate: '2026-12-15T00:00:00.000Z',
  billClosingDate: '2026-12-04T00:00:00.000Z',
  totalAmount: 500,
}
const olderBill: PluggyBill = {
  id: 'bill-nov',
  dueDate: '2026-11-15T00:00:00.000Z',
  billClosingDate: '2026-11-05T00:00:00.000Z',
  totalAmount: 400,
}
const now = new Date('2026-12-16T12:00:00.000Z')

function tx(over: Partial<PluggyTransaction> & { forecast?: string | null }): PluggyTransaction {
  const { forecast = '2027-01', ...rest } = over
  return {
    id: 'x',
    date: '2026-12-10T03:00:00.000Z',
    description: 'Purchase',
    amount: 10,
    currencyCode: 'BRL',
    type: 'DEBIT',
    status: 'PENDING',
    creditCardMetadata: { billForecastDate: forecast },
    ...rest,
  }
}

function compute(transactions: PluggyTransaction[], bills: PluggyBill[] = [olderBill, lastBill]) {
  return computeOpenCardBill({
    accountCurrencyCode: 'BRL',
    transactions,
    bills,
    closingDay: 5,
    dueDay: 15,
    now,
  })!
}

describe('estimateOpenBillDates', () => {
  it('steps one month from the last closed bill', () => {
    const d = estimateOpenBillDates({ bills: [lastBill, olderBill], closingDay: 5, dueDay: 15, now })!
    expect(d.closing.toISOString().slice(0, 10)).toBe('2027-01-04')
    expect(d.due.toISOString().slice(0, 10)).toBe('2027-01-15')
    expect(d.datesFrom).toBe('LAST_BILL')
  })

  it("falls back to the card's closing and due days without a closed bill", () => {
    const d = estimateOpenBillDates({ bills: [], closingDay: 5, dueDay: 15, now })!
    expect(d.closing.toISOString().slice(0, 10)).toBe('2027-01-05')
    expect(d.due.toISOString().slice(0, 10)).toBe('2027-01-15')
    expect(d.datesFrom).toBe('SOURCE_SETTINGS')
    expect(estimateOpenBillDates({ bills: [], closingDay: null, dueDay: null, now })).toBeNull()
  })
})

describe('computeOpenCardBill', () => {
  it('sums the pending purchases forecast for the open bill, refunds subtracted', () => {
    const bill = compute([
      tx({ amount: 100, description: 'Groceries', date: '2026-12-10T03:00:00.000Z' }),
      tx({ amount: 30.5, description: 'Fuel', date: '2026-12-06T03:00:00.000Z' }),
      tx({ type: 'CREDIT', amount: -20, description: 'Refund' }),
    ])
    expect(bill.total).toBe('110.50')
    expect(bill.items.map((i) => [i.date, i.description, i.kind])).toEqual([
      ['2026-12-06', 'Fuel', TransactionKind.EXPENSE],
      ['2026-12-10', 'Groceries', TransactionKind.EXPENSE],
      ['2026-12-10', 'Refund', TransactionKind.INCOME],
    ])
    expect(bill).toMatchObject({ closingDate: '2027-01-04', dueDate: '2027-01-15', datesFrom: 'LAST_BILL' })
  })

  it('takes the pre-posted installment for this bill and leaves later ones out', () => {
    const plan = (n: number, forecast: string) =>
      tx({
        amount: 50,
        description: 'Store',
        date: `${forecast}-05T03:00:00.000Z`,
        forecast,
        creditCardMetadata: { billForecastDate: forecast, installmentNumber: n, totalInstallments: 6 },
      })
    const bill = compute([plan(3, '2027-01'), plan(4, '2027-02'), plan(5, '2027-03')])
    expect(bill.total).toBe('50.00')
    expect(bill.items).toEqual([
      expect.objectContaining({ installmentCurrent: 3, installmentTotal: 6, amount: '50.00' }),
    ])
  })

  it('leaves out rows already on a closed bill and card-side bill payments', () => {
    const bill = compute([
      tx({ status: 'POSTED', creditCardMetadata: { billId: 'bill-dec', billForecastDate: '2026-12' }, forecast: '2026-12' }),
      tx({ type: 'CREDIT', amount: -500, operationType: 'PAGAMENTO_FATURA', description: 'Payment received' }),
      tx({ type: 'CREDIT', amount: -500, category: 'Credit card payment', description: 'Payment' }),
      tx({ amount: 12 }),
    ])
    expect(bill.total).toBe('12.00')
    expect(bill.items).toHaveLength(1)
  })

  it('uses the amount in the account currency, and warns about a foreign row without it', () => {
    const bill = compute([
      tx({ currencyCode: 'USD', amount: 10, amountInAccountCurrency: 54.9 }),
      tx({ currencyCode: 'USD', amount: 10, amountInAccountCurrency: null, description: 'App' }),
    ])
    expect(bill.total).toBe('54.90')
    expect(bill.warnings.map((w) => w.code)).toEqual(['pluggy_foreign_amount_missing'])
  })

  it('without a forecast month, takes rows after the last closing up to the estimated one', () => {
    const bill = compute([
      tx({ forecast: null, creditCardMetadata: null, date: '2026-12-04T03:00:00.000Z', amount: 1 }),
      tx({ forecast: null, creditCardMetadata: null, date: '2026-12-05T03:00:00.000Z', amount: 2 }),
      tx({ forecast: null, creditCardMetadata: null, date: '2027-01-04T03:00:00.000Z', amount: 4 }),
      tx({ forecast: null, creditCardMetadata: null, date: '2027-01-05T03:00:00.000Z', amount: 8 }),
    ])
    expect(bill.total).toBe('6.00')
  })

  it('recomputes a closed bill to its total when its rows are treated as pending', () => {
    // The manual check against the real API, in miniature: the rows of the
    // November bill, fed back as if still pending with that bill as the last
    // closed one before it, add up to the bill's total.
    const rows = [
      tx({ amount: 250, forecast: '2026-11', date: '2026-10-20T03:00:00.000Z' }),
      tx({ amount: 120, forecast: '2026-11', date: '2026-11-05T03:00:00.000Z', creditCardMetadata: { billForecastDate: '2026-11', installmentNumber: 2, totalInstallments: 3 } }),
      tx({ amount: 30, forecast: '2026-11', date: '2026-10-28T03:00:00.000Z' }),
    ]
    const october: PluggyBill = {
      id: 'bill-oct',
      dueDate: '2026-10-15T00:00:00.000Z',
      billClosingDate: '2026-10-05T00:00:00.000Z',
      totalAmount: 1,
    }
    const bill = computeOpenCardBill({
      accountCurrencyCode: 'BRL',
      transactions: rows,
      bills: [october],
      closingDay: 5,
      dueDay: 15,
      now: new Date('2026-10-30T12:00:00.000Z'),
    })!
    expect(bill.closingDate).toBe('2026-11-05')
    expect(bill.total).toBe(olderBill.totalAmount.toFixed(2))
  })
})
