import { useEffect, useMemo, useRef, useState } from "react";
import { cn } from "../../lib/cn";
import {
  assignDots,
  layoutDots,
  type DotLayout,
  type PlacedDot,
} from "../../lib/dot-groups";
import { formatCurrency } from "./format";

export interface MoneyDotsGroup {
  key: string;
  label: string;
  value: number;
  note?: string;
  alert?: boolean;
  /** Solid dots: nobody is waiting for this money. */
  free?: boolean;
  onSelect?: () => void;
}

/**
 * The balance laid out by destination. When a purchase takes money, its dots
 * leave the free group and travel to the bill that will pay for it.
 */
export function MoneyDots({
  groups,
  missing,
  onUnit,
}: {
  groups: MoneyDotsGroup[];
  missing: number;
  onUnit: (unit: number) => void;
}): JSX.Element {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) =>
      setWidth(entry!.contentRect.width),
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const layout: DotLayout | null = useMemo(
    () => (width > 0 ? layoutDots(groups, width, missing) : null),
    [groups, width, missing],
  );
  const previous = useRef<PlacedDot[]>([]);
  const dots = useMemo(
    () => (layout ? assignDots(previous.current, layout.spots) : []),
    [layout],
  );
  useEffect(() => {
    previous.current = dots;
  }, [dots]);
  useEffect(() => {
    if (layout) onUnit(layout.unit);
  }, [layout, onUnit]);

  const byKey = new Map(groups.map((g) => [g.key, g]));
  let movedCount = 0;
  return (
    <div
      ref={box}
      className="relative"
      style={{ height: layout?.height ?? 151 }}
    >
      {dots.map((dot) => (
        <i
          key={dot.id}
          aria-hidden
          className={cn(
            "wm-dot",
            byKey.get(dot.group)?.free && "wm-dot--free",
            dot.uncovered && "wm-dot--uncovered",
          )}
          style={{
            width: layout!.size,
            height: layout!.size,
            transform: `translate(${dot.x}px, ${dot.y}px)`,
            animationDelay: `${Math.min(420, dot.x * 0.5)}ms`,
            transitionDelay: dot.moved
              ? `${(movedCount++ % 12) * 14}ms`
              : "0ms",
          }}
        />
      ))}
      {layout?.groups.map(({ key, x, y }) => {
        const group = byKey.get(key);
        if (!group) return null;
        const content = (
          <>
            <span className="block text-wm-sm text-fg-muted">
              {group.label}
            </span>
            <span className="wm-num block text-wm-lg font-semibold text-fg group-hover:underline group-hover:underline-offset-4">
              {formatCurrency(group.value)}
            </span>
            <span
              className={cn(
                "block text-wm-sm",
                group.alert ? "text-warning" : "text-fg-muted",
              )}
            >
              {group.note}
            </span>
          </>
        );
        const style = { transform: `translate(${x}px, ${y}px)` };
        return group.onSelect ? (
          <button
            key={key}
            type="button"
            onClick={group.onSelect}
            className="wm-dot-label group"
            style={style}
          >
            {content}
          </button>
        ) : (
          <div key={key} className="wm-dot-label" style={style}>
            {content}
          </div>
        );
      })}
    </div>
  );
}
