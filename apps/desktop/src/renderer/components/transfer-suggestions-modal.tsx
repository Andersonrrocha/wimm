import { useMutation, useQueryClient } from '@tanstack/react-query'
import { ArrowRight } from 'lucide-react'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type {
  CreateTransferRequest,
  Source,
  Transaction,
  TransferSuggestion,
} from '@wimm/shared'
import { apiClient } from '../lib/api-client'
import { dateFnsLocaleForLang } from '../lib/date-fns-locale'
import { formatMediumDate } from '../lib/dates'
import { formatTransactionDescriptionForDisplay } from '../lib/format-transaction-description'
import { Badge } from './ui/badge'
import { Button } from './ui/button'
import { EmptyState } from './ui/empty-state'
import { Modal } from './ui/modal'

export const TRANSFER_SUGGESTIONS_QUERY_KEY = ['transfer-suggestions'] as const

function formatMoney(amount: string): string {
  const n = Number.parseFloat(amount)
  if (Number.isNaN(n)) return amount
  return n.toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })
}

function suggestionKey(s: TransferSuggestion): string {
  return `${s.fromTransaction?.id ?? s.fromSourceId}:${s.toTransaction?.id ?? s.toSourceId}`
}

interface TransferSuggestionsModalProps {
  open: boolean
  onClose: () => void
  suggestions: TransferSuggestion[]
  sources: Source[]
}

/**
 * Review list for transfers the API found between the user's own sources.
 * Nothing is linked until the user confirms; "not a transfer" is remembered
 * so the same rows stop coming back.
 */
export function TransferSuggestionsModal({
  open,
  onClose,
  suggestions,
  sources,
}: TransferSuggestionsModalProps): JSX.Element {
  const { t } = useTranslation()
  const qc = useQueryClient()
  const sourceName = useMemo(() => {
    const byId = new Map(sources.map((s) => [s.id, s.name]))
    return (id: string): string => byId.get(id) ?? t('transactions.noSource')
  }, [sources, t])

  const invalidate = async (): Promise<void> => {
    await Promise.all([
      qc.invalidateQueries({ queryKey: TRANSFER_SUGGESTIONS_QUERY_KEY }),
      qc.invalidateQueries({ queryKey: ['transactions'] }),
      qc.invalidateQueries({ queryKey: ['reports'] }),
    ])
  }

  const [busyKey, setBusyKey] = useState<string | null>(null)
  const [failedKey, setFailedKey] = useState<string | null>(null)

  const confirmMut = useMutation({
    mutationFn: async (vars: { key: string; body: CreateTransferRequest }) => {
      await apiClient.post('/transfers', vars.body)
    },
    onMutate: (vars) => {
      setBusyKey(vars.key)
      setFailedKey(null)
    },
    onError: (_e, vars) => setFailedKey(vars.key),
    onSettled: async () => {
      setBusyKey(null)
      await invalidate()
    },
  })

  const dismissMut = useMutation({
    mutationFn: async (vars: { key: string; transactionIds: string[] }) => {
      await apiClient.post('/transfers/suggestions/dismiss', {
        transactionIds: vars.transactionIds,
      })
    },
    onMutate: (vars) => {
      setBusyKey(vars.key)
      setFailedKey(null)
    },
    onError: (_e, vars) => setFailedKey(vars.key),
    onSettled: async () => {
      setBusyKey(null)
      await invalidate()
    },
  })

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={t('transfers.reviewTitle')}
      maxWidth={760}
    >
      <p className="mb-4 text-wm-sm text-fg-muted">{t('transfers.reviewIntro')}</p>
      {suggestions.length === 0 ? (
        <EmptyState className="p-6">
          <span>{t('transfers.noneLeft')}</span>
        </EmptyState>
      ) : (
        <ul className="flex flex-col gap-3">
          {suggestions.map((s) => {
            const key = suggestionKey(s)
            return (
              <SuggestionCard
                key={key}
                suggestion={s}
                sourceName={sourceName}
                busy={busyKey === key}
                failed={failedKey === key}
                onConfirm={(body) => confirmMut.mutate({ key, body })}
                onDismiss={(transactionIds) =>
                  dismissMut.mutate({ key, transactionIds })
                }
              />
            )
          })}
        </ul>
      )}
    </Modal>
  )
}

interface SuggestionCardProps {
  suggestion: TransferSuggestion
  sourceName: (id: string) => string
  busy: boolean
  failed: boolean
  onConfirm: (body: CreateTransferRequest) => void
  onDismiss: (transactionIds: string[]) => void
}

