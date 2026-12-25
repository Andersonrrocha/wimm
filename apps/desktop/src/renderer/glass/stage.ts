import { createGlassEngine, type GlassEngine } from './engine'
import { entranceDelay, prefersReducedMotion } from './motion'
import { gooAt, hull, MORPH_MS, pairPlates, platesAt, type PlatePair, type Rect } from './plates'

const PLATE = '[data-glass]'
/** Canvas above and below what is visible, in screens. */
const MARGIN = 0.4
const MORPH_DELAY_MS = 30

/**
 * Draws the landscape and, under every `[data-glass]` element, its plate.
 *
 * The canvas is part of the page, not fixed to the window: scrolling moves it
 * together with the text, so a plate never lags behind what is written on it.
 * It covers a little more than the visible area and jumps ahead when needed.
 * Nothing is drawn while nothing changes.
 */
export class GlassStage {
  private engine: GlassEngine | null = null
  private rects: Rect[] = []
  private morph: { pairs: PlatePair[]; start: number } | null = null
  private frame = 0
  private top = 0
  private entering = 0
  private known = new Set<Element>()
  private readonly sizes = new ResizeObserver(() => this.refresh())
  private readonly tree = new MutationObserver(() => this.adopt())
  private readonly off = new AbortController()

  constructor(
    private readonly root: HTMLElement,
    private readonly canvas: HTMLCanvasElement,
  ) {
    const on = { signal: this.off.signal }
    canvas.addEventListener(
      'webglcontextlost',
      (e) => {
        e.preventDefault()
        this.engine = null
        this.morph = null
        this.mode()
      },
      on,
    )
    canvas.addEventListener('webglcontextrestored', () => this.start(), on)
    window.addEventListener('scroll', () => this.follow(), { ...on, passive: true })
    window.addEventListener('resize', () => this.refresh(), on)
    this.sizes.observe(root)
    this.tree.observe(root, { childList: true, subtree: true })
    this.start()
    this.adopt()
  }

  destroy(): void {
    cancelAnimationFrame(this.frame)
    this.off.abort()
    this.sizes.disconnect()
    this.tree.disconnect()
    this.engine?.destroy()
    this.engine = null
  }

  /** The new screen is in the page: its plates flow out of the previous ones. */
  enter(scrolledBy = 0): void {
    const from = this.rects.map((r) => ({ ...r, y: r.y - scrolledBy }))
    this.entering = performance.now() + entranceDelay() + MORPH_MS
    this.known.clear()
    this.adopt()
    const to = this.measure()
    this.flow(from.length > 0 ? from : hull(to), to)
  }

  private flow(from: Rect[], to: Rect[]): void {
    const pairs = !this.engine || prefersReducedMotion() ? [] : pairPlates(from, to)
    this.morph = pairs.length > 0 ? { pairs, start: performance.now() + MORPH_DELAY_MS } : null
    this.rects = pairs.length > 0 ? pairs.map((p) => p.from) : to
    this.follow(true)
  }

  private start(): void {
    this.engine?.destroy()
    this.engine = window.matchMedia('(prefers-reduced-transparency: reduce)').matches
      ? null
      : createGlassEngine(this.canvas)
    this.mode()
    this.refresh()
  }

  /** Without WebGL the plates are drawn by the stylesheet. */
  private mode(): void {
    document.documentElement.dataset.glassMode = this.engine ? 'webgl' : 'css'
  }

  private elements(): HTMLElement[] {
    return [...this.root.querySelectorAll<HTMLElement>(PLATE)]
  }

  private measure(): Rect[] {
    const origin = this.root.getBoundingClientRect()
    return this.elements()
      .map((el) => el.getBoundingClientRect())
      .filter((b) => b.width > 0 && b.height > 0)
      .map((b) => ({ x: b.left - origin.left, y: b.top - origin.top, w: b.width, h: b.height }))
  }

  /** Plates came or went. */
  private adopt(): void {
    const now = new Set<Element>(this.elements())
    const fresh = [...now].filter((el) => !this.known.has(el))
    const gone = [...this.known].filter((el) => !now.has(el))
    if (fresh.length === 0 && gone.length === 0) return
    gone.forEach((el) => this.sizes.unobserve(el))
    fresh.forEach((el) => this.sizes.observe(el))
    this.known = now
    if (performance.now() < this.entering && !prefersReducedMotion()) {
      const delay = entranceDelay()
      fresh.forEach((el, i) =>
        el.animate([{ opacity: 0 }, { opacity: 1 }], {
          duration: 260,
          delay: delay + Math.min(i, 8) * 36,
          easing: 'ease-out',
          fill: 'backwards',
        }),
      )
    }
    // The pairs point at plates by position, so a new set needs new pairs.
    if (this.morph) this.flow(this.rects, this.measure())
    else this.refresh()
  }

  private refresh(): void {
    if (!this.morph) this.rects = this.measure()
    this.follow(true)
  }

  /** Keeps the canvas over the visible area. */
  private follow(changed = false): void {
    if (!this.engine) return
    const view = window.innerHeight
    const total = Math.max(this.root.offsetHeight, view)
    const height = Math.min(total, Math.ceil(view * (1 + 2 * MARGIN)))
    const scrolled = window.scrollY
    const outside =
      scrolled < this.top + (view * MARGIN) / 2 ||
      scrolled + view > this.top + height - (view * MARGIN) / 2
    if (outside || this.top + height > total) {
      this.top = Math.round(Math.max(0, Math.min(scrolled - view * MARGIN, total - height)))
    }
    const placed = this.engine.place({
      width: this.root.offsetWidth,
      height,
      top: this.top,
      view,
    })
    if (placed) {
      this.canvas.style.height = `${height}px`
      this.canvas.style.transform = `translateY(${this.top}px)`
    }
    // Moving or resizing wipes the canvas: draw before the browser shows it.
    if (placed || changed) this.paint()
  }

  private paint(): void {
    cancelAnimationFrame(this.frame)
    let goo = 0
    if (this.morph) {
      const elapsed = performance.now() - this.morph.start
      const to = this.measure()
      if (elapsed >= MORPH_MS) {
        this.morph = null
        this.rects = to
      } else {
        this.rects = platesAt(this.morph.pairs, to, Math.max(0, elapsed))
        goo = gooAt(elapsed)
        this.frame = requestAnimationFrame(() => this.paint())
      }
    }
    this.engine?.draw(this.rects, goo)
  }
}
