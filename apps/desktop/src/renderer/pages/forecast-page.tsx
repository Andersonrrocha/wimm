import { useCallback, useMemo, useState } from 'react'
import { Trans, useTranslation } from 'react-i18next'
import { Link, useOutletContext } from 'react-router-dom'
import type { ForecastResponse } from '@wimm/shared'
import { BalanceLine } from '../components/forecast/balance-line'
import { BalanceModal } from '../components/forecast/balance-modal'
import { BillDetail } from '../components/forecast/bill-detail'
import { billKey } from '../components/forecast/bill-key'
import { formatCurrency, formatDay, formatLongDay } from '../components/forecast/format'
import { MoneyDots, type MoneyDotsGroup } from '../components/forecast/money-dots'
import { PurchaseSimulator } from '../components/forecast/purchase-simulator'
import { UpcomingTable } from '../components/forecast/upcoming-table'
import type { QuickAddTab } from '../components/quick-add-modal'
import { Button } from '../components/ui/button'
import { cn } from '../lib/cn'
import { dateFnsLocaleForLang } from '../lib/date-fns-locale'
import { useForecast } from '../lib/use-forecast'
import { useSimulation, type PurchaseToTry } from '../lib/use-simulation'
import { useTweenedNumber } from '../lib/use-tweened-number'

type OutletCtx = { openQuickAdd: (tab?: QuickAddTab) => void }

const strong = { b: <b className="font-semibold text-fg" /> }

/** What is free to spend, what already took the rest, and what comes next. */
export function ForecastPage(): JSX.Element {
  const { t } = useTranslation()
  const { openQuickAdd } = useOutletContext<OutletCtx>()
  const { data: real, isError, refetch } = useForecast()
  const [purchase, setPurchase] = useState<PurchaseToTry | null>(null)
  const trial = useSimulation(purchase)
  const [editing, setEditing] = useState(false)
  const [picked, setPicked] = useState<string | null>(null)
  const tryPurchase = useCallback((next: PurchaseToTry | null) => {
    setPurchase(next)
    // Back to the bill the purchase lands on.
    setPicked(null)
  }, [])

  if (!real) {
    return (
      <div className="mx-auto flex max-w-container flex-col items-start gap-3 pt-2">
        <p className="m-0 text-wm-md text-fg-muted">
          {isError ? t('forecast.failed') : t('common.loading')}
        </p>
        {isError ? <Button onClick={() => void refetch()}>{t('forecast.retry')}</Button> : null}
      </div>
    )
  }

  const simulation = (purchase && !trial.isError && trial.data) || null
  const forecast = simulation?.forecast ?? real
  const bills = forecast.bills.filter((b) => b.items.length > 0)
  const bill =
    bills.find((b) => billKey(b) === picked) ??
    bills.find((b) => b.items.some((item) => item.simulated)) ??
    bills[0]
  const editBalance =
    forecast.accounts.length > 0 ? () => setEditing(true) : () => openQuickAdd('source')

  return (
    <div className="mx-auto max-w-container">
      <Hero
        forecast={forecast}
        simulated={simulation !== null && simulation.verdict !== 'UNKNOWN'}
        onEditBalance={editBalance}
        onSelectBill={setPicked}
      />
      {real.free !== null ? (
        <PurchaseSimulator
          forecast={real}
          simulation={simulation}
          pending={trial.isFetching}
          failed={purchase !== null && trial.isError}
          onChange={tryPurchase}
          onEditBalance={editBalance}
        />
      ) : null}
      <div
        className={cn(
          'mt-3.5 grid items-start gap-3.5',
          bill && 'lg:grid-cols-[minmax(0,1.45fr)_minmax(0,1fr)]',
        )}
      >
        <section data-glass className="flex min-w-0 flex-col gap-4 p-[18px]">
          <Ahead forecast={forecast} selected={bill ? billKey(bill) : null} onSelect={setPicked} />
        </section>
        {bill ? (
          <section
            aria-label={t('forecast.billsAria')}
            data-glass
            className="flex min-w-0 flex-col gap-4 p-[18px]"
          >
            <BillDetail bills={bills} bill={bill} onSelect={setPicked} />
          </section>
        ) : null}
      </div>
      {editing ? (
        <BalanceModal accounts={forecast.accounts} onClose={() => setEditing(false)} />
      ) : null}
    </div>
  )
}

