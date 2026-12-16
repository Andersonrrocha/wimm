import { SourceType, TransactionKind } from '@wimm/shared'
import {
  looksLikeCardBillPayment,
  looksLikeTransfer,
  suggestTransfers,
  type CardBillCycle,
  type SuggestionCandidate,
} from './transfer-suggestions.util'

const day = (iso: string) => new Date(`${iso}T12:00:00.000Z`)

let seq = 0
function tx(partial: Partial<SuggestionCandidate>): SuggestionCandidate {
  seq += 1
  return {
    id: `t${seq}`,
    sourceId: 'checking',
    sourceType: SourceType.BANK_ACCOUNT,
    kind: TransactionKind.EXPENSE,
    amountCents: 10_000,
    occurredAt: day('2026-11-10'),
    description: 'Something',
    ...partial,
  }
}

const card = (dueIso: string, totalCents: number, sourceId = 'card'): CardBillCycle => ({
  sourceId,
  dueDate: new Date(`${dueIso}T00:00:00.000Z`),
  totalCents,
})

describe('description hints', () => {
  it('reads transfer words regardless of accents and case', () => {
    expect(looksLikeTransfer('Transferência enviada pelo Pix')).toBe(true)
    expect(looksLikeTransfer('APLICACAO AUTOMATICA CDB')).toBe(true)
    expect(looksLikeTransfer('Mercado Livre')).toBe(false)
  })

  it('reads card bill payments', () => {
    expect(looksLikeCardBillPayment('Pagamento de fatura')).toBe(true)
    expect(looksLikeCardBillPayment('PGTO CARTÃO CREDITO')).toBe(true)
    expect(looksLikeCardBillPayment('PAGAMENTO BOLETO')).toBe(false)
  })
})

describe('suggestTransfers', () => {
  it('pairs an expense and an income of the same amount on two own sources when a description hints at a transfer', () => {
    const out = tx({ description: 'Pix enviado' })
    const inc = tx({
      sourceId: 'savings',
      kind: TransactionKind.INCOME,
      occurredAt: day('2026-11-11'),
      description: 'Received',
    })
    expect(suggestTransfers([out, inc], [])).toEqual([
      {
        reason: 'MATCHING_LEGS',
        fromId: out.id,
        toId: inc.id,
        fromSourceId: 'checking',
        toSourceId: 'savings',
      },
    ])
  })

  it('pairs a checking debit with the payment credit on a card even without a hint', () => {
    const out = tx({ description: 'Debit 4431' })
    const inc = tx({
      sourceId: 'card',
      sourceType: SourceType.CREDIT_CARD,
      kind: TransactionKind.INCOME,
      description: 'Received',
    })
    expect(suggestTransfers([out, inc], [])).toHaveLength(1)
  })

  it('does not pair equal amounts that share no hint, are on the same source, or are days apart', () => {
    const plain = tx({ description: 'Store' })
    const plainIncome = tx({ sourceId: 'savings', kind: TransactionKind.INCOME, description: 'Friend' })
    expect(suggestTransfers([plain, plainIncome], [])).toEqual([])

    const sameSource = tx({ kind: TransactionKind.INCOME, description: 'Pix recebido' })
    expect(suggestTransfers([tx({ description: 'Pix' }), sameSource], [])).toEqual([])

    const late = tx({
      sourceId: 'savings',
      kind: TransactionKind.INCOME,
      occurredAt: day('2026-11-20'),
      description: 'Pix recebido',
    })
    expect(suggestTransfers([tx({ description: 'Pix' }), late], [])).toEqual([])
  })

  it('uses each transaction once, closest dates first', () => {
    const out = tx({ description: 'Pix', occurredAt: day('2026-11-10') })
    const far = tx({ sourceId: 's', kind: TransactionKind.INCOME, occurredAt: day('2026-11-12'), description: 'Pix' })
    const near = tx({ sourceId: 's', kind: TransactionKind.INCOME, occurredAt: day('2026-11-10'), description: 'Pix' })
    const result = suggestTransfers([out, far, near], [])
    expect(result).toHaveLength(1)
    expect(result[0]?.toId).toBe(near.id)
  })

  it('proposes the card bill whose imported total equals the debit, near its due date', () => {
    const debit = tx({ description: 'PAGAMENTO BOLETO', amountCents: 1_294_493, occurredAt: day('2026-11-16') })
    const result = suggestTransfers(
      [debit],
      [card('2026-11-15', 1_294_493), card('2026-12-15', 1_294_493)],
    )
    expect(result).toEqual([
      {
        reason: 'CARD_BILL_TOTAL',
        fromId: debit.id,
        toId: null,
        fromSourceId: 'checking',
        toSourceId: 'card',
        cardBill: {
          sourceId: 'card',
          dueDate: new Date('2026-11-15T00:00:00.000Z'),
          totalCents: 1_294_493,
          differenceCents: 0,
        },
      },
    ])
  })

  it('proposes the closest bill for a debit that reads like a bill payment, with the difference', () => {
    const debit = tx({ description: 'Pagamento de fatura', amountCents: 50_000, occurredAt: day('2026-12-08') })
    const result = suggestTransfers(
      [debit],
      [card('2026-12-09', 48_104, 'nubank'), card('2026-12-15', 90_000, 'banrisul')],
    )
    expect(result[0]).toMatchObject({
      reason: 'CARD_BILL_DESCRIPTION',
      toSourceId: 'nubank',
      cardBill: { totalCents: 48_104, differenceCents: 1_896 },
    })
  })

  it('ignores bills outside the payment window and debits that neither match nor read like a bill', () => {
    const early = tx({ description: 'Pagamento de fatura', occurredAt: day('2026-10-01') })
    const unrelated = tx({ description: 'Supermarket', amountCents: 12_345, occurredAt: day('2026-11-14') })
    expect(suggestTransfers([early, unrelated], [card('2026-11-15', 99_999)])).toEqual([])
  })

  it('proposes one debit per bill', () => {
    const first = tx({ amountCents: 30_000, occurredAt: day('2026-11-14') })
    const second = tx({ amountCents: 30_000, occurredAt: day('2026-11-15') })
    expect(suggestTransfers([first, second], [card('2026-11-15', 30_000)])).toHaveLength(1)
  })

  it('never proposes a card paying its own bill', () => {
    const onCard = tx({
      sourceId: 'card',
      sourceType: SourceType.CREDIT_CARD,
      description: 'Fatura',
      amountCents: 30_000,
      occurredAt: day('2026-11-14'),
    })
    expect(suggestTransfers([onCard], [card('2026-11-15', 30_000)])).toEqual([])
  })
})
