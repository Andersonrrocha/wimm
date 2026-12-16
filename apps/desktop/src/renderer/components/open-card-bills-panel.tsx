import { useQuery } from '@tanstack/react-query'
import { ChevronDown, ChevronRight } from 'lucide-react'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { OpenCardBill, OpenCardBillsResponse } from '@wimm/shared'
import { apiClient } from '../lib/api-client'
import { dateFnsLocaleForLang } from '../lib/date-fns-locale'
import { formatMediumDate, formatShortDate } from '../lib/dates'
import { descriptionShowsInstallment } from '../lib/installment-label'
import { Badge } from './ui/badge'
import { Button } from './ui/button'
import { Panel } from './ui/panel'

export const OPEN_CARD_BILLS_QUERY_KEY = ['pluggyOpenBills'] as const

function formatMoney(amount: string): string {
  const n = Number.parseFloat(amount)
  if (Number.isNaN(n)) return amount
  return n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

/**
 * Running bills of the cards linked to Meu Pluggy, read live from the bank on
 * mount (and on demand), never stored and never counted in reports. Renders
 * nothing when Meu Pluggy is not set up or no card is linked.
 */
export function OpenCardBillsPanel(): JSX.Element | null {
  const { t } = useTranslation()
  const query = useQuery({
    queryKey: OPEN_CARD_BILLS_QUERY_KEY,
    queryFn: async () => {
      const { data } = await apiClient.get<OpenCardBillsResponse>('/imports/pluggy/open-bills')
      return data
    },
    // Pluggy refreshes items once a day: no polling, no refetch on focus.
    refetchOnWindowFocus: false,
    staleTime: 10 * 60_000,
    retry: false,
  })

  const data = query.data
  if (data && (!data.configured || (data.bills.length === 0 && data.errors.length === 0))) {
    return null
  }

  return (
    <Panel flush className="overflow-hidden">
      <div className="flex flex-wrap items-start justify-between gap-3 px-[18px] pb-3 pt-[18px]">
        <div>
          <Panel.Title>{t('openBills.title')}</Panel.Title>
          <Panel.Subtitle>{t('openBills.provisional')}</Panel.Subtitle>
        </div>
        <Button
          variant="subtle"
          size="sm"
          disabled={query.isFetching}
          onClick={() => void query.refetch()}
        >
          {query.isFetching ? t('openBills.loading') : t('openBills.refresh')}
        </Button>
      </div>

      {query.isLoading ? (
        <p className="px-[18px] pb-4 text-wm-sm text-fg-muted">{t('openBills.loading')}</p>
      ) : query.error ? (
        <p className="px-[18px] pb-4 text-wm-sm text-negative">{t('openBills.failed')}</p>
      ) : (
        <ul className="m-0 list-none border-t border-line p-0">
          {data?.bills.map((bill) => <BillRow key={bill.sourceId} bill={bill} />)}
          {data?.errors.map((e) => (
            <li key={e.sourceId} className="border-b border-line px-[18px] py-3 text-wm-sm">
              <span className="font-medium text-fg">{e.sourceName}</span>{' '}
              <span className={e.authorizationExpired ? 'text-negative' : 'text-warning'}>
                {e.authorizationExpired ? t('bankSync.expiredHint') : e.message}
              </span>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  )
}

function BillRow({ bill }: { bill: OpenCardBill }): JSX.Element {
  const { t, i18n } = useTranslation()
  const dfLocale = useMemo(() => dateFnsLocaleForLang(i18n.language), [i18n.language])
  const [open, setOpen] = useState(false)
  const Chevron = open ? ChevronDown : ChevronRight

  return (
    <li className="border-b border-line">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="flex w-full items-center gap-3 bg-transparent px-[18px] py-3 text-left transition duration-wm-fast ease-wm hover:bg-surface-2"
      >
        <Chevron className="size-4 shrink-0 text-fg-muted" aria-hidden />
        <div className="min-w-0 flex-1">
          <div className="truncate text-wm-sm font-medium text-fg">{bill.sourceName}</div>
          <div className="text-wm-xs text-fg-muted">
            {t('openBills.closes', { date: formatShortDate(bill.closingDate, dfLocale) })} ·{' '}
            {t('openBills.due', { date: formatMediumDate(bill.dueDate, dfLocale) })}
            {bill.datesFrom === 'SOURCE_SETTINGS' ? ` · ${t('openBills.datesFromSettings')}` : ''}
          </div>
        </div>
        {bill.warnings.length > 0 ? (
          <Badge variant="warning">{t('openBills.warnings', { count: bill.warnings.length })}</Badge>
        ) : null}
        <span className="font-mono text-wm-md tabular-nums text-fg">{formatMoney(bill.total)}</span>
      </button>

      {open ? (
        <div className="bg-surface-2 px-[18px] pb-3">
          {bill.warnings.map((w, i) => (
            <p key={`${w.code}-${i}`} className="m-0 pt-2 text-wm-xs text-warning">
              {w.message}
            </p>
          ))}
          {bill.items.length === 0 ? (
            <p className="m-0 pt-2 text-wm-sm text-fg-muted">{t('openBills.empty')}</p>
          ) : (
            <table className="wm-table">
              <thead>
                <tr>
                  <th>{t('openBills.colDate')}</th>
                  <th>{t('openBills.colDescription')}</th>
                  <th className="text-right">{t('openBills.colAmount')}</th>
                </tr>
              </thead>
              <tbody>
                {bill.items.map((item, i) => (
                  <tr key={`${item.date}-${i}`}>
                    <td className="whitespace-nowrap">{formatShortDate(item.date, dfLocale)}</td>
                    <td>
                      {item.description}
                      {item.installmentTotal &&
                      !descriptionShowsInstallment(
                        item.description,
                        item.installmentCurrent,
                        item.installmentTotal,
                      ) ? (
                        <span className="ml-1 text-fg-muted">
                          {item.installmentCurrent}/{item.installmentTotal}
                        </span>
                      ) : null}
                    </td>
                    <td
                      className={`text-right font-mono tabular-nums ${item.kind === 'INCOME' ? 'text-positive' : 'text-fg'}`}
                    >
                      {item.kind === 'INCOME' ? '−' : ''}
                      {formatMoney(item.amount)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      ) : null}
    </li>
  )
}
