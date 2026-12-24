import { useQuery } from '@tanstack/react-query'
import { ChevronDown, ChevronRight } from 'lucide-react'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import type { ForecastBill, ForecastEvent, ForecastResponse } from '@wimm/shared'
import { apiClient } from '../../lib/api-client'
import { cn } from '../../lib/cn'
import { dateFnsLocaleForLang } from '../../lib/date-fns-locale'
import { toIsoDate } from '../../lib/dates'
import {
  billKey,
  COMMITMENTS_GROUP,
  FREE_GROUP,
  forecastDots,
  type ForecastDot,
} from '../../lib/forecast-dots'
import { descriptionShowsInstallment } from '../../lib/installment-label'
import { useTweenedNumber } from '../../lib/use-tweened-number'
import { Button } from '../ui/button'
import { Panel } from '../ui/panel'
import { BalanceLine } from './balance-line'
import { BalanceModal } from './balance-modal'
import { formatDay, formatMoney } from './format'

const VISIBLE_EVENTS = 5

/**
 * What is free to spend and what is about to move, above the reports. It
 * always looks at today, whatever range the reports below are showing.
 */
export function ForecastPanel({ onNewAccount }: { onNewAccount: () => void }): JSX.Element {
  const { t } = useTranslation()
  const today = toIsoDate(new Date())
  const [editing, setEditing] = useState(false)
  const query = useQuery({
    // Under `reports` so whatever refreshes the reports refreshes this too.
    queryKey: ['reports', 'forecast', today],
    queryFn: async () => {
      const { data } = await apiClient.get<ForecastResponse>('/forecast', { params: { today } })
      return data
    },
  })
  const forecast = query.data

  if (!forecast) {
    return (
      <Panel className="min-h-[220px]" aria-busy={query.isLoading}>
        <p className="m-0 text-wm-sm text-fg-muted">
          {query.isError ? t('forecast.failed') : t('common.loading')}
        </p>
        {query.isError ? (
          <Button size="sm" className="self-start" onClick={() => void query.refetch()}>
            {t('forecast.retry')}
          </Button>
        ) : null}
      </Panel>
    )
  }

  const editBalance = forecast.accounts.length > 0 ? () => setEditing(true) : onNewAccount
  return (
    <Panel flush className="overflow-hidden">
      <div className="grid lg:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-4 p-[18px]">
          {forecast.free === null ? (
            <NoBalance hasAccounts={forecast.accounts.length > 0} onAction={editBalance} />
          ) : (
            <FreeAmount forecast={forecast} onEditBalance={editBalance} />
          )}
        </div>
        <div className="flex min-w-0 flex-col gap-3 border-t border-line-soft p-[18px] lg:border-l lg:border-t-0">
          <Ahead forecast={forecast} />
        </div>
      </div>
      {editing ? (
        <BalanceModal accounts={forecast.accounts} onClose={() => setEditing(false)} />
      ) : null}
    </Panel>
  )
}

function NoBalance({
  hasAccounts,
  onAction,
}: {
  hasAccounts: boolean
  onAction: () => void
}): JSX.Element {
  const { t } = useTranslation()
  return (
    <>
      <div>
        <Panel.Title>{t('forecast.askTitle')}</Panel.Title>
        <p className="m-0 mt-1 max-w-[46ch] text-wm-sm text-fg-muted">
          {t(hasAccounts ? 'forecast.askBody' : 'forecast.askBodyNoAccount')}
        </p>
      </div>
      <Button variant="primary" className="self-start" onClick={onAction}>
        {t(hasAccounts ? 'forecast.informBalance' : 'forecast.newAccount')}
      </Button>
    </>
  )
}

