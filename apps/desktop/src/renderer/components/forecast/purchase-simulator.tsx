import { X } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useQuery } from '@tanstack/react-query'
import {
  SourceType,
  type ForecastResponse,
  type ForecastSimulationResponse,
  type SimulationVerdict,
  type Source,
} from '@wimm/shared'
import { apiClient } from '../../lib/api-client'
import { cn } from '../../lib/cn'
import { dateFnsLocaleForLang } from '../../lib/date-fns-locale'
import { parseMoney } from '../../lib/parse-money'
import type { PurchaseToTry } from '../../lib/use-simulation'
import { Input } from '../ui/input'
import { Select } from '../ui/select'
import { formatCurrency, formatDay, formatExact, formatFarDay, formatLongDay } from './format'

const TYPING_PAUSE_MS = 300
const INSTALLMENTS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 18, 24]

const tone: Record<SimulationVerdict, string> = {
  YES: 'text-positive',
  DEPENDS_ON_INCOME: 'text-warning',
  TIGHT: 'text-warning',
  NO: 'text-negative',
  UNKNOWN: 'text-fg',
}

/** "Does it fit?": the answer comes while typing, and the page becomes the preview. */
export function PurchaseSimulator({
  forecast,
  simulation,
  pending,
  failed,
  onChange,
  onEditBalance,
}: {
  /** Without the purchase. */
  forecast: ForecastResponse
  simulation: ForecastSimulationResponse | null
  pending: boolean
  failed: boolean
  onChange: (purchase: PurchaseToTry | null) => void
  onEditBalance: () => void
}): JSX.Element | null {
  const { t } = useTranslation()
  const [text, setText] = useState('')
  const [installments, setInstallments] = useState(1)
  const [picked, setPicked] = useState('')

  const { data } = useQuery({
    queryKey: ['sources'],
    queryFn: async () => (await apiClient.get<Source[]>('/sources')).data,
  })
  // Cards first: that is where the question is hard.
  const sources = useMemo(() => {
    const isCard = (s: Source): boolean => s.type === SourceType.CREDIT_CARD
    const usable = (data ?? []).filter((s) => !isCard(s) || (s.closingDay && s.dueDay))
    return [...usable.filter(isCard), ...usable.filter((s) => !isCard(s))]
  }, [data])
  const source = sources.find((s) => s.id === picked) ?? sources[0]
  const sourceId = source?.id
  const isCard = source?.type === SourceType.CREDIT_CARD
  const times = isCard ? installments : 1

  const amount = parseMoney(text)
  const unreadable = text.trim() !== '' && amount === null
  useEffect(() => {
    if (!amount || !sourceId) {
      onChange(null)
      return
    }
    const timer = setTimeout(
      () => onChange({ amount, installments: times, sourceId }),
      TYPING_PAUSE_MS,
    )
    return () => clearTimeout(timer)
  }, [amount, times, sourceId, onChange])

  if (!source) return null
  return (
    <section
      aria-label={t('forecast.sim.title')}
      className="mt-6 flex flex-wrap items-start gap-x-6 gap-y-3 rounded-md border border-line bg-surface-1 py-3 pl-4 pr-3"
      onKeyDown={(e) => {
        if (e.key === 'Escape' && !e.defaultPrevented) setText('')
      }}
    >
      <div className="flex flex-wrap items-center gap-2">
        <label htmlFor="sim-amount" className="mr-2 text-wm-md font-semibold">
          {t('forecast.sim.title')}
        </label>
        <span className="relative w-[132px]">
          <span
            aria-hidden
            className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-wm-md text-fg-muted"
          >
            R$
          </span>
          <Input
            id="sim-amount"
            inputMode="decimal"
            autoComplete="off"
            maxLength={13}
            placeholder={formatExact(0)}
            value={text}
            aria-invalid={unreadable}
            onChange={(e) => setText(e.target.value)}
            className="wm-num pl-9"
          />
        </span>
        <div className="w-[108px]">
          <Select
            minWidth="100%"
            ariaLabel={t('forecast.sim.installments')}
            value={String(times)}
            onChange={(v) => setInstallments(Number(v))}
            disabled={!isCard}
            options={INSTALLMENTS.map((n) => ({
              value: String(n),
              label: n === 1 ? t('forecast.sim.once') : `${n}x`,
            }))}
          />
        </div>
        <div className="w-[168px]">
          <Select
            minWidth="100%"
            ariaLabel={t('forecast.sim.source')}
            value={source.id}
            onChange={setPicked}
            options={sources.map((s) => ({ value: s.id, label: s.name }))}
          />
        </div>
      </div>
      <div
        aria-live="polite"
        className={cn(
          'flex min-h-10 min-w-[280px] flex-1 items-center transition-opacity duration-wm-fast',
          pending && 'opacity-60',
        )}
      >
        {failed || unreadable || !simulation ? (
          <p className={cn('m-0 text-wm-md', failed ? 'text-negative' : 'text-fg-muted')}>
            {t(
              failed
                ? 'forecast.sim.failed'
                : unreadable
                  ? 'forecast.sim.unreadable'
                  : 'forecast.sim.hint',
            )}
          </p>
        ) : (
          <Answer
            forecast={forecast}
            simulation={simulation}
            source={source}
            onEditBalance={onEditBalance}
          />
        )}
      </div>
      {text !== '' ? (
        <button
          type="button"
          onClick={() => setText('')}
          title={t('forecast.sim.clear')}
          aria-label={t('forecast.sim.clear')}
          className="grid size-9 shrink-0 place-items-center rounded-sm border-0 bg-transparent text-fg-muted transition-colors duration-wm-fast hover:bg-surface-3 hover:text-fg"
        >
          <X aria-hidden className="size-4" />
        </button>
      ) : null}
    </section>
  )
}

