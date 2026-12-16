import { SourceType, TransactionKind, type TransferSuggestionReason } from '@wimm/shared'

/**
 * Finds likely transfers between the user's own sources among transactions
 * that are not linked yet. Pure: the service loads the rows, this decides.
 *
 * Nothing here links anything. Every suggestion is confirmed (or dismissed)
 * by the user, so the rules favour recall over precision, but each one needs
 * more than an equal amount to fire: a hint in the description, a card on the
 * receiving side, or a card bill whose imported total matches to the cent.
 */

export type SuggestionCandidate = {
  id: string
  sourceId: string
  /** `Source.type` as stored (TEXT + CHECK). */
  sourceType: string
  kind: string
  amountCents: number
  occurredAt: Date
  description: string
}

/** One card bill: everything imported for `sourceId` that is due on `dueDate`. */
export type CardBillCycle = {
  sourceId: string
  dueDate: Date
  /** Purchases minus refunds, transfer legs excluded. */
  totalCents: number
}

export type RawTransferSuggestion = {
  reason: TransferSuggestionReason
  fromId: string | null
  toId: string | null
  fromSourceId: string
  toSourceId: string
  cardBill?: {
    sourceId: string
    dueDate: Date
    totalCents: number
    differenceCents: number
  }
}

const DAY_MS = 86_400_000

/** Two legs of one transfer post within this many days of each other. */
export const MATCHING_LEGS_MAX_DAYS = 3
/** A bill is paid at most this many days before its due date... */
export const BILL_PAID_BEFORE_DUE_MAX_DAYS = 20
/** ...and at most this many days after it (late payment, weekend posting). */
export const BILL_PAID_AFTER_DUE_MAX_DAYS = 7

/** Upper-cased, accents stripped: bank exports mix both freely. */
export function normalizeDescription(description: string): string {
  return description
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toUpperCase()
}

const TRANSFER_HINT =
  /\b(PIX|TED|DOC|TEF|TRANSF\w*|PAGAMENTO|PAGTO|PGTO|FATURA|CARTAO|APLICACAO|RESGATE|BOLETO|MESMA TITULARIDADE|SAME PERSON|CREDIT CARD PAYMENT)\b/

const CARD_BILL_HINT = /\b(FATURA|CARTAO|CREDIT CARD)\b/

export function looksLikeTransfer(description: string): boolean {
  return TRANSFER_HINT.test(normalizeDescription(description))
}

export function looksLikeCardBillPayment(description: string): boolean {
  return CARD_BILL_HINT.test(normalizeDescription(description))
}

function daysApart(a: Date, b: Date): number {
  return Math.abs(a.getTime() - b.getTime()) / DAY_MS
}

function billWindowContains(cycle: CardBillCycle, paidAt: Date): boolean {
  const offsetDays = (paidAt.getTime() - cycle.dueDate.getTime()) / DAY_MS
  return (
    offsetDays >= -BILL_PAID_BEFORE_DUE_MAX_DAYS &&
    offsetDays <= BILL_PAID_AFTER_DUE_MAX_DAYS
  )
}

export function suggestTransfers(
  candidates: readonly SuggestionCandidate[],
  cycles: readonly CardBillCycle[],
): RawTransferSuggestion[] {
  const used = new Set<string>()
  const suggestions: Array<RawTransferSuggestion & { at: Date }> = []

  // 1. Both legs imported: an EXPENSE and an INCOME of the same amount on two
  //    different own sources, a few days apart.
  const expenses = candidates.filter((c) => c.kind === TransactionKind.EXPENSE)
  const incomes = candidates.filter((c) => c.kind === TransactionKind.INCOME)
  const pairs: Array<{ out: SuggestionCandidate; in: SuggestionCandidate; gap: number }> = []
  for (const out of expenses) {
    for (const inc of incomes) {
      if (out.amountCents !== inc.amountCents) continue
      if (out.sourceId === inc.sourceId) continue
      const gap = daysApart(out.occurredAt, inc.occurredAt)
      if (gap > MATCHING_LEGS_MAX_DAYS) continue
      const supported =
        inc.sourceType === SourceType.CREDIT_CARD ||
        looksLikeTransfer(out.description) ||
        looksLikeTransfer(inc.description)
      if (!supported) continue
      pairs.push({ out, in: inc, gap })
    }
  }
  pairs.sort(
    (a, b) => a.gap - b.gap || a.out.occurredAt.getTime() - b.out.occurredAt.getTime(),
  )
  for (const pair of pairs) {
    if (used.has(pair.out.id) || used.has(pair.in.id)) continue
    used.add(pair.out.id)
    used.add(pair.in.id)
    suggestions.push({
      reason: 'MATCHING_LEGS',
      fromId: pair.out.id,
      toId: pair.in.id,
      fromSourceId: pair.out.sourceId,
      toSourceId: pair.in.sourceId,
      at: pair.out.occurredAt,
    })
  }

  // 2. Only the paying side imported: a debit outside any card that pays one
  //    of the user's card bills. Each bill is proposed for one debit at most.
  const usedCycles = new Set<CardBillCycle>()
  const payable = cycles.filter((c) => c.totalCents > 0)
  const debits = expenses
    .filter((e) => !used.has(e.id) && e.sourceType !== SourceType.CREDIT_CARD)
    .sort((a, b) => a.occurredAt.getTime() - b.occurredAt.getTime())
  for (const debit of debits) {
    const inWindow = payable.filter(
      (c) =>
        !usedCycles.has(c) &&
        c.sourceId !== debit.sourceId &&
        billWindowContains(c, debit.occurredAt),
    )
    if (inWindow.length === 0) continue
    const byDueDistance = (a: CardBillCycle, b: CardBillCycle): number =>
      daysApart(a.dueDate, debit.occurredAt) - daysApart(b.dueDate, debit.occurredAt)

    let cycle: CardBillCycle | undefined
    let reason: TransferSuggestionReason | undefined
    const exact = inWindow.filter((c) => c.totalCents === debit.amountCents).sort(byDueDistance)
    if (exact.length > 0) {
      cycle = exact[0]
      reason = 'CARD_BILL_TOTAL'
    } else if (looksLikeCardBillPayment(debit.description)) {
      cycle = [...inWindow].sort(
        (a, b) =>
          Math.abs(a.totalCents - debit.amountCents) -
            Math.abs(b.totalCents - debit.amountCents) || byDueDistance(a, b),
      )[0]
      reason = 'CARD_BILL_DESCRIPTION'
    }
    if (!cycle || !reason) continue

    usedCycles.add(cycle)
    used.add(debit.id)
    suggestions.push({
      reason,
      fromId: debit.id,
      toId: null,
      fromSourceId: debit.sourceId,
      toSourceId: cycle.sourceId,
      cardBill: {
        sourceId: cycle.sourceId,
        dueDate: cycle.dueDate,
        totalCents: cycle.totalCents,
        differenceCents: debit.amountCents - cycle.totalCents,
      },
      at: debit.occurredAt,
    })
  }

  return suggestions
    .sort((a, b) => b.at.getTime() - a.at.getTime())
    .map(({ at: _at, ...s }) => s)
}