function FreeAmount({
  forecast,
  onEditBalance,
}: {
  forecast: ForecastResponse
  onEditBalance: () => void
}): JSX.Element {
  const { t, i18n } = useTranslation()
  const locale = useMemo(() => dateFnsLocaleForLang(i18n.language), [i18n.language])
  const [focused, setFocused] = useState<string | null>(null)
  const { unit, dots } = useMemo(() => forecastDots(forecast), [forecast])
  const free = Number(forecast.free)
  const shown = useTweenedNumber(free)
  const until = formatDay(forecast.until, locale)
  const missing = forecast.accounts.filter((a) => a.balance === null)
  const income = forecast.nextIncome

  const verdict =
    free < 0
      ? income
        ? t('forecast.shortUntilIncome', { income: income.description, date: until })
        : t('forecast.short')
      : t(income ? 'forecast.perDayIncome' : 'forecast.perDayMonth', {
          amount: formatMoney(forecast.freePerDay ?? '0'),
          date: until,
          income: income?.description,
        })

  const owed = [
    ...forecast.bills
      .filter((b) => Number(b.remaining) > 0)
      .map((b) => ({
        key: billKey(b),
        label: t('forecast.bill', { card: b.sourceName }),
        note:
          b.status === 'OVERDUE'
            ? t('forecast.overdue', { date: formatDay(b.dueDate, locale) })
            : t(b.status === 'OPEN' ? 'forecast.billOpen' : 'forecast.billClosed', {
                date: formatDay(b.dueDate, locale),
              }),
        alert: b.status === 'OVERDUE',
        amount: b.remaining,
      })),
    ...(forecast.commitments.length > 0
      ? [
          {
            key: COMMITMENTS_GROUP,
            label: t('forecast.commitments'),
            note: t('forecast.commitmentsNote', { date: until }),
            alert: false,
            amount: forecast.commitmentsTotal,
          },
        ]
      : []),
  ]

  return (
    <>
      <div>
        <h2 className="m-0 text-wm-sm font-medium text-fg-muted">{t('forecast.free')}</h2>
        <div
          className={cn(
            'wm-num text-[2.6rem] font-semibold leading-tight tracking-tight',
            free < 0 ? 'text-negative' : 'text-fg',
          )}
        >
          <span aria-hidden>{formatMoney(shown ?? free)}</span>
          <span className="sr-only">{formatMoney(free)}</span>
        </div>
        <p className="m-0 mt-1 text-wm-sm text-fg-muted">{verdict}</p>
      </div>

      {dots.length > 0 ? (
        <div>
          <Dots dots={dots} focused={focused} />
          <p className="m-0 mt-2 text-wm-xs text-fg-muted">
            {t(free < 0 ? 'forecast.dotsLegendShort' : 'forecast.dotsLegend', {
              amount: unit.toLocaleString(),
            })}
          </p>
        </div>
      ) : null}

      <dl className="m-0 flex flex-col">
        <div className="flex items-baseline justify-between gap-3 py-1.5">
          <dt className="min-w-0 text-wm-sm text-fg">
            {t('forecast.inAccount')}{' '}
            <Button variant="subtle" size="sm" onClick={onEditBalance}>
              {t('forecast.editBalance')}
            </Button>
          </dt>
          <dd className="wm-num m-0 text-wm-sm text-fg">{formatMoney(forecast.balance ?? '0')}</dd>
        </div>
        {owed.map((row) => (
          <div
            key={row.key}
            onMouseEnter={() => setFocused(row.key)}
            onMouseLeave={() => setFocused(null)}
            className="flex items-baseline justify-between gap-3 border-t border-line-soft py-1.5 transition-colors duration-wm-fast hover:bg-surface-2"
          >
            <dt className="min-w-0 truncate text-wm-sm text-fg">
              {row.label}{' '}
              <span className={cn('text-wm-xs', row.alert ? 'text-warning' : 'text-fg-muted')}>
                {row.note}
              </span>
            </dt>
            <dd className="wm-num m-0 text-wm-sm text-fg">−{formatMoney(row.amount)}</dd>
          </div>
        ))}
      </dl>

      {missing.length > 0 ? (
        <p className="m-0 text-wm-xs text-warning">
          {t('forecast.missing', { names: missing.map((a) => a.name).join(', ') })}
        </p>
      ) : null}
      {Number(forecast.laterBillsTotal) > 0 ? (
        <p className="m-0 text-wm-xs text-fg-muted">
          {t('forecast.later', { amount: formatMoney(forecast.laterBillsTotal) })}
        </p>
      ) : null}
    </>
  )
}

/**
 * Dots keep their place, so when a purchase takes money the last free ones
 * empty out one after the other instead of the whole strip being redrawn.
 */
function Dots({ dots, focused }: { dots: ForecastDot[]; focused: string | null }): JSX.Element {
  const freeCount = dots.filter((d) => d.group === FREE_GROUP).length
  return (
    <div className="flex flex-wrap gap-[5px]" aria-hidden>
      {dots.map((dot, i) => (
        <span
          key={i}
          className={cn(
            'wm-dot',
            dot.group === FREE_GROUP && 'wm-dot--free',
            dot.uncovered && 'wm-dot--uncovered',
            focused !== null && focused !== dot.group && 'wm-dot--dim',
          )}
          style={{ transitionDelay: `${Math.min(Math.abs(i - freeCount), 20) * 12}ms` }}
        />
      ))}
    </div>
  )
}

