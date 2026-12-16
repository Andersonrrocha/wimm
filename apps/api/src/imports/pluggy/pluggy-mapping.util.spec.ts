import { TransactionKind } from '@wimm/shared'
import type { PluggyTransaction } from './pluggy-client'
import { mapPluggyTransactions, utcNoonOfDate } from './pluggy-mapping.util'

function tx(over: Partial<PluggyTransaction>): PluggyTransaction {
  return {
    id: 'pluggy-id',
    date: '2026-11-03T03:00:00.000Z',
    description: 'Groceries',
    amount: 100,
    currencyCode: 'BRL',
    type: 'DEBIT',
    status: 'POSTED',
    ...over,
  }
}

const bill = {
  id: 'bill-nov',
  dueDate: '2026-11-15T00:00:00.000Z',
  billClosingDate: '2026-11-05T00:00:00.000Z',
  totalAmount: 100,
}

describe('mapPluggyTransactions', () => {
  it('takes the kind from type, not from the sign of amount', () => {
    const { rows } = mapPluggyTransactions({
      accountType: 'BANK',
      accountCurrencyCode: 'BRL',
      transactions: [
        tx({ type: 'DEBIT', amount: -50 }),
        tx({ type: 'CREDIT', amount: 70, description: 'Salary' }),
        tx({ type: 'CREDIT', amount: -30, description: 'Card payment' }),
      ],
      bills: [],
    })
    expect(rows.map((r) => [r.kind, r.amountAbs])).toEqual([
      [TransactionKind.EXPENSE, 50],
      [TransactionKind.INCOME, 70],
      [TransactionKind.INCOME, 30],
    ])
  })

  it('stores each row at UTC noon of its calendar day', () => {
    const { rows } = mapPluggyTransactions({
      accountType: 'BANK',
      accountCurrencyCode: 'BRL',
      transactions: [tx({ date: '2026-11-03T03:00:00.000Z' })],
      bills: [],
    })
    expect(rows[0]!.occurredAt.toISOString()).toBe('2026-11-03T12:00:00.000Z')
    expect(utcNoonOfDate('garbage')).toBeNull()
  })

  it('leaves pending rows out and says how many', () => {
    const { rows, warnings } = mapPluggyTransactions({
      accountType: 'CREDIT',
      accountCurrencyCode: 'BRL',
      transactions: [tx({ status: 'PENDING' }), tx({ status: 'PENDING' }), tx({})],
      bills: [],
    })
    expect(rows).toHaveLength(1)
    expect(warnings).toEqual([
      expect.objectContaining({ code: 'pluggy_pending_skipped', severity: 'info' }),
    ])
    expect(warnings[0]!.message).toContain('2 pending')
  })

  it('uses the amount in the account currency for foreign rows, and skips one without it', () => {
    const { rows, warnings } = mapPluggyTransactions({
      accountType: 'CREDIT',
      accountCurrencyCode: 'BRL',
      transactions: [
        tx({ currencyCode: 'USD', amount: 10, amountInAccountCurrency: 55.123, description: 'Subscription' }),
        tx({ currencyCode: 'USD', amount: 10, amountInAccountCurrency: null, description: 'Other' }),
      ],
      bills: [],
    })
    expect(rows).toHaveLength(1)
    expect(rows[0]!.amountAbs).toBe(55.12)
    expect(warnings.map((w) => w.code)).toEqual(['pluggy_foreign_amount_missing'])
  })

  it("puts a card row on its bill's due and closing dates, and keeps installments", () => {
    const { rows, warnings } = mapPluggyTransactions({
      accountType: 'CREDIT',
      accountCurrencyCode: 'BRL',
      transactions: [
        tx({ creditCardMetadata: { billId: 'bill-nov', installmentNumber: 2, totalInstallments: 10 } }),
        tx({ creditCardMetadata: { billId: 'bill-gone', installmentNumber: 1, totalInstallments: 1 } }),
      ],
      bills: [bill],
    })
    expect(rows[0]).toMatchObject({
      installmentCurrent: 2,
      installmentTotal: 10,
      statementBilling: { paymentDueDate: '2026-11-15', statementClosingDate: '2026-11-05' },
    })
    expect(rows[1]!.statementBilling).toBeUndefined()
    expect(rows[1]!.installmentTotal).toBeUndefined()
    expect(warnings.map((w) => w.code)).toEqual(['pluggy_bill_missing'])
  })

  it('ignores card metadata on a bank account', () => {
    const { rows } = mapPluggyTransactions({
      accountType: 'BANK',
      accountCurrencyCode: 'BRL',
      transactions: [tx({ creditCardMetadata: { billId: 'bill-nov', installmentNumber: 2, totalInstallments: 3 } })],
      bills: [bill],
    })
    expect(rows[0]!.statementBilling).toBeUndefined()
    expect(rows[0]!.installmentCurrent).toBeUndefined()
  })

  it('warns about and skips an unreadable row', () => {
    const { rows, warnings } = mapPluggyTransactions({
      accountType: 'BANK',
      accountCurrencyCode: 'BRL',
      transactions: [tx({ type: 'OTHER' }), tx({ description: ' ', category: null })],
      bills: [],
    })
    expect(rows).toHaveLength(0)
    expect(warnings.map((w) => w.code)).toEqual(['pluggy_row_unreadable', 'pluggy_row_unreadable'])
  })
})
