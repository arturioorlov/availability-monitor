import { useMemo, type ReactNode } from 'react'
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'

import { EmptyState } from '@/components/ui/states'
import { formatCompact, formatNokPerM2 } from '@/lib/format'

import { ChartFrame, ChartLegend, ChartTooltipBox, niceScale } from './parts'
import { axisProps, resolveColor, useChartTheme, type ChartColor } from './theme'

export interface BarSeriesDef {
  /** Property name in each row. */
  key: string
  label: string
  /** Entity-stable colour: DISTRICT_SLOT[key] / OPERATOR_SLOT[key]; 'muted' for "Прочие". */
  color?: ChartColor
}

export type BarRow = { category: string; label: string } & Record<string, unknown>

export interface GroupedBarsProps {
  /** One row per category (x position), e.g. size bucket; series values as numbers (null = no data). */
  data: readonly BarRow[]
  series: readonly BarSeriesDef[]
  ariaLabel: string
  height?: number
  valueFormat?: (n: number) => string
  /** Axis tick format (default compact numbers). */
  tickFormat?: (n: number) => string
  unit?: ReactNode
  /** Unit of the x axis, e.g. "размер, м²" — drawn as an axis label under the ticks. */
  xUnit?: string
  /** Extra text per value in the tooltip, e.g. `${n} поз.` from a count field. */
  describe?: (row: BarRow, seriesKey: string) => ReactNode
  emptyMessage?: ReactNode
  stale?: boolean
  className?: string
}

/**
 * Grouped columns: categories on x, one bar per series (e.g. price per m² by size bucket × district).
 *
 * Only for DENSE data — every series present in (nearly) every category. With sparse series Recharts
 * left-packs whatever bars exist, so groups drift off their own ticks and absent series leave phantom
 * gaps; use <DotPlot> instead, which has no such coupling.
 * Bars ≤ 24px, 4px rounded tops, 2px surface gap between neighbours; tooltip lists every series of
 * the hovered category. Missing values leave a gap (shown as "—" in the tooltip), never a zero bar.
 *
 *   <GroupedBars ariaLabel="Цена за м² по размерам" unit="kr/м² в месяц"
 *     data={SIZE_BUCKETS.map(b => ({ category: b.key, label: b.short, districts_1: 180, district_two: 150 }))}
 *     series={[{ key: 'districts_1', label: 'districts_1', color: DISTRICT_SLOT.districts_1 }, …]} />
 */
export function GroupedBars({
  data,
  series,
  ariaLabel,
  height = 280,
  valueFormat = formatNokPerM2,
  tickFormat = formatCompact,
  unit,
  xUnit,
  describe,
  emptyMessage = 'Нет данных для сравнения',
  stale,
  className,
}: GroupedBarsProps) {
  const theme = useChartTheme()
  const hasAny = useMemo(
    () => data.some((row) => series.some((s) => typeof row[s.key] === 'number' && Number.isFinite(row[s.key] as number))),
    [data, series],
  )

  if (!hasAny || series.length === 0) return <EmptyState compact title={emptyMessage} className={className} />

  const colors = series.map((s, i) => resolveColor(theme, s.color, ((i % 8) + 1) as 1))
  const single = series.length === 1
  const values = data.flatMap((row) => series.map((s) => row[s.key])).filter((v): v is number => typeof v === 'number' && Number.isFinite(v))
  const yScale = values.length ? niceScale(0, Math.max(...values), { zeroBased: true }) : null

  return (
    <ChartFrame
      ariaLabel={ariaLabel}
      unit={unit}
      stale={stale}
      className={className}
      legend={
        single ? undefined : (
          <ChartLegend items={series.map((s, i) => ({ key: s.key, label: s.label, color: colors[i], shape: 'rect' }))} />
        )
      }
    >
      <div style={{ height }}>
        <ResponsiveContainer width="100%" height="100%">
          <BarChart
            data={data as BarRow[]}
            margin={{ top: 8, right: 12, bottom: xUnit ? 18 : 0, left: 0 }}
            barGap={2}
            barCategoryGap="28%"
          >
            <CartesianGrid vertical={false} stroke={theme.grid} />
            <XAxis
              dataKey="label"
              type="category"
              {...axisProps(theme)}
              interval={0}
              label={
                xUnit
                  ? { value: xUnit, position: 'insideBottom', offset: -14, fill: theme.fg3, fontSize: 11 }
                  : undefined
              }
            />
            <YAxis
              {...axisProps(theme)}
              axisLine={false}
              width={48}
              domain={yScale?.domain}
              ticks={yScale?.ticks}
              tickFormatter={(v: number) => tickFormat(v)}
            />
            <Tooltip
              cursor={{ fill: theme.grid }}
              isAnimationActive={false}
              // may leave the plot vertically, and stands off the cursor, so it never sits on the bars it describes
              allowEscapeViewBox={{ x: false, y: true }}
              offset={20}
              content={({ active, payload }) => {
                if (!active || !payload?.length) return null
                const row = payload[0]?.payload as BarRow | undefined
                if (!row) return null
                return (
                  <ChartTooltipBox
                    title={row.label}
                    rows={series.map((s, i) => {
                      const v = row[s.key]
                      const extra = describe?.(row, s.key)
                      return {
                        key: s.key,
                        label: (
                          <>
                            {s.label}
                            {extra ? <span className="text-fg-3"> · {extra}</span> : null}
                          </>
                        ),
                        value: typeof v === 'number' && Number.isFinite(v) ? valueFormat(v) : '—',
                        color: colors[i],
                        shape: 'rect' as const,
                      }
                    })}
                  />
                )
              }}
            />
            {series.map((s, i) => (
              <Bar
                key={s.key}
                dataKey={s.key}
                name={s.label}
                fill={colors[i]}
                maxBarSize={22}
                radius={[4, 4, 0, 0]}
                isAnimationActive={data.length * series.length < 200}
                animationDuration={450}
                activeBar={{ fillOpacity: 0.85 }}
              />
            ))}
          </BarChart>
        </ResponsiveContainer>
      </div>
    </ChartFrame>
  )
}
