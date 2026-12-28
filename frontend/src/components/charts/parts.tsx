/** Shared chart pieces: legend, tooltip box, time ticks, chart frame. */
import type { ReactNode } from 'react'

import { cn } from '@/lib/cn'
import { formatDate, formatTime, osloDateKey, osloParts } from '@/lib/format'

// ---------------------------------------------------------------------------------------------
// Legend
// ---------------------------------------------------------------------------------------------

export interface LegendItem {
  key: string
  label: ReactNode
  color: string
  /** Mirrors the mark: line for lines, rect for bars/areas, dot / ring for scatter. */
  shape?: 'line' | 'rect' | 'dot' | 'ring'
  /** Legend toggles/highlights (isolate a series). */
  active?: boolean
  dimmed?: boolean
}

export interface ChartLegendProps {
  items: LegendItem[]
  onItemClick?: (key: string) => void
  className?: string
}

export function LegendSwatch({
  color,
  shape = 'rect',
  className,
}: {
  color: string
  shape?: LegendItem['shape']
  className?: string
}) {
  if (shape === 'line')
    return <span aria-hidden className={cn('h-0.5 w-3.5 shrink-0 rounded-full', className)} style={{ background: color }} />
  if (shape === 'dot')
    return <span aria-hidden className={cn('size-2.5 shrink-0 rounded-full', className)} style={{ background: color }} />
  if (shape === 'ring')
    return <span aria-hidden className={cn('size-2.5 shrink-0 rounded-full border-2', className)} style={{ borderColor: color }} />
  return <span aria-hidden className={cn('size-2.5 shrink-0 rounded-[3px]', className)} style={{ background: color }} />
}

/** Legend row above the plot (always present for ≥2 series). Text stays in ink colours. */
export function ChartLegend({ items, onItemClick, className }: ChartLegendProps) {
  return (
    <ul className={cn('flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-fg-2', className)}>
      {items.map((item) => {
        const content = (
          <>
            <LegendSwatch color={item.color} shape={item.shape} />
            <span className={cn('max-w-[14rem] truncate', item.dimmed && 'text-fg-4')}>{item.label}</span>
          </>
        )
        return (
          // shrink-0 + fixed rem cap on the label: items wrap to the next line instead of truncating each other
          <li key={item.key} className="shrink-0">
            {onItemClick ? (
              <button
                type="button"
                onClick={() => onItemClick(item.key)}
                aria-pressed={item.active ?? undefined}
                // The pill stays 20px so a 6-item legend does not push the plot down; the invisible
                // ::after ring gives a thumb something to hit.
                className={cn(
                  'focus-ring relative -mx-1 inline-flex items-center gap-1.5 rounded-md px-1 py-0.5 transition-opacity hover:bg-surface-2',
                  "after:absolute after:-inset-y-2 after:inset-x-0 after:content-['']",
                  item.dimmed && 'opacity-60',
                )}
              >
                {content}
              </button>
            ) : (
              <span className="inline-flex items-center gap-1.5">{content}</span>
            )}
          </li>
        )
      })}
    </ul>
  )
}

// ---------------------------------------------------------------------------------------------
// Tooltip
// ---------------------------------------------------------------------------------------------

export interface TooltipRow {
  key: string
  label: ReactNode
  value: ReactNode
  color?: string
  shape?: 'line' | 'rect' | 'dot' | 'ring'
}

/**
 * Tooltip panel: title, then one row shape used by every chart in the product —
 * `swatch + label` on the left, value right-aligned in tabular figures.
 *
 * Value-then-label read as ungrammatical Russian («— 1 Свободные боксы», «1 м² площадь») and put the
 * numbers of a multi-series tooltip at four different x positions. Label-then-value reads as a
 * sentence («Свободные боксы  1») and the right edge lines the figures up. The value still never
 * wraps mid-unit; the label wraps instead of truncating.
 */
export function ChartTooltipBox({ title, rows, footer }: { title?: ReactNode; rows: TooltipRow[]; footer?: ReactNode }) {
  return (
    <div className="pointer-events-none min-w-40 max-w-80 rounded-lg bg-surface-3 px-3 py-2 text-xs shadow-popover">
      {title && <div className="mb-1.5 font-medium text-fg-2">{title}</div>}
      <ul className="space-y-1">
        {rows.map((r) => (
          <li key={r.key} className="flex items-start gap-3">
            {r.color && <LegendSwatch color={r.color} shape={r.shape ?? 'dot'} className="mt-0.5" />}
            <span className="min-w-0 flex-1 text-fg-3">{r.label}</span>
            <span className="num shrink-0 whitespace-nowrap text-right font-semibold text-fg">{r.value}</span>
          </li>
        ))}
      </ul>
      {footer && <div className="mt-1.5 border-t border-line pt-1.5 text-fg-3">{footer}</div>}
    </div>
  )
}

