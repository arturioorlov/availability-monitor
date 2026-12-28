import { useMemo, type ReactNode } from 'react'

import { Tooltip } from '@/components/ui/tooltip'
import { EmptyState } from '@/components/ui/states'
import { cn } from '@/lib/cn'
import { formatCompact, formatInt, formatNokPerM2 } from '@/lib/format'

import { ChartFrame, ChartLegend, niceScale } from './parts'
import { resolveColor, useChartTheme } from './theme'
import type { BarRow, BarSeriesDef } from './GroupedBars'

export interface DotPlotProps {
  /** Same shape as GroupedBars: one row per category, series values as numbers (missing = absent). */
  data: readonly BarRow[]
  series: readonly BarSeriesDef[]
  ariaLabel: string
  valueFormat?: (n: number) => string
  /** Direct label at each dot; the unit is stated once in `unit`, so this is a bare number. */
  labelFormat?: (n: number) => string
  tickFormat?: (n: number) => string
  /** Dots encode value by POSITION, so unlike a bar they need no zero baseline. Default false. */
  zeroBased?: boolean
  /** Unit caption above the plot. */
  unit?: ReactNode
  /** Caption for the row labels, e.g. "размер, м²". */
  rowUnit?: ReactNode
  /** Extra text per value in the tooltip, e.g. `${n} поз.` from a count field. */
  describe?: (row: BarRow, seriesKey: string) => ReactNode
  emptyMessage?: ReactNode
  stale?: boolean
  className?: string
}

/** Below this share of the track two labels would touch, so the second one drops to the lower level. */
const LABEL_GAP_PCT = 13
/** Dots are inset from both ends so an extreme value is never half-clipped by the track's edge. */
const INSET_PCT = 4

/**
 * One row per category, one dot per series on a shared axis — the honest form for SPARSE
 * many-series data.
 *
 * Grouped bars needed every series present in every category to read correctly. With 4 districts ×
 * 6 size buckets and only ~15 of 24 cells populated, Recharts left-packed whatever bars existed:
 * ~10px hairlines visibly off-centre from their own tick, with phantom gaps where an absent series
 * would have been. A dot plot has no such coupling — a missing series simply leaves a gap, nothing
 * shifts, and every value can carry its own label, so all 15 numbers are directly readable.
 */
export function DotPlot({
  data,
  series,
  ariaLabel,
  valueFormat = formatNokPerM2,
  labelFormat = formatInt,
  tickFormat = formatCompact,
  zeroBased = false,
  unit,
  rowUnit,
  describe,
  emptyMessage = 'Нет данных для сравнения',
  stale,
  className,
}: DotPlotProps) {
  const theme = useChartTheme()

  const values = useMemo(
    () =>
      data.flatMap((row) => series.map((s) => row[s.key])).filter((v): v is number => typeof v === 'number' && Number.isFinite(v)),
    [data, series],
  )

  if (!values.length || series.length === 0) return <EmptyState compact title={emptyMessage} className={className} />

  const colors = series.map((s, i) => resolveColor(theme, s.color, ((i % 8) + 1) as 1))
  // A 0-based axis for values clustered at 256–345 kr/м² pushed every dot into the right third and
  // left 60% of each row empty — the same wasted domain the scatter was pulled up on.
  const scale = niceScale(Math.min(...values), Math.max(...values), { zeroBased, count: 5 })
  const [lo, hi] = scale.domain
  const pct = (v: number) => INSET_PCT + ((v - lo) / (hi - lo)) * (100 - 2 * INSET_PCT)

  const rows = data
    .map((row) => {
      const marks = series
        .map((s, i) => ({ s, color: colors[i], value: row[s.key] }))
        .filter((m): m is { s: BarSeriesDef; color: string; value: number } => typeof m.value === 'number' && Number.isFinite(m.value))
        .sort((a, b) => a.value - b.value)
      // Two label levels: a label drops below the dot only when the neighbour above would touch it.
      let lastTop = -Infinity
      const placed = marks.map((m) => {
        const p = pct(m.value)
        const below = p - lastTop < LABEL_GAP_PCT
        if (!below) lastTop = p
        return { ...m, p, below }
      })
      return { row, marks: placed }
    })
    .filter((r) => r.marks.length > 0)

  return (
    <ChartFrame
      ariaLabel={ariaLabel}
      unit={unit}
      stale={stale}
      className={className}
      legend={series.length > 1 ? <ChartLegend items={series.map((s, i) => ({ key: s.key, label: s.label, color: colors[i], shape: 'dot' }))} /> : undefined}
    >
      <div className="grid grid-cols-[minmax(2.5rem,auto)_1fr] items-center gap-x-3">
        {rows.map(({ row, marks }) => (
          <div key={row.category} className="contents">
            <div className="num py-1 text-right text-[13px] leading-5 text-fg-2">{row.label}</div>
            <div className="relative h-14 min-w-0">
              {/* recessive gridlines, one per tick, doubling as the axis */}
              {scale.ticks.map((t) => (
                <span
                  key={t}
                  aria-hidden
                  className="absolute inset-y-1 w-px"
                  style={{ left: `${pct(t)}%`, background: theme.grid }}
                />
              ))}
              {marks.map((m) => (
                <Tooltip
                  key={m.s.key}
                  content={
                    <span className="block">
                      <span className="font-medium">{m.s.label}</span>
                      <span className="num block text-fg-3">
                        {valueFormat(m.value)}
                        {describe?.(row, m.s.key) ? <> · {describe(row, m.s.key)}</> : null}
                      </span>
                    </span>
                  }
                >
                  <button
                    type="button"
                    aria-label={`${row.label}, ${m.s.label}: ${valueFormat(m.value)}`}
                    className="focus-ring absolute top-1/2 grid size-9 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full"
                    style={{ left: `${m.p}%` }}
                  >
                    {/* 2px surface ring so coincident dots stay countable */}
                    <span
                      aria-hidden
                      className="size-[9px] rounded-full"
                      style={{ background: m.color, boxShadow: `0 0 0 2px ${theme.surface}` }}
                    />
                    <span
                      aria-hidden
                      className={cn(
                        'num absolute left-1/2 -translate-x-1/2 whitespace-nowrap text-[11px] leading-4 text-fg-2',
                        m.below ? 'top-[1.5rem]' : 'bottom-[1.5rem]',
                      )}
                    >
                      {labelFormat(m.value)}
                    </span>
                  </button>
                </Tooltip>
              ))}
            </div>
          </div>
        ))}
        <div className="num pt-1 text-right text-[11px] leading-4 text-fg-3">{rowUnit}</div>
        <div className="relative h-4 min-w-0">
          {scale.ticks.map((t, i) => (
            <span
              key={t}
              className={cn(
                'num absolute top-0 text-[11px] leading-4 text-fg-3',
                // end ticks align to their gridline's outer edge so neither label leaves the track
                i === 0 ? 'translate-x-0' : i === scale.ticks.length - 1 ? '-translate-x-full' : '-translate-x-1/2',
              )}
              style={{ left: `${pct(t)}%` }}
            >
              {tickFormat(t)}
            </span>
          ))}
        </div>
      </div>
    </ChartFrame>
  )
}