function Answer({
  forecast,
  simulation,
  source,
  onEditBalance,
}: {
  forecast: ForecastResponse
  simulation: ForecastSimulationResponse
  source: Source
  onEditBalance: () => void
}): JSX.Element {
  const { t, i18n } = useTranslation()
  const locale = useMemo(() => dateFnsLocaleForLang(i18n.language), [i18n.language])
  const { verdict, payments, negativeDate, negativeDateWithout, everydayPerMonth } = simulation
  const day = (d: string): string => formatFarDay(d, forecast.today, locale)
  const shortDay = (d: string): string => formatFarDay(d, forecast.today, locale, formatDay)
  const alreadySo = negativeDate !== null && negativeDate === negativeDateWithout

  const why = (): string => {
    const after = simulation.forecast
    switch (verdict) {
      case 'YES':
        return t('forecast.sim.whyYes', {
          before: formatCurrency(forecast.free ?? 0),
          after: formatCurrency(after.free ?? 0),
        })
      case 'DEPENDS_ON_INCOME':
        return t(after.nextIncome ? 'forecast.sim.whyIncome' : 'forecast.sim.whyIncomeToday', {
          amount: formatCurrency(-Number(after.free)),
          date: formatLongDay(after.until, locale),
        })
      case 'TIGHT':
        return t(alreadySo ? 'forecast.sim.whyTightAnyway' : 'forecast.sim.whyTight', {
          pace: formatCurrency(everydayPerMonth ?? 0),
          date: day(negativeDate!),
        })
      case 'NO':
        return t(alreadySo ? 'forecast.sim.whyNoAnyway' : 'forecast.sim.whyNo', {
          date: day(negativeDate!),
        })
      case 'UNKNOWN':
        return t('forecast.sim.whyUnknown', { name: source.name })
    }
  }
  const last = payments[payments.length - 1]!
  const when =
    payments.length > 1
      ? t('forecast.sim.whenSplit', {
          count: payments.length,
          amount: `R$ ${formatExact(last.amount)}`,
          first: shortDay(payments[0]!.date),
          last: shortDay(last.date),
        })
      : source.type === SourceType.CREDIT_CARD
        ? t('forecast.sim.whenBill', { date: shortDay(last.date) })
        : t('forecast.sim.whenToday')

  return (
    <div key={verdict} className="wm-reveal">
      <p className="m-0 text-wm-md">
        <b className={cn('font-semibold', tone[verdict])}>{t(`forecast.sim.verdict.${verdict}`)}</b>{' '}
        {why()}{' '}
        {verdict === 'UNKNOWN' ? (
          <button
            type="button"
            onClick={onEditBalance}
            className="wm-link border-0 bg-transparent p-0"
          >
            {t('forecast.informBalance')}
          </button>
        ) : null}
      </p>
      <p className="m-0 mt-0.5 text-wm-sm text-fg-muted">
        {when} {t('forecast.sim.notRecorded')}
      </p>
    </div>
  )
}