// ---------------------------------------------------------------------------------------------
// Frame
// ---------------------------------------------------------------------------------------------

export interface ChartFrameProps {
  /**
   * Unit of the y axis, e.g. "боксов", "kr/мес". Rendered as an 11px caption flush above the y-axis
   * ticks — one placement for every chart in the product. x-axis units belong on the x axis itself
   * (Recharts <Label position="insideBottom">), not here.
   */
  unit?: ReactNode
  legend?: ReactNode
  children: ReactNode
  /** Accessible description of what the chart shows. */
  ariaLabel: string
  /** Dim while refetching with placeholder data. */
  stale?: boolean
  className?: string
}

/** figure wrapper: legend + unit caption above the plot. */
export function ChartFrame({ unit, legend, children, ariaLabel, stale, className }: ChartFrameProps) {
  return (
    <figure className={cn('min-w-0 transition-opacity duration-200', stale && 'opacity-60', className)} aria-label={ariaLabel}>
      {legend && <div className="mb-2">{legend}</div>}
      {unit && <p className="mb-1 text-[11px] leading-4 text-fg-3">{unit}</p>}
      {children}
    </figure>
  )
}

// ---------------------------------------------------------------------------------------------
// Time helpers
// ---------------------------------------------------------------------------------------------

export function toMs(t: string | number | Date): number {
  if (typeof t === 'number') return t
  if (t instanceof Date) return t.getTime()
  return new Date(t).getTime()
}

const HOUR = 3_600_000
const DAY = 24 * HOUR

function osloMidnight(dayKey: string): number {
  const noonUtc = Date.parse(`${dayKey}T12:00:00Z`)
  const offsetH = osloParts(noonUtc).hour - 12
  return Date.parse(`${dayKey}T00:00:00Z`) - offsetH * HOUR
}

/**
 * Nice ticks for a time domain: Oslo midnights (every N days) for spans > 2 days,
 * otherwise every 3/6/12 hours. Returns ms timestamps and whether labels should show time.
 */
export function timeTicks(minMs: number, maxMs: number, maxTicks = 6): { ticks: number[]; showTime: boolean } {
  if (!Number.isFinite(minMs) || !Number.isFinite(maxMs) || maxMs <= minMs) {
    return { ticks: Number.isFinite(minMs) ? [minMs] : [], showTime: false }
  }
  const span = maxMs - minMs
  if (span > 2 * DAY) {
    const days = Math.ceil(span / DAY)
    const step = [1, 2, 3, 5, 7, 14, 30].find((s) => days / s <= maxTicks) ?? 30
    const ticks: number[] = []
    let key = osloDateKey(minMs)
    let t = osloMidnight(key)
    if (t < minMs) {
      t += DAY + 2 * HOUR
      key = osloDateKey(t)
      t = osloMidnight(key)
    }
    let i = 0
    while (t <= maxMs && i < 400) {
      if (i % step === 0) ticks.push(t)
      const next = t + DAY + 2 * HOUR
      t = osloMidnight(osloDateKey(next))
      i++
    }
    return { ticks, showTime: false }
  }
  const hours = span / HOUR
  const step = [1, 2, 3, 6, 12].find((s) => hours / s <= maxTicks) ?? 12
  const first = Math.ceil(minMs / (step * HOUR)) * step * HOUR
  const ticks: number[] = []
  for (let t = first; t <= maxMs; t += step * HOUR) ticks.push(t)
  return { ticks, showTime: true }
}

/** Tick label for timeTicks(). */
export function formatTick(ms: number, showTime: boolean): string {
  return showTime ? formatTime(ms) : formatDate(ms)
}

/** Tooltip title for a time point: "17 сент, 14:28" or "17 сент" for day buckets. */
export function formatPointTime(ms: number, withTime = true): string {
  return withTime ? `${formatDate(ms)}, ${formatTime(ms)}` : formatDate(ms)
}

// ---------------------------------------------------------------------------------------------
// Value helpers
// ---------------------------------------------------------------------------------------------

