import { useId, useMemo } from 'react'

import { cn } from '@/lib/cn'
import type { StatusTone } from '@/lib/i18n'

export interface SparklineProps {
  /** Evenly spaced values (oldest → newest); null = gap. */
  values: readonly (number | null | undefined)[]
  width?: number
  height?: number
  /** Line colour: muted ink by default (dataviz: trend in the de-emphasis hue, last point accented). */
  tone?: 'muted' | 'accent' | StatusTone
  /**
   * Soft area wash under the line. Off by default: under ~120px a fill reads as a solid block with a
   * hard right edge rather than as a chart (design critique «sparkline-fill-artifact»).
   */
  fill?: boolean
  /**
   * Snapshot counts are discrete, so the value holds until the next observation: 'stepAfter'
   * (default) never invents intermediate values the way a straight segment does. Use 'linear' only
   * for genuinely continuous measures.
   */
  curve?: 'stepAfter' | 'linear'
  /** Force the y-domain to start at 0 (counts). Default true. */
  zeroBased?: boolean
  /** Required: what the trend shows, e.g. "Свободные боксы за 30 дней". */
  ariaLabel: string
  className?: string
}

// CSS variables are applied via `style` (not SVG presentation attributes) for cross-browser support.
// `available` uses the -strong step: a 1.5px stroke antialiases toward the surface, and the base
// light-theme green measured 3.14:1 as a stroke (dark: 5.47:1) — the weakest mark on the page.
const TONE_VAR: Record<NonNullable<SparklineProps['tone']>, string> = {
  muted: 'var(--fg-3)',
  accent: 'var(--accent)',
  available: 'var(--available-strong)',
  soldout: 'var(--soldout)',
  reserve: 'var(--reserve)',
  unknown: 'var(--unknown)',
  waitlist: 'var(--waitlist)',
}

/**
 * Tiny inline trend (no axes, no hover). With fewer than 2 values it renders a flat muted
 * placeholder line so layouts stay stable; show a DataSparseNotice nearby if that matters.
 */
export function Sparkline({
  values,
  width = 96,
  height = 28,
  tone = 'muted',
  fill = false,
  curve = 'stepAfter',
  zeroBased = true,
  ariaLabel,
  className,
}: SparklineProps) {
  const gradientId = `spark-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`
  const pad = 3
  const geometry = useMemo(() => {
    const nums = values.map((v) => (typeof v === 'number' && Number.isFinite(v) ? v : null))
    const present = nums.filter((v): v is number => v !== null)
    if (present.length < 2) return null
    const min = zeroBased ? Math.min(0, ...present) : Math.min(...present)
    const max = Math.max(...present)
    const range = max - min || 1
    const stepX = (width - pad * 2) / Math.max(1, nums.length - 1)
    const pts = nums.map((v, i) =>
      v === null ? null : ([pad + i * stepX, height - pad - ((v - min) / range) * (height - pad * 2)] as const),
    )
    let line = ''
    let area = ''
    let segStart: number | null = null
    let prevY: number | null = null
    pts.forEach((p, i) => {
      if (!p) {
        if (segStart !== null && pts[i - 1]) area += `L${pts[i - 1]![0]},${height - pad}L${segStart},${height - pad}Z`
        segStart = null
        prevY = null
        return
      }
      if (segStart === null) {
        line += `M${p[0]},${p[1]}`
        area += `M${p[0]},${height - pad}L${p[0]},${p[1]}`
        segStart = p[0]
      } else if (curve === 'stepAfter' && prevY !== null) {
        // hold the previous value to this x, then rise/fall to the new one
        line += `L${p[0]},${prevY}L${p[0]},${p[1]}`
        area += `L${p[0]},${prevY}L${p[0]},${p[1]}`
      } else {
        line += `L${p[0]},${p[1]}`
        area += `L${p[0]},${p[1]}`
      }
      prevY = p[1]
    })
    const lastIndex = pts.length - 1 - [...pts].reverse().findIndex(Boolean)
    const last = pts[lastIndex]
    if (segStart !== null && last) area += `L${last[0]},${height - pad}L${segStart},${height - pad}Z`
    return { line, area, last }
  }, [values, width, height, zeroBased, curve])

  const color = TONE_VAR[tone]

  if (!geometry) {
    return (
      <svg width={width} height={height} className={cn('overflow-visible', className)} role="img" aria-label={`${ariaLabel}: мало данных`}>
        <line x1={pad} x2={width - pad} y1={height / 2} y2={height / 2} style={{ stroke: 'var(--line-strong)' }} strokeWidth={1.5} strokeLinecap="round" />
      </svg>
    )
  }

  return (
    <svg width={width} height={height} className={cn('overflow-visible', className)} role="img" aria-label={ariaLabel}>
      {fill && (
        <>
          <defs>
            <linearGradient id={gradientId} x1="0" x2="0" y1="0" y2="1">
              <stop offset="0%" style={{ stopColor: color, stopOpacity: 0.08 }} />
              <stop offset="100%" style={{ stopColor: color, stopOpacity: 0 }} />
            </linearGradient>
          </defs>
          <path d={geometry.area} fill={`url(#${gradientId})`} />
        </>
      )}
      <path
        d={geometry.line}
        fill="none"
        style={{ stroke: color, strokeOpacity: tone === 'muted' || tone === 'accent' ? 1 : 0.7 }}
        strokeWidth={1.5}
        strokeLinejoin="round"
        strokeLinecap="round"
      />
      {/* the accent has exactly one job in a sparkline: mark "now" */}
      {geometry.last && (
        <circle
          cx={geometry.last[0]}
          cy={geometry.last[1]}
          r={2.75}
          style={{ fill: 'var(--accent)', stroke: 'var(--surface)' }}
          strokeWidth={1.5}
        />
      )}
    </svg>
  )
}
