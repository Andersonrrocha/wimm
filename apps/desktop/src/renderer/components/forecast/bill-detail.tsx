import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import type { ForecastBill } from '@wimm/shared'
import { cn } from '../../lib/cn'
import { dateFnsLocaleForLang } from '../../lib/date-fns-locale'
import { descriptionShowsInstallment } from '../../lib/installment-label'
import { billKey } from './bill-key'
import { formatCurrency, formatDay, formatExact } from './format'

/** The purchases one bill is made of, with the other bills a click away. */
export function BillDetail({
  bills,
  bill,
  onSelect,
}: {
  bills: ForecastBill[]
  bill: ForecastBill
  onSelect: (key: string) => void
}): JSX.Element {
  const { t, i18n } = useTranslation()
  const locale = useMemo(() => dateFnsLocaleForLang(i18n.language), [i18n.language])
  const day = (d: string): string => formatDay(d, locale)
  const selected = billKey(bill)
  // The purchase being tried comes first, however long the bill is.
  const items = [...bill.items].sort((a, b) => Number(!!b.simulated) - Number(!!a.simulated))

  return (
    <>
      {bills.length > 1 ? (
        <div
          role="group"
          aria-label={t('forecast.billsAria')}
          className="flex max-w-full gap-0.5 self-start overflow-x-auto rounded-md bg-well p-[3px]"
        >
          {bills.map((b) => {
            const key = billKey(b)
            return (
              <button
                key={key}
                type="button"
                aria-pressed={key === selected}
                onClick={() => onSelect(key)}
                className={cn(
                  'h-9 whitespace-nowrap rounded-sm border-0 px-3 text-wm-sm transition-colors duration-wm-fast',
                  key === selected
                    ? 'bg-surface-3 font-semibold text-fg'
                    : 'bg-transparent text-fg-muted hover:text-fg',
                )}
              >
                {b.sourceName}{' '}
                <span className={cn(key === selected ? 'text-fg' : 'text-fg-muted')}>
                  {day(b.dueDate)}
                </span>
              </button>
            )
          })}
        </div>
      ) : null}

      <div key={selected} className="wm-reveal flex flex-col gap-4">
        <div>
          <div className="flex items-baseline justify-between gap-4">
            <h2 className="m-0 text-wm-lg font-semibold tracking-tight">
              {t('forecast.bill', { card: bill.sourceName })}
            </h2>
            <span className="wm-num text-wm-xl font-semibold">
              {formatCurrency(bill.remaining)}
            </span>
          </div>
          <p
            className={cn(
              'm-0 mt-1 text-wm-md',
              bill.status === 'OVERDUE' ? 'text-warning' : 'text-fg-muted',
            )}
          >
            {bill.status === 'OPEN'
              ? t('forecast.detailOpen', {
                  closing: day(bill.closingDate),
                  due: day(bill.dueDate),
                })
              : bill.status === 'CLOSED'
                ? t('forecast.detailClosed', { due: day(bill.dueDate) })
                : t('forecast.detailOverdue', { due: day(bill.dueDate) })}
          </p>
          {bill.status === 'OVERDUE' ? (
            <p className="m-0 mt-1 text-wm-md text-fg-muted">
              {t('forecast.overdueHelp')}{' '}
              <Link to="/transactions" className="wm-link">
                {t('forecast.goTransactions')}
              </Link>
            </p>
          ) : null}
        </div>

        <ul className="m-0 list-none p-0 text-wm-md">
          {items.map((item, i) => (
            <li
              key={i}
              className="grid min-h-11 grid-cols-[64px_minmax(0,1fr)_auto] items-center gap-3 border-t border-line"
            >
              <span className="text-fg-muted">{day(item.date)}</span>
              <span
                className={cn('min-w-0 truncate', item.simulated && 'font-semibold text-accent')}
              >
                {item.simulated ? t('forecast.sim.thisPurchase') : item.description}
                {item.installmentTotal &&
                !descriptionShowsInstallment(
                  item.description,
                  item.installmentCurrent ?? undefined,
                  item.installmentTotal,
                ) ? (
                  <span className="ml-2 text-wm-sm font-normal text-fg-muted">
                    {t('forecast.installment', {
                      current: item.installmentCurrent,
                      total: item.installmentTotal,
                    })}
                  </span>
                ) : null}
                {item.expected ? (
                  <span className="ml-2 text-wm-sm text-fg-muted">{t('forecast.expected')}</span>
                ) : null}
              </span>
              <span className={cn('wm-num', item.kind === 'INCOME' && 'text-positive')}>
                {item.kind === 'INCOME' ? '+' : ''}
                {formatExact(item.amount)}
              </span>
            </li>
          ))}
          {Number(bill.paid) > 0 ? (
            <li className="flex min-h-11 items-center justify-between gap-3 border-t border-line text-fg-muted">
              <span>{t('forecast.alreadyPaid')}</span>
              <span className="wm-num">{formatExact(-Number(bill.paid))}</span>
            </li>
          ) : null}
        </ul>
      </div>
    </>
  )
}
