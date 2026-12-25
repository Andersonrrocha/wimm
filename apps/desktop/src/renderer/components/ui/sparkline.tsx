import { useEntranceDelay } from '../../glass/motion'

const W = 70
const H = 30

/** A small line without axes, drawn from left to right; the dot is the latest value. */
export function Sparkline({
  values,
  label,
  color,
}: {
  values: number[]
  label: string
  color: string
}): JSX.Element {
  const delay = useEntranceDelay() + 80
  const max = Math.max(...values)
  const min = Math.min(...values)
  const points = values.map((v, i) => ({
    x: 2 + (i * (W - 7)) / (values.length - 1),
    y: H - 4 - ((v - min) / (max - min || 1)) * (H - 8),
  }))
  const end = points[points.length - 1]!
  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      className="mb-1 h-[30px] w-[70px] shrink-0 max-[1240px]:hidden"
      role="img"
      aria-label={label}
    >
      <title>{label}</title>
      <path
        d={points.map((p, i) => `${i ? 'L' : 'M'}${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join('')}
        pathLength={1}
        fill="none"
        stroke={color}
        strokeWidth={2}
        strokeLinejoin="round"
        className="wm-spark"
        style={{ animationDelay: `${delay}ms` }}
      />
      <circle
        cx={end.x}
        cy={end.y}
        r={3.5}
        fill={color}
        className="wm-pop"
        style={{ animationDelay: `${delay + 500}ms` }}
      />
    </svg>
  )
}
