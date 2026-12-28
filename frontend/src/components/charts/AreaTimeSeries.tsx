import { useMemo, type ReactNode } from 'react'
import { Area, AreaChart, CartesianGrid, ReferenceArea, ReferenceDot, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'

import { DataSparseNotice } from '@/components/ui/states'
import { formatCompact, formatDate, formatInt } from '@/lib/format'

import { ChartFrame, ChartLegend, ChartTooltipBox, formatPointTime, formatTick, niceScale, timeTicks, toMs } from './parts'
import { axisProps, resolveColor, useChartTheme, type ChartColor } from './theme'

export interface TimeSeriesDef {
  /** Property name in each data row. */
  key: string
  label: string
  /** Series slot 1–8 (entity-stable, e.g. DISTRICT_SLOT[key]), a status tone, 'accent' or 'muted'. */
  color?: ChartColor
}

export type TimeRow = { t: string | number | Date } & Record<string, unknown>

export interface AreaTimeSeriesProps {
  /** Rows sorted or unsorted by time; values null = gap. */
  data: readonly TimeRow[]
  series: readonly TimeSeriesDef[]
  /** Required: what the chart shows (screen readers). */
  ariaLabel: string
  height?: number
  /** Value formatter for ticks/tooltip (default integer). */
  valueFormat?: (n: number) => string
  /** Unit caption above the plot, e.g. "боксов". */
  unit?: ReactNode
  /** Line interpolation: 'stepAfter' for snapshot counts (default), 'monotone' for smooth aggregates. */
  curve?: 'stepAfter' | 'monotone' | 'linear'
  /** Day buckets: tooltip shows the date without time. */
  dailyBuckets?: boolean
  /** Fewer non-null points than this renders <DataSparseNotice>. Default 2. */
  minPoints?: number
  /** History start for the sparse notice. */
  since?: string | null
  /** Custom sparse message. */
  sparseMessage?: ReactNode
  /** Force y-axis from 0 (default true for counts). */
  zeroBased?: boolean
  /** Dim while refetching. */
  stale?: boolean
  /** Extra line under the tooltip rows for a time point. */
  tooltipFooter?: (row: TimeRow) => ReactNode
  /**
   * Carry the last value one bucket further so the final step gets a readable plateau instead of a
   * bare vertical sliver flush against the right edge. Default true for step curves — the current
   * state is the most important point on the chart and it was the least readable one.
   */
  extendLast?: boolean
  /**
   * Tint runs where the (single) series sits at 0 — a sold-out facility's line and fill collapse onto
   * the x-axis and become indistinguishable from the axis itself, so "fully sold out for four days"
   * looked like "chart ended". Default true for a single zero-based series.
   */
  markZeroRuns?: boolean
  className?: string
}

/**
 * Change over time. One series → area with a 10% wash (no legend; the card title names it).
 * Several series → 2px lines with a legend. Crosshair tooltip lists every series at that time.
 *
 *   <AreaTimeSeries ariaLabel="Свободные боксы" unit="боксов"
 *     data={points.map(p => ({ t: p.observed_at, units: p.units_available_sum, listings: p.listings_available }))}
 *     series={[{ key: 'units', label: 'Свободно боксов', color: 'available' }]} since={summary?.data_since} />
 */
/** Consecutive runs (≥2 points) where a series sits at exactly 0. */
function findZeroRuns(rows: readonly (TimeRow & { __t: number })[], key: string): { from: number; to: number }[] {
  const out: { from: number; to: number }[] = []
  let start: number | null = null
  let count = 0
  for (const r of rows) {
    if (r[key] === 0) {
      if (start == null) start = r.__t
      count++
    } else {
      if (start != null && count >= 2) out.push({ from: start, to: r.__t })
      start = null
      count = 0
    }
  }
  if (start != null && count >= 2) out.push({ from: start, to: rows[rows.length - 1].__t })
  return out
}

export function AreaTimeSeries({
  data,
  series,
  ariaLabel,
  height = 240,
  valueFormat = formatInt,
  unit,
  curve = 'stepAfter',
  dailyBuckets = false,
  minPoints = 2,
  since,
  sparseMessage,
  zeroBased = true,
  stale,
  tooltipFooter,
  extendLast,
  markZeroRuns,
  className,
}: AreaTimeSeriesProps) {
  const theme = useChartTheme()
  const rows = useMemo(
    () =>
      data
        .map((r): TimeRow & { __t: number } => ({ ...r, __t: toMs(r.t) }))
        .filter((r) => Number.isFinite(r.__t))
        .sort((a, b) => a.__t - b.__t),
    [data],
  )
  const nonNullPoints = rows.filter((r) => series.some((s) => typeof r[s.key] === 'number')).length
  const single = series.length === 1

  if (nonNullPoints < minPoints) {
    return (
      <DataSparseNotice since={since} height={height} className={className}>
        {sparseMessage}
      </DataSparseNotice>
    )
  }

  const min = rows[0].__t
  const lastReal = rows[rows.length - 1]
  const step = rows.length > 1 ? Math.max(1, Math.round((lastReal.__t - min) / (rows.length - 1))) : 0
  const stepCurve = curve === 'stepAfter'
  const plateau = (extendLast ?? stepCurve) && step > 0
  // `__synthetic` rows exist only to give the last step a plateau; they carry no tooltip.
  const plotRows = plateau ? [...rows, { ...lastReal, __t: lastReal.__t + step, __synthetic: true }] : rows
  const max = plotRows[plotRows.length - 1].__t
  const { ticks, showTime } = timeTicks(min, lastReal.__t)
  const colors = series.map((s, i) => resolveColor(theme, s.color, ((i % 8) + 1) as 1))

  const lastValue = typeof lastReal[series[0].key] === 'number' ? (lastReal[series[0].key] as number) : null
  const zeroRuns = single && zeroBased && (markZeroRuns ?? true) ? findZeroRuns(rows, series[0].key) : []

  // Counts: an axis that stops just above the data. 9 free boxes gives 0–10, not 0–12.
  const values = rows.flatMap((r) => series.map((s) => r[s.key])).filter((v): v is number => typeof v === 'number' && Number.isFinite(v))
  const yScale = values.length
    ? niceScale(Math.min(...values), Math.max(...values), { zeroBased, integer: true })
    : null

  return (
    <ChartFrame
      ariaLabel={ariaLabel}
      unit={unit}
      stale={stale}
      className={className}
      legend={
        single ? undefined : (
          <ChartLegend items={series.map((s, i) => ({ key: s.key, label: s.label, color: colors[i], shape: 'line' }))} />
        )
      }
    >
      <div style={{ height }}>
        <ResponsiveContainer width="100%" height="100%">
          <AreaChart data={plotRows} margin={{ top: 8, right: 16, bottom: 0, left: 0 }} accessibilityLayer>
            <CartesianGrid vertical={false} stroke={theme.grid} strokeWidth={1} />
            <XAxis
              dataKey="__t"
              type="number"
              scale="time"
              domain={[min, max]}
              ticks={ticks}
              tickFormatter={(v: number) => formatTick(v, showTime)}
              {...axisProps(theme)}
              minTickGap={24}
            />
            <YAxis
              {...axisProps(theme)}
              axisLine={false}
              width={44}
              allowDecimals={false}
              domain={yScale?.domain ?? (zeroBased ? [0, 'auto'] : ['auto', 'auto'])}
              ticks={yScale?.ticks}
              tickFormatter={(v: number) => formatCompact(v)}
            />
            <Tooltip
              cursor={{ stroke: theme.axis, strokeWidth: 1 }}
              isAnimationActive={false}
              content={({ active, payload }) => {
                if (!active || !payload?.length) return null
                const row = payload[0]?.payload as (TimeRow & { __t: number; __synthetic?: boolean }) | undefined
                if (!row || row.__synthetic) return null
                return (
                  <ChartTooltipBox
                    title={formatPointTime(row.__t, !dailyBuckets)}
                    rows={series.map((s, i) => {
                      const v = row[s.key]
                      return {
                        key: s.key,
                        label: s.label,
                        value: typeof v === 'number' ? valueFormat(v) : '—',
                        color: colors[i],
                        // Mirror the mark: a filled area gets a filled swatch. A 14px dash before a
                        // number read as a minus sign in a single-series tooltip.
                        shape: (single ? 'rect' : 'line') as 'rect' | 'line',
                      }
                    })}
                    footer={tooltipFooter?.(row)}
                  />
                )
              }}
            />
            {zeroRuns.map((r, i) => (
              <ReferenceArea
                key={`zero-${r.from}`}
                x1={r.from}
                x2={r.to}
                fill={theme.status.soldout}
                fillOpacity={0.16}
                stroke="none"
                // Only the run that is still going gets a label. Labelling every short dip stacked
                // «всё занято с 21 авгвсё занято с 26 авг…» into unreadable mush.
                label={
                  i === zeroRuns.length - 1 && r.to >= lastReal.__t
                    ? {
                        value: `всё занято с ${formatDate(r.from)}`,
                        position: 'insideTopRight',
                        fill: theme.status.soldout,
                        fontSize: 11,
                        offset: 8,
                      }
                    : undefined
                }
              />
            ))}
            {series.map((s, i) => (
              <Area
                key={s.key}
                dataKey={s.key}
                name={s.label}
                type={curve}
                stroke={colors[i]}
                strokeWidth={2}
                strokeLinejoin="round"
                strokeLinecap="round"
                fill={colors[i]}
                fillOpacity={single ? 0.1 : 0}
                connectNulls={false}
                dot={false}
                activeDot={{ r: 4, stroke: theme.surface, strokeWidth: 2, fill: colors[i] }}
                isAnimationActive={rows.length < 400}
                animationDuration={500}
              />
            ))}
            {/* Same accent last-point dot the KPI sparklines use, plus the value at the right edge:
                "where are we right now" should be the first thing the eye lands on. */}
            {lastValue != null && (
              <ReferenceDot
                x={lastReal.__t}
                y={lastValue}
                r={3.5}
                fill={theme.accent}
                stroke={theme.surface}
                strokeWidth={2}
                label={{
                  value: valueFormat(lastValue),
                  position: 'right',
                  fill: theme.fg2,
                  fontSize: 11,
                  offset: 6,
                }}
              />
            )}
          </AreaChart>
        </ResponsiveContainer>
      </div>
    </ChartFrame>
  )
}
