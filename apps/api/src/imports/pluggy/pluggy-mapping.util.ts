import {
  TransactionKind,
  type ImportParserWarning,
  type ImportStatementBilling,
} from '@wimm/shared'
import type { NormalizedLedgerRow } from '../imports.service'
import type { PluggyBill, PluggyTransaction } from './pluggy-client'

/**
 * Turns Pluggy transactions into import rows. Pure: the service fetches,
 * this decides. See the step 4 findings in
 * `docs/superpowers/plans/2026-12-16-roadmap-bank-sync-and-hosted-tier.md`.
 *
 * - Only `POSTED` rows. A card row is deleted and re-created when its bill
 *   closes (and Banrisul changes the description of a pre-posted
 *   installment), so a `PENDING` row would not dedupe against its posted self.
 * - Kind from `type`, never from the sign of `amount` (the sign convention
 *   differs between checking accounts and cards).
 * - Amount in the account's currency: `amountInAccountCurrency` for foreign
 *   rows; a foreign row without it is skipped, with a warning.
 * - Card rows with a `billId` carry that bill's due and closing dates, so
 *   each lands on the bill the bank put it on.
 */

export type PluggyImportRow = NormalizedLedgerRow & {
  statementBilling?: ImportStatementBilling
}

export type PluggyMappingInput = {
  accountType: 'BANK' | 'CREDIT'
  accountCurrencyCode: string
  transactions: readonly PluggyTransaction[]
  bills: readonly PluggyBill[]
}

/** Pluggy dates are instants; rows are stored at UTC noon of their calendar day, like statement imports. */
export function utcNoonOfDate(iso: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso)
  if (!m) return null
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12))
  return Number.isNaN(d.getTime()) ? null : d
}

export function dateOnly(iso: string): string {
  return iso.slice(0, 10)
}

/** Amount in the account currency, rounded to cents; null for a foreign row Pluggy did not convert. */
export function accountCurrencyAmount(
  t: PluggyTransaction,
  accountCurrencyCode: string,
): number | null {
  let amount: number
  if (t.currencyCode && t.currencyCode !== accountCurrencyCode) {
    if (t.amountInAccountCurrency == null) return null
    amount = Math.abs(t.amountInAccountCurrency)
  } else {
    amount = Math.abs(t.amount)
  }
  return Math.round(amount * 100) / 100
}

export function foreignAmountMissingWarning(
  t: PluggyTransaction,
  accountCurrencyCode: string,
  description: string,
): ImportParserWarning {
  return {
    code: 'pluggy_foreign_amount_missing',
    message:
      `A ${t.currencyCode} transaction came without its amount in ${accountCurrencyCode} and was skipped. ` +
      'Add it by hand from the statement.',
    rawLine: `${dateOnly(t.date)} ${description}`,
    severity: 'warning',
  }
}

/** Installment n/m from card metadata, when it describes a real plan (2..99 installments). */
export function cardInstallment(
  meta: PluggyTransaction['creditCardMetadata'],
): { installmentCurrent: number; installmentTotal: number } | null {
  const current = meta?.installmentNumber
  const total = meta?.totalInstallments
  if (
    current != null &&
    total != null &&
    Number.isInteger(current) &&
    Number.isInteger(total) &&
    total > 1 &&
    total <= 99 &&
    current >= 1 &&
    current <= total
  ) {
    return { installmentCurrent: current, installmentTotal: total }
  }
  return null
}

export function mapPluggyTransactions(input: PluggyMappingInput): {
  rows: PluggyImportRow[]
  warnings: ImportParserWarning[]
} {
  const billsById = new Map(input.bills.map((b) => [b.id, b]))
  const isCard = input.accountType === 'CREDIT'
  const rows: PluggyImportRow[] = []
  const warnings: ImportParserWarning[] = []
  let pending = 0
  const missingBillIds = new Set<string>()

  for (const t of input.transactions) {
    if (t.status !== 'POSTED') {
      pending++
      continue
    }

    const kind =
      t.type === 'DEBIT'
        ? TransactionKind.EXPENSE
        : t.type === 'CREDIT'
          ? TransactionKind.INCOME
          : null
    const occurredAt = utcNoonOfDate(t.date)
    const description = (t.description ?? '').trim() || (t.category ?? '').trim()
    if (!kind || !occurredAt || !description) {
      warnings.push({
        code: 'pluggy_row_unreadable',
        message: 'A transaction from the bank had no usable type, date or description and was skipped.',
        rawLine: `${t.date ?? '?'} ${t.type ?? '?'} ${t.description ?? ''}`.trim(),
        severity: 'warning',
      })
      continue
    }

    const amount = accountCurrencyAmount(t, input.accountCurrencyCode)
    if (amount === null) {
      warnings.push(foreignAmountMissingWarning(t, input.accountCurrencyCode, description))
      continue
    }
    if (amount < 0.01) continue

    const row: PluggyImportRow = {
      occurredAt,
      kind,
      amountAbs: amount,
      description: description.slice(0, 512),
    }

    if (isCard) {
      const meta = t.creditCardMetadata
      const installment = cardInstallment(meta)
      if (installment) Object.assign(row, installment)
      if (meta?.billId) {
        const bill = billsById.get(meta.billId)
        if (bill) {
          row.statementBilling = {
            paymentDueDate: dateOnly(bill.dueDate),
            ...(bill.billClosingDate
              ? { statementClosingDate: dateOnly(bill.billClosingDate) }
              : {}),
          }
        } else {
          missingBillIds.add(meta.billId)
        }
      }
    }

    rows.push(row)
  }

  if (missingBillIds.size > 0) {
    warnings.push({
      code: 'pluggy_bill_missing',
      message:
        `${missingBillIds.size} card bill(s) referenced by these transactions were not returned by the bank. ` +
        "Their purchases use the card's closing and due days instead.",
      severity: 'warning',
    })
  }
  if (pending > 0) {
    warnings.push({
      code: 'pluggy_pending_skipped',
      message:
        `${pending} pending transaction(s) were left out. ` +
        'They are imported once the bank posts them (for a card, when its bill closes).',
      severity: 'info',
    })
  }

  return { rows, warnings }
}