function SuggestionCard({
  suggestion: s,
  sourceName,
  busy,
  failed,
  onConfirm,
  onDismiss,
}: SuggestionCardProps): JSX.Element {
  const { t, i18n } = useTranslation()
  const dfLocale = useMemo(() => dateFnsLocaleForLang(i18n.language), [i18n.language])
  const difference = s.cardBill ? Number.parseFloat(s.cardBill.difference) : 0
  const canAdjust = s.cardBill != null && difference > 0
  const [adjust, setAdjust] = useState(true)

  const confirm = (): void => {
    const body: CreateTransferRequest = {
      ...(s.fromTransaction
        ? { fromTransactionId: s.fromTransaction.id }
        : { fromSourceId: s.fromSourceId }),
      ...(s.toTransaction
        ? { toTransactionId: s.toTransaction.id }
        : { toSourceId: s.toSourceId }),
    }
    if (canAdjust && adjust && s.cardBill) {
      body.cardBillAdjustment = {
        dueDate: s.cardBill.dueDate,
        description: t('transfers.adjustmentDescription'),
      }
    }
    onConfirm(body)
  }

  const legIds = [s.fromTransaction?.id, s.toTransaction?.id].filter(
    (id): id is string => id != null,
  )
  const dueLabel = s.cardBill
    ? formatMediumDate(s.cardBill.dueDate.slice(0, 10), dfLocale)
    : ''

  return (
    <li className="rounded-md border border-line-soft bg-surface-2 p-4">
      <div className="mb-3 flex items-center gap-2">
        <Badge variant={s.reason === 'MATCHING_LEGS' ? 'info' : 'accent'}>
          {t(`transfers.reason.${s.reason}`)}
        </Badge>
      </div>

      <div className="grid grid-cols-[1fr_auto_1fr] items-start gap-3">
        <Side
          label={sourceName(s.fromSourceId)}
          transaction={s.fromTransaction}
          dfLocale={dfLocale}
        />
        <ArrowRight className="mt-1 size-4 text-fg-muted" aria-hidden />
        {s.toTransaction ? (
          <Side
            label={sourceName(s.toSourceId)}
            transaction={s.toTransaction}
            dfLocale={dfLocale}
          />
        ) : (
          <div className="min-w-0">
            <div className="text-wm-sm font-semibold text-fg">{sourceName(s.toSourceId)}</div>
            {s.cardBill && (
              <div className="text-wm-xs text-fg-muted">
                {t('transfers.billDue', { date: dueLabel })}
                <br />
                {t('transfers.billImported', {
                  amount: formatMoney(s.cardBill.purchasesTotal),
                })}
              </div>
            )}
          </div>
        )}
      </div>

      {canAdjust && s.cardBill && (
        <label className="mt-3 flex cursor-pointer items-start gap-2 text-wm-sm text-fg">
          <input
            type="checkbox"
            className="wm-check mt-0.5"
            checked={adjust}
            onChange={(e) => setAdjust(e.target.checked)}
          />
          <span>
            {t('transfers.adjustmentOption', {
              amount: formatMoney(s.cardBill.difference),
            })}
          </span>
        </label>
      )}
      {s.cardBill && difference < 0 && (
        <p className="mt-3 text-wm-sm text-warning">
          {t('transfers.paymentBelowPurchases', {
            amount: formatMoney(String(-difference)),
          })}
        </p>
      )}
      {failed && (
        <p className="mt-3 text-wm-sm text-negative">{t('transfers.actionFailed')}</p>
      )}

      <div className="mt-4 flex justify-end gap-2">
        <Button
          variant="ghost"
          size="sm"
          disabled={busy}
          onClick={() => onDismiss(legIds)}
        >
          {t('transfers.notATransfer')}
        </Button>
        <Button variant="primary" size="sm" disabled={busy} onClick={confirm}>
          {t('transfers.confirm')}
        </Button>
      </div>
    </li>
  )
}

function Side({
  label,
  transaction,
  dfLocale,
}: {
  label: string
  transaction: Transaction | null
  dfLocale: ReturnType<typeof dateFnsLocaleForLang>
}): JSX.Element {
  const { t } = useTranslation()
  return (
    <div className="min-w-0">
      <div className="text-wm-sm font-semibold text-fg">{label}</div>
      {transaction && (
        <>
          <div className="truncate text-wm-sm text-fg" title={transaction.description}>
            {formatTransactionDescriptionForDisplay(
              transaction.description,
              transaction.isProjected,
              t,
            )}
          </div>
          <div className="text-wm-xs text-fg-muted">
            {formatMediumDate(transaction.occurredAt, dfLocale)} ·{' '}
            <span className="wm-num">{formatMoney(transaction.amount)}</span>
          </div>
        </>
      )}
    </div>
  )
}