function Ahead({ forecast }: { forecast: ForecastResponse }): JSX.Element {
  const { t, i18n } = useTranslation()
  const locale = useMemo(() => dateFnsLocaleForLang(i18n.language), [i18n.language])
  const [all, setAll] = useState(false)
  const { events, lowest } = forecast
  const visible = all ? events : events.slice(0, VISIBLE_EVENTS)
  const day = (d: string): string => formatDay(d, locale)

  return (
    <>
      <div>
        <Panel.Title>{t('forecast.ahead')}</Panel.Title>
        {events.length > 0 && lowest ? (
          <Panel.Subtitle className={forecast.firstNegativeDate ? 'text-negative' : undefined}>
            {forecast.firstNegativeDate
              ? t('forecast.negative', { date: day(forecast.firstNegativeDate) })
              : t('forecast.lowest', {
                  amount: formatMoney(lowest.balance),
                  date: day(lowest.date),
                  until: day(forecast.horizonEnd),
                })}
          </Panel.Subtitle>
        ) : null}
      </div>

      {events.length > 0 && forecast.series.length > 0 ? <BalanceLine forecast={forecast} /> : null}

      {events.length > 0 ? (
        <ul className="m-0 list-none p-0">
          {visible.map((e, i) => (
            <EventRow
              key={`${e.date}-${e.type}-${e.sourceId}-${i}`}
              event={e}
              day={day}
              bill={
                e.type === 'BILL'
                  ? forecast.bills.find(
                      (b) =>
                        b.sourceId === e.sourceId &&
                        (b.dueDate === e.date || b.status === 'OVERDUE'),
                    )
                  : undefined
              }
            />
          ))}
        </ul>
      ) : null}
      {events.length > VISIBLE_EVENTS ? (
        <Button variant="subtle" size="sm" className="self-start" onClick={() => setAll((v) => !v)}>
          {all ? t('forecast.showLess') : t('forecast.showAll', { count: events.length })}
        </Button>
      ) : null}

      {forecast.nextIncome === null ? (
        <p className="m-0 text-wm-sm text-fg-muted">
          {t(events.length === 0 ? 'forecast.nothingAhead' : 'forecast.noIncome')}{' '}
          <Link to="/recurrences" className="wm-link">
            {t('forecast.goRecurrences')}
          </Link>
        </p>
      ) : null}
    </>
  )
}

function EventRow({
  event,
  bill,
  day,
}: {
  event: ForecastEvent
  bill: ForecastBill | undefined
  day: (d: string) => string
}): JSX.Element {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const Chevron = open ? ChevronDown : ChevronRight
  const income = event.type === 'INCOME'

  const content = (
    <>
      <span className="w-14 shrink-0 text-wm-xs text-fg-muted">{day(event.date)}</span>
      <span className="min-w-0 flex-1 truncate text-wm-sm text-fg">
        {event.type === 'BILL'
          ? t('forecast.bill', { card: event.description })
          : event.description}
      </span>
      {bill ? <Chevron className="size-3.5 shrink-0 text-fg-muted" aria-hidden /> : null}
      <span className={cn('wm-num shrink-0 text-wm-sm', income ? 'text-positive' : 'text-fg')}>
        {income ? '+' : '−'}
        {formatMoney(event.amount)}
      </span>
    </>
  )
  const row = 'flex w-full items-center gap-3 py-2 text-left'

  return (
    <li className="border-b border-line-soft last:border-b-0">
      {bill ? (
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
          className={cn(row, 'bg-transparent transition-colors duration-wm-fast hover:bg-surface-2')}
        >
          {content}
        </button>
      ) : (
        <div className={row}>{content}</div>
      )}
      {bill && open ? (
        <ul className="wm-reveal m-0 max-h-[260px] list-none overflow-y-auto p-0 pb-2">
          {bill.items.map((item, i) => (
            <li
              key={i}
              className="flex items-baseline gap-3 py-1 pr-2 text-wm-xs text-fg-muted"
            >
              <span className="w-14 shrink-0">{day(item.date)}</span>
              <span className="min-w-0 flex-1 truncate">
                {item.description}
                {item.installmentTotal &&
                !descriptionShowsInstallment(
                  item.description,
                  item.installmentCurrent ?? undefined,
                  item.installmentTotal,
                )
                  ? ` ${item.installmentCurrent}/${item.installmentTotal}`
                  : null}
                {item.expected ? ` · ${t('forecast.expected')}` : null}
              </span>
              <span className="wm-num shrink-0">
                {item.kind === 'INCOME' ? '−' : ''}
                {formatMoney(item.amount)}
              </span>
            </li>
          ))}
          {Number(bill.paid) > 0 ? (
            <li className="flex justify-between gap-3 py-1 pr-2 text-wm-xs text-fg-muted">
              <span>{t('forecast.alreadyPaid')}</span>
              <span className="wm-num">−{formatMoney(bill.paid)}</span>
            </li>
          ) : null}
        </ul>
      ) : null}
    </li>
  )
}