function Hero({
  forecast,
  simulated,
  onEditBalance,
  onSelectBill,
}: {
  forecast: ForecastResponse
  /** The numbers include a purchase that was not made. */
  simulated: boolean
  onEditBalance: () => void
  onSelectBill: (key: string) => void
}): JSX.Element {
  const { t, i18n } = useTranslation()
  const locale = useMemo(() => dateFnsLocaleForLang(i18n.language), [i18n.language])
  const [unit, setUnit] = useState<number | null>(null)
  const onUnit = useCallback((u: number) => setUnit(u), [])
  const free = forecast.free === null ? null : Number(forecast.free)
  const shown = useTweenedNumber(free === null ? null : Math.abs(free), 'forecast:free')
  const short = free !== null && free < 0
  const until = formatLongDay(forecast.until, locale)
  const missing = forecast.accounts.filter((a) => a.balance === null)
  // Paid from the account, the purchase is a group of its own.
  const trialCents = forecast.commitments.reduce(
    (sum, e) => (e.simulated ? sum + Math.round(Number(e.amount) * 100) : sum),
    0,
  )
  const commitments = Number(forecast.commitmentsTotal) - trialCents / 100

  const groups: MoneyDotsGroup[] = useMemo(
    () => [
      ...(free === null
        ? []
        : [
            {
              key: 'free',
              label: t('forecast.groupFree'),
              value: Math.max(0, free),
              free: true,
            },
          ]),
      ...forecast.bills
        .filter((b) => Number(b.remaining) > 0)
        .map((b) => ({
          key: billKey(b),
          label: t('forecast.bill', { card: b.sourceName }),
          value: Number(b.remaining),
          note: t(b.status === 'OVERDUE' ? 'forecast.wasDue' : 'forecast.due', {
            date: formatDay(b.dueDate, locale),
          }),
          alert: b.status === 'OVERDUE',
          onSelect: () => onSelectBill(billKey(b)),
        })),
      ...(trialCents > 0
        ? [{ key: 'trial', label: t('forecast.sim.thisPurchase'), value: trialCents / 100 }]
        : []),
      ...(commitments > 0
        ? [
            {
              key: 'commitments',
              label: t('forecast.commitments'),
              value: commitments,
              note: t('forecast.until', {
                date: formatDay(forecast.until, locale),
              }),
            },
          ]
        : []),
    ],
    [forecast, free, trialCents, commitments, locale, onSelectBill, t],
  )

  const sentence = short
    ? forecast.firstNegativeDate
      ? {
          key: 'forecast.sayNegative',
          values: { date: formatLongDay(forecast.firstNegativeDate, locale) },
        }
      : { key: 'forecast.sayDepends', values: { date: until } }
    : {
        key: forecast.nextIncome ? 'forecast.sayIncome' : 'forecast.sayMonth',
        values: {
          date: until,
          amount: formatCurrency(forecast.freePerDay ?? 0),
        },
      }

  return (
    <header
      data-glass
      className="grid items-start gap-x-8 gap-y-6 p-[18px] min-[1240px]:grid-cols-[minmax(250px,300px)_minmax(0,1fr)]"
    >
      {free === null ? (
        <div>
          <h1 className="m-0 text-wm-2xl font-semibold tracking-tight">{t('forecast.askTitle')}</h1>
          <p className="m-0 mb-4 mt-2 max-w-[40ch] text-wm-md text-fg-muted">
            {t(forecast.accounts.length > 0 ? 'forecast.askBody' : 'forecast.askBodyNoAccount')}
          </p>
          <Button variant="primary" onClick={onEditBalance}>
            {t(forecast.accounts.length > 0 ? 'forecast.informBalance' : 'forecast.newAccount')}
          </Button>
        </div>
      ) : (
        <div>
          <h1 className="m-0 text-wm-md font-medium text-fg-muted">
            {t(
              simulated
                ? short
                  ? 'forecast.sim.short'
                  : 'forecast.sim.free'
                : short
                  ? 'forecast.short'
                  : 'forecast.free',
            )}
            <span
              className={cn(
                'wm-num mb-1 mt-0.5 block whitespace-nowrap text-[3.5rem] font-semibold leading-[1.08] tracking-[-0.04em]',
                short ? 'text-negative' : 'text-fg',
              )}
            >
              <span aria-hidden>{formatCurrency(shown ?? Math.abs(free))}</span>
              <span className="sr-only">{formatCurrency(Math.abs(free))}</span>
            </span>
          </h1>
          <p className="m-0 max-w-[40ch] text-wm-md text-fg-muted">
            <Trans i18nKey={sentence.key} values={sentence.values} components={strong} />
          </p>
        </div>
      )}

      {groups.length > 0 ? (
        <div className="min-w-0">
          <MoneyDots groups={groups} missing={short ? -free : 0} onUnit={onUnit} />
          <p className="m-0 mt-2.5 text-wm-sm text-fg-muted">
            {forecast.balance !== null ? (
              <>
                {t('forecast.inAccount')}{' '}
                <button
                  type="button"
                  onClick={onEditBalance}
                  title={t('forecast.editBalance')}
                  className="wm-num border-0 bg-transparent p-0 text-wm-sm font-medium text-fg underline decoration-line-strong underline-offset-4 hover:decoration-fg"
                >
                  {formatCurrency(forecast.balance)}
                </button>
                .{' '}
              </>
            ) : null}
            {unit !== null ? t('forecast.dotsLegend', { amount: formatCurrency(unit) }) : null}
            {short ? <span className="text-negative"> {t('forecast.dotsMissing')}</span> : null}
            {Number(forecast.laterBillsTotal) > 0
              ? ` ${t('forecast.later', { amount: formatCurrency(forecast.laterBillsTotal) })}`
              : null}
          </p>
          {free !== null && missing.length > 0 ? (
            <p className="m-0 mt-1 text-wm-sm text-warning">
              {t('forecast.missing', {
                names: missing.map((a) => a.name).join(', '),
              })}
            </p>
          ) : null}
        </div>
      ) : null}
    </header>
  )
}