export interface NiceScaleOptions {
  /** Preferred number of ticks. Several nearby counts are tried; the tightest fit wins. */
  count?: number
  /** Force the domain to start at 0. */
  zeroBased?: boolean
  /** Counts: only integer steps (1/2/5 × 10ⁿ), never 2,5. */
  integer?: boolean
}

export interface NiceScale {
  domain: [number, number]
  ticks: number[]
}

function scaleForCount(lo: number, hi: number, count: number, integer: boolean): NiceScale {
  const rawStep = (hi - lo) / Math.max(1, count - 1)
  const mag = 10 ** Math.floor(Math.log10(rawStep))
  const multipliers = integer ? [1, 2, 5, 10] : [1, 2, 2.5, 5, 10]
  let step = (multipliers.find((m) => m * mag >= rawStep) ?? 10) * mag
  if (integer) step = Math.max(1, Math.round(step))
  const start = Math.floor(lo / step) * step
  const end = Math.ceil(hi / step) * step
  const ticks: number[] = []
  for (let v = start; v <= end + step / 2; v += step) ticks.push(Math.round(v * 1e6) / 1e6)
  return { domain: [start, end], ticks }
}

/**
 * Round axis domain + ticks (1/2/2.5/5 × 10ⁿ steps) for a value range, e.g. prices 1 390…1 429 →
 * [1 360, 1 440] with ticks every 20. `zeroBased` forces the domain to start at 0.
 *
 * A single tick count often overshoots badly — 0…4 200 kr with 4 ticks rounds the axis up to 6 000
 * and leaves 40% of the plot empty. So neighbouring counts are tried and the one whose domain hugs
 * the data most closely wins (0…5 000 here), while still ending on a round number.
 */
export function niceScale(min: number, max: number, { count = 5, zeroBased = false, integer = false }: NiceScaleOptions = {}): NiceScale {
  let lo = zeroBased ? Math.min(0, min) : min
  let hi = max
  if (!Number.isFinite(lo) || !Number.isFinite(hi)) return { domain: [0, 1], ticks: [0, 1] }
  if (hi === lo) {
    const pad = Math.max(integer ? 1 : Math.abs(hi) * 0.05 || 1, Math.abs(hi) * 0.05)
    hi += pad
    if (!zeroBased) lo -= pad
  }
  const span = hi - lo || 1
  let best: NiceScale | null = null
  let bestWaste = Infinity
  for (const c of [count, count + 1, count + 2, count - 1]) {
    if (c < 3 || c > 9) continue
    const s = scaleForCount(lo, hi, c, integer)
    if (s.ticks.length > 9) continue
    // how much of the plot the padding eats, weighted so an axis that misses `count` still loses ties
    const waste = (s.domain[1] - hi + (lo - s.domain[0])) / span + Math.abs(s.ticks.length - count) * 0.02
    if (waste < bestWaste) {
      best = s
      bestWaste = waste
    }
  }
  return best ?? scaleForCount(lo, hi, count, integer)
}

/**
 * Round TICKS but a domain that stops just past the data — for plots where the axis end carries no
 * meaning of its own (scatter, dot plot). `niceScale` has to end on a tick, so 0…4 100 kr rounds up
 * to 5 000 and the top fifth of the plot is empty with an unused 5 000 gridline. Here the ticks stay
 * 0/1000/2000/3000/4000 and the axis ends at ~4 270, so the marks use the whole frame.
 *
 * Bars and areas keep `niceScale`: a bar's length is read against the axis end, so it must be round.
 */
export function tightScale(min: number, max: number, options: NiceScaleOptions & { pad?: number } = {}): NiceScale {
  const { pad = 0.04, ...rest } = options
  const base = niceScale(min, max, rest)
  if (!Number.isFinite(max) || max <= min) return base
  const lo = rest.zeroBased ? Math.min(0, min) : base.domain[0]
  const hi = max + (max - lo) * pad
  const ticks = base.ticks.filter((t) => t >= lo - 1e-9 && t <= hi + 1e-9)
  return { domain: [lo, hi], ticks: ticks.length >= 2 ? ticks : base.ticks }
}

/** Domain for a 0-based axis that just clears the data: niceCeil(4200) → 5000, niceCeil(9, true) → 10. */
export function niceCeil(max: number, integer = false): number {
  if (!Number.isFinite(max) || max <= 0) return integer ? 1 : 1
  return niceScale(0, max, { zeroBased: true, integer }).domain[1]
}
