import { format } from 'date-fns'
import { useId, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import {
  Area,
  AreaChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import type { ForecastEvent, ForecastResponse } from '@wimm/shared'
import { dateFnsLocaleForLang } from '../../lib/date-fns-locale'
import { fromIsoDate } from '../../lib/dates'
import { formatDay, formatMoney } from './format'

interface Point {
  date: string
  balance: number
  events: ForecastEvent[]
}

const tick = { fill: 'var(--wm-text-muted)', fontSize: 11 }

/** Balance day by day, in steps: money moves on a date, not in between. */
export function BalanceLine({
  forecast,
}: {
  forecast: Pick<ForecastResponse, 'series' | 'events'>
}): JSX.Element {
  const { t, i18n } = useTranslation()
  const locale = useMemo(() => dateFnsLocaleForLang(i18n.language), [i18n.language])
  const gradientId = useId()

  const points: Point[] = useMemo(
    () =>
      forecast.series.map((p) => ({
        date: p.date,
        balance: Number(p.balance),
        events: forecast.events.filter((e) => e.date === p.date),
      })),
    [forecast],
  )
  const values = points.map((p) => p.balance)
  const max = Math.max(0, ...values)
  const min = Math.min(0, ...values)
  // Where zero falls between the highest and the lowest point.
  const highest = Math.max(...values)
  const crosses = highest > 0 && min < 0
  const zeroAt = crosses ? `${(highest / (highest - min)) * 100}%` : '0%'
  const line = crosses
    ? `url(#${gradientId})`
    : min < 0
      ? 'var(--wm-negative)'
      : 'var(--wm-text-muted)'
  const monthStarts = points.filter((p, i) => i === 0 || p.date.endsWith('-01')).map((p) => p.date)

  return (
    <div role="img" aria-label={t('forecast.lineAria')} className="h-[132px] w-full">
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={points} margin={{ top: 8, right: 4, left: 0, bottom: 0 }}>
          <defs>
            <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
              <stop offset={zeroAt} stopColor="var(--wm-text-muted)" />
              <stop offset={zeroAt} stopColor="var(--wm-negative)" />
            </linearGradient>
          </defs>
          <XAxis
            dataKey="date"
            ticks={monthStarts}
            tickFormatter={(d: string) => formatDay(d, locale)}
            tick={tick}
            axisLine={false}
            tickLine={false}
            interval={0}
          />
          <YAxis
            domain={[min, max]}
            ticks={min < 0 ? [min, 0, max] : [0, max]}
            tickFormatter={(v: number) =>
              v.toLocaleString(i18n.language, { notation: 'compact', maximumFractionDigits: 1 })
            }
            tick={tick}
            width={48}
            axisLine={false}
            tickLine={false}
          />
          <ReferenceLine y={0} stroke="var(--wm-border-strong)" />
          <Tooltip
            cursor={{ stroke: 'var(--wm-border-strong)' }}
            content={({ active, payload }) => {
              const point = payload?.[0]?.payload as Point | undefined
              const day = point && fromIsoDate(point.date)
              if (!active || !point || !day) return null
              return (
                <div className="rounded-sm border border-line bg-surface-2 px-2.5 py-2 text-wm-xs shadow-wm-raised">
                  <div className="text-fg-muted">
                    {format(day, 'EEE', { locale })}, {formatDay(point.date, locale)}
                  </div>
                  <div className="wm-num text-wm-sm font-medium text-fg">
                    {formatMoney(point.balance)}
                  </div>
                  {point.events.map((e, i) => (
                    <div key={i} className="flex justify-between gap-4 text-fg-muted">
                      <span className="max-w-[180px] truncate">{e.description}</span>
                      <span className="wm-num">
                        {e.type === 'INCOME' ? '+' : '−'}
                        {formatMoney(e.amount)}
                      </span>
                    </div>
                  ))}
                </div>
              )
            }}
          />
          <Area
            type="stepAfter"
            dataKey="balance"
            baseValue={0}
            stroke={line}
            strokeWidth={2}
            fill={line}
            fillOpacity={0.12}
            activeDot={{ r: 4, fill: 'var(--wm-text)', stroke: 'var(--wm-surface-1)', strokeWidth: 2 }}
            isAnimationActive="auto"
            animationDuration={450}
            animationEasing="ease-out"
          />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  )
}
