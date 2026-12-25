import { format } from 'date-fns'
import { useId, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import {
  ComposedChart,
  Line,
  ReferenceDot,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import type { ForecastEvent, ForecastResponse } from '@wimm/shared'
import { dateFnsLocaleForLang } from '../../lib/date-fns-locale'
import { fromIsoDate } from '../../lib/dates'
import { useChartMotion } from '../../lib/use-chart-motion'
import { formatCurrency, formatDay, formatWhole } from './format'

interface Point {
  date: string
  balance: number
  /** Solid up to today, dashed from it on; today belongs to both. */
  past: number | null
  ahead: number | null
  events: ForecastEvent[]
}

const PAST_MS = 450
const AHEAD_MS = 650

const label = { fill: 'var(--wm-text-muted)', fontSize: 12 }
/** Keeps a label readable where the line runs through it. */
const halo = {
  paintOrder: 'stroke',
  stroke: 'var(--wm-bg)',
  strokeWidth: 4,
  strokeOpacity: 0.8,
} as const

/** The balance day by day, in steps: money moves on a date, not in between. */
export function BalanceLine({
  forecast,
}: {
  forecast: Pick<ForecastResponse, 'today' | 'balance' | 'history' | 'series' | 'events' | 'lowest'>
}): JSX.Element {
  const { t, i18n } = useTranslation()
  const locale = useMemo(() => dateFnsLocaleForLang(i18n.language), [i18n.language])
  const gradientId = useId()
  const { today, lowest } = forecast
  // Drawn once from left to right; after that the line only follows the numbers.
  const { drawn, motion } = useChartMotion(PAST_MS + AHEAD_MS)

  const points: Point[] = useMemo(
    () => [
      ...forecast.history.map((p) => ({
        date: p.date,
        balance: Number(p.balance),
        past: Number(p.balance),
        ahead: null,
        events: [],
      })),
      ...forecast.series.map((p) => ({
        date: p.date,
        balance: Number(p.balance),
        // What is still to leave today belongs to the dashed line.
        past: p.date === today ? Number(forecast.balance) : null,
        ahead: Number(p.balance),
        events: forecast.events.filter((e) => e.date === p.date),
      })),
    ],
    [forecast, today],
  )
  const values = points.map((p) => p.balance)
  const max = Math.max(0, ...values)
  const min = Math.min(0, ...values)
  const ahead = forecast.series.map((p) => Number(p.balance))
  const top = Math.max(...ahead)
  const bottom = Math.min(...ahead)
  // Where zero falls between the highest and the lowest point ahead.
  const zeroAt = top > 0 && bottom < 0 ? `${(top / (top - bottom)) * 100}%` : null
  const monthStarts = points.map((p) => p.date).filter((d) => d.endsWith('-01'))
  const lowestIsLate = lowest !== null && lowest.date.slice(0, 7) > today.slice(0, 7)

  return (
    <div role="img" aria-label={t('forecast.lineAria')} className="h-[210px] w-full">
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart
          accessibilityLayer={false}
          data={points}
          margin={{ top: 20, right: 0, left: 0, bottom: 0 }}
        >
          <defs>
            <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
              <stop offset={zeroAt ?? '0%'} stopColor="var(--wm-text)" />
              <stop offset={zeroAt ?? '0%'} stopColor="var(--wm-negative)" />
            </linearGradient>
          </defs>
          <XAxis
            dataKey="date"
            ticks={monthStarts}
            tickFormatter={(d: string) => formatDay(d, locale)}
            tick={{ ...label, textAnchor: 'start' }}
            axisLine={false}
            tickLine={false}
            interval={0}
          />
          <YAxis domain={[min, max]} hide />
          <ReferenceLine
            y={0}
            stroke="var(--wm-border-strong)"
            label={{
              ...label,
              ...halo,
              value: formatCurrency(0),
              // On the side of the axis that the line does not start on.
              position: min < 0 && values[0] >= 0 ? 'insideTopLeft' : 'insideBottomLeft',
              offset: 4,
              dx: -4,
            }}
          />
          <ReferenceLine
            x={today}
            stroke="var(--wm-text-soft)"
            label={{
              ...label,
              value: t('forecast.today'),
              position: 'top',
              offset: 6,
            }}
          />
          <Tooltip
            cursor={{ stroke: 'var(--wm-text-muted)' }}
            content={({ active, payload }) => {
              const point = payload?.[0]?.payload as Point | undefined
              const day = point && fromIsoDate(point.date)
              if (!active || !point || !day) return null
              return (
                <div className="wm-glass-float rounded-md px-3 py-2 text-wm-sm">
                  <div className="text-fg-muted">
                    {format(day, 'EEEE', { locale })}, {formatDay(point.date, locale)}
                  </div>
                  <div className="wm-num text-wm-lg font-semibold text-fg">
                    {formatCurrency(point.balance)}
                  </div>
                  {point.events.map((e, i) => (
                    <div key={i} className="flex justify-between gap-5 text-fg-muted">
                      <span className="max-w-[200px] truncate">
                        {e.type === 'BILL'
                          ? t('forecast.bill', { card: e.description })
                          : e.simulated
                            ? t('forecast.sim.thisPurchase')
                            : e.description}
                      </span>
                      <span className="wm-num">
                        {e.type === 'INCOME' ? '+' : '−'}
                        {formatWhole(e.amount)}
                      </span>
                    </div>
                  ))}
                </div>
              )
            }}
          />
          <Line
            type="stepAfter"
            dataKey="past"
            stroke="var(--wm-text)"
            strokeWidth={1.75}
            dot={false}
            activeDot={false}
            {...motion}
            animationDuration={drawn ? 300 : PAST_MS}
          />
          <Line
            type="stepAfter"
            dataKey="ahead"
            stroke={
              zeroAt ? `url(#${gradientId})` : bottom < 0 ? 'var(--wm-negative)' : 'var(--wm-text)'
            }
            strokeWidth={1.75}
            strokeDasharray="5 4"
            dot={false}
            activeDot={{
              r: 4,
              fill: 'var(--wm-text)',
              stroke: 'var(--wm-bg)',
              strokeWidth: 2,
            }}
            {...motion}
            animationBegin={drawn ? 0 : motion.animationBegin + PAST_MS}
            animationDuration={drawn ? 300 : AHEAD_MS}
          />
          {lowest ? (
            <ReferenceDot
              x={lowest.date}
              y={Number(lowest.balance)}
              r={3.5}
              fill={Number(lowest.balance) < 0 ? 'var(--wm-negative)' : 'var(--wm-text)'}
              stroke="var(--wm-bg)"
              strokeWidth={2}
              label={({ viewBox }: { viewBox: { x: number; y: number } }) => (
                // Below the line, unless that is where the dates are.
                <text
                  x={viewBox.x + (lowestIsLate ? -10 : 8)}
                  y={viewBox.y + (Number(lowest.balance) <= 0 ? -6 : 24)}
                  textAnchor={lowestIsLate ? 'end' : 'start'}
                  fill="var(--wm-text)"
                  fontSize={13}
                  fontWeight={500}
                  {...halo}
                >
                  {formatCurrency(lowest.balance)}
                </text>
              )}
            />
          ) : null}
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  )
}
