import type { ReactNode } from 'react'
import { cn } from '../../lib/cn'
import { useTweenedNumber } from '../../lib/use-tweened-number'
import { Sparkline } from './sparkline'

interface KpiCardProps {
  /** Tells this counter from the others; it counts up only the first time. */
  id: string
  label: string
  /** Null shows a dash: still loading, or nothing to calculate. */
  value: number | null
  format: (value: number) => string
  hint?: ReactNode
  tone?: 'default' | 'positive' | 'negative' | 'accent'
  /** The same measure over time, drawn beside the number. */
  trend?: { values: number[]; label: string; color: string }
}

const toneClass: Record<NonNullable<KpiCardProps['tone']>, string> = {
  default: 'text-fg',
  positive: 'text-positive',
  negative: 'text-negative',
  accent: 'text-accent',
}

/** One headline number on its own plate. */
export function KpiCard({
  id,
  label,
  value,
  format,
  hint,
  tone = 'default',
  trend,
}: KpiCardProps): JSX.Element {
  const shown = useTweenedNumber(value, `kpi:${id}`)
  return (
    <div data-glass className="flex flex-col gap-1 px-[18px] pb-3.5 pt-4">
      <span className="text-wm-sm text-fg-muted">{label}</span>
      <div className="flex min-h-[34px] items-end justify-between gap-2">
        <span
          className={cn(
            'wm-num whitespace-nowrap text-[1.62rem] font-semibold leading-[1.2] tracking-[-0.025em]',
            toneClass[tone],
          )}
        >
          <span aria-hidden>{shown === null ? '—' : format(shown)}</span>
          <span className="sr-only">{value === null ? '—' : format(value)}</span>
        </span>
        {trend && trend.values.length > 1 ? <Sparkline {...trend} /> : null}
      </div>
      {hint ? <span className="text-wm-xs text-fg-muted">{hint}</span> : null}
    </div>
  )
}
