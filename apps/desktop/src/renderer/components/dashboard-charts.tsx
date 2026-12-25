import {
  Area,
  AreaChart,
  Bar,
  CartesianGrid,
  Cell,
  ComposedChart,
  Line,
  Pie,
  PieChart,
  Rectangle,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
  type RectangleProps,
} from 'recharts'
import { useTranslation } from 'react-i18next'
import { useChartMotion } from '../lib/use-chart-motion'

/** Fixed order: the largest category takes the first color. */
export const CATEGORY_COLORS = [
  'var(--wm-chart-1)',
  'var(--wm-chart-2)',
  'var(--wm-chart-3)',
  'var(--wm-chart-4)',
  'var(--wm-chart-5)',
  'var(--wm-chart-6)',
  'var(--wm-chart-other)',
]

export const INCOME_COLOR = 'var(--wm-positive)'
export const EXPENSE_COLOR = 'var(--wm-negative)'
export const NET_COLOR = 'var(--wm-text)'

const WAVE_MS = 38
const BAR_MS = 420

const tick = { fill: 'var(--wm-text-muted)', fontSize: 12 }
const grid = <CartesianGrid stroke="var(--wm-border-soft)" vertical={false} />
const xAxis = (
  <XAxis
    dataKey="label"
    tick={tick}
    axisLine={{ stroke: 'var(--wm-border)' }}
    tickLine={false}
    tickMargin={6}
  />
)

export function formatMoney(amount: string | number): string {
  const n = typeof amount === 'string' ? Number.parseFloat(amount) : amount
  if (Number.isNaN(n)) return String(amount)
  return n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

const compact = new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 })
const percent = new Intl.NumberFormat(undefined, {
  style: 'percent',
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
})

/** From 0 to 100. */
export function formatPercent(value: number): string {
  return percent.format(value / 100)
}

const yAxis = (
  <YAxis
    tick={tick}
    tickFormatter={(n: number) => compact.format(n)}
    axisLine={false}
    tickLine={false}
    width={48}
  />
)

export interface MonthPoint {
  label: string
  income: number
  expense: number
  net: number
}

/** Bars rise month by month, and the line follows with a dot on each one. */
export function MonthlyChart({ data }: { data: MonthPoint[] }): JSX.Element {
  const { t } = useTranslation()
  const lineMs = data.length * WAVE_MS + BAR_MS
  const { delay, drawn, motion } = useChartMotion(lineMs)
  const lineDelay = delay + 180

  const bar = (lag: number) =>
    function WaveBar({ index = 0, ...props }: RectangleProps & { index?: number }): JSX.Element {
      return (
        <g className="wm-bar" style={{ animationDelay: `${delay + index * WAVE_MS + lag}ms` }}>
          <Rectangle {...props} isAnimationActive={false} />
        </g>
      )
    }

  return (
    <ResponsiveContainer width="100%" height="100%">
      <ComposedChart
        accessibilityLayer={false}
        data={data}
        margin={{ top: 12, right: 8, left: 0, bottom: 4 }}
        barGap={2}
        barCategoryGap="28%"
      >
        {grid}
        {xAxis}
        {yAxis}
        <Tooltip content={<ChartTooltip />} cursor={{ fill: 'var(--wm-surface-1)' }} />
        <Bar
          {...motion}
          // The wave is the entrance; Recharts only moves the bars afterwards.
          isAnimationActive={motion.isAnimationActive && drawn}
          dataKey="income"
          name={t('dashboard.chart.income')}
          fill={INCOME_COLOR}
          radius={[4, 4, 0, 0]}
          shape={bar(0)}
        />
        <Bar
          {...motion}
          isAnimationActive={motion.isAnimationActive && drawn}
          dataKey="expense"
          name={t('dashboard.chart.expense')}
          fill={EXPENSE_COLOR}
          radius={[4, 4, 0, 0]}
          shape={bar(24)}
        />
        <Line
          {...motion}
          animationBegin={drawn ? 0 : lineDelay}
          animationEasing="ease-out"
          type="monotone"
          dataKey="net"
          name={t('dashboard.chart.net')}
          stroke={NET_COLOR}
          strokeWidth={2}
          dot={false}
          activeDot={{ r: 4.5, fill: NET_COLOR, stroke: 'var(--wm-bg)', strokeWidth: 2 }}
        />
      </ComposedChart>
    </ResponsiveContainer>
  )
}

/** The slices open from the top, the largest first. */
export function CategoryRing({ data }: { data: { name: string; value: number }[] }): JSX.Element {
  const { motion } = useChartMotion(650)
  return (
    <ResponsiveContainer width="100%" height="100%">
      <PieChart accessibilityLayer={false}>
        <Pie
          {...motion}
          data={data}
          dataKey="value"
          innerRadius="66%"
          outerRadius="96%"
          startAngle={90}
          endAngle={-270}
          paddingAngle={data.length > 1 ? 2 : 0}
          cornerRadius={3}
          stroke="none"
          rootTabIndex={-1}
        >
          {data.map((_, i) => (
            <Cell key={i} fill={CATEGORY_COLORS[i % CATEGORY_COLORS.length]} />
          ))}
        </Pie>
        <Tooltip content={<ChartTooltip />} />
      </PieChart>
    </ResponsiveContainer>
  )
}

export function CumulativeChart({
  data,
}: {
  data: { label: string; cumulative: number }[]
}): JSX.Element {
  const { t } = useTranslation()
  const { motion } = useChartMotion(800)
  return (
    <ResponsiveContainer width="100%" height="100%">
      <AreaChart
        accessibilityLayer={false}
        data={data}
        margin={{ top: 10, right: 8, left: 0, bottom: 4 }}
      >
        <defs>
          <linearGradient id="cumGradient" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--wm-accent)" stopOpacity={0.36} />
            <stop offset="100%" stopColor="var(--wm-accent)" stopOpacity={0} />
          </linearGradient>
        </defs>
        {grid}
        {xAxis}
        {yAxis}
        <Tooltip content={<ChartTooltip />} cursor={{ stroke: 'var(--wm-border-strong)' }} />
        <Area
          {...motion}
          type="monotone"
          dataKey="cumulative"
          name={t('dashboard.chart.cumulative')}
          stroke="var(--wm-accent)"
          strokeWidth={2}
          fill="url(#cumGradient)"
          activeDot={{ r: 4.5, fill: 'var(--wm-accent)', stroke: 'var(--wm-bg)', strokeWidth: 2 }}
        />
      </AreaChart>
    </ResponsiveContainer>
  )
}

type ChartTooltipProps = {
  active?: boolean
  payload?: Array<{
    name?: string
    value?: number
    color?: string
    fill?: string
    payload?: { fill?: string }
  }>
  label?: string | number
}

function ChartTooltip({ active, payload, label }: ChartTooltipProps): JSX.Element | null {
  if (!active || !payload || payload.length === 0) return null
  return (
    <div className="wm-glass-float min-w-[160px] rounded-md px-3 py-2.5 text-wm-sm">
      {label != null ? <div className="mb-1 text-fg-muted">{label}</div> : null}
      {payload.map((p, i) => (
        <div key={i} className="flex items-center gap-2 py-0.5">
          <span
            className="size-2 shrink-0 rounded-[3px]"
            style={{ background: p.payload?.fill ?? p.color ?? p.fill ?? 'var(--wm-accent)' }}
          />
          <span className="flex-1 text-fg-muted">{p.name}</span>
          <span className="wm-num font-semibold">
            {typeof p.value === 'number' ? formatMoney(p.value) : p.value}
          </span>
        </div>
      ))}
    </div>
  )
}