function Ahead({
  forecast,
  selected,
  onSelect,
}: {
  forecast: ForecastResponse
  selected: string | null
  onSelect: (key: string) => void
}): JSX.Element {
  const { t, i18n } = useTranslation()
  const locale = useMemo(() => dateFnsLocaleForLang(i18n.language), [i18n.language])
  const { events, lowest } = forecast
  const negative = forecast.firstNegativeDate

  return (
    <>
      <div>
        <h2 className="m-0 text-wm-lg font-semibold tracking-tight">{t('forecast.ahead')}</h2>
        {lowest && events.length > 0 ? (
          <p className={cn('m-0 mt-1 text-wm-md', negative ? 'text-negative' : 'text-fg-muted')}>
            {negative ? (
              t(negative === lowest.date ? 'forecast.negative' : 'forecast.negativeLowest', {
                date: formatLongDay(negative, locale),
                amount: formatCurrency(lowest.balance),
                lowest: formatLongDay(lowest.date, locale),
              })
            ) : (
              <Trans
                i18nKey="forecast.lowest"
                values={{
                  until: formatLongDay(forecast.horizonEnd, locale),
                  amount: formatCurrency(lowest.balance),
                  date: formatLongDay(lowest.date, locale),
                }}
                components={strong}
              />
            )}
          </p>
        ) : null}
      </div>
      {forecast.series.length > 0 && events.length > 0 ? <BalanceLine forecast={forecast} /> : null}
      {events.length > 0 ? (
        <UpcomingTable forecast={forecast} selected={selected} onSelect={onSelect} />
      ) : null}
      {forecast.nextIncome === null ? (
        <p className="m-0 text-wm-md text-fg-muted">
          {t(events.length === 0 ? 'forecast.nothingAhead' : 'forecast.noIncome')}{' '}
          <Link to="/recurrences" className="wm-link">
            {t('forecast.goRecurrences')}
          </Link>
        </p>
      ) : null}
    </>
  )
}
