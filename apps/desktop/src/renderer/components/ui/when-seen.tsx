import { useEffect, useRef, useState, type ReactNode } from 'react'

/**
 * Holds the place of a chart and mounts it when it comes into view, so its
 * entrance is seen even when it is far down the page.
 */
export function WhenSeen({
  height,
  grow = false,
  children,
}: {
  height: number
  /** Takes what is left of a flex column, from `height` up. */
  grow?: boolean
  children: ReactNode
}): JSX.Element {
  const box = useRef<HTMLDivElement>(null)
  const [seen, setSeen] = useState(false)
  useEffect(() => {
    if (seen) return
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) setSeen(true)
      },
      { threshold: 0.25 },
    )
    observer.observe(box.current!)
    return () => observer.disconnect()
  }, [seen])
  return (
    <div
      ref={box}
      className="relative w-full"
      style={grow ? { flex: `1 0 ${height}px` } : { height }}
    >
      {/* Out of the flow, so the chart follows the box and never holds it open. */}
      <div className="absolute inset-0">{seen ? children : null}</div>
    </div>
  )
}
