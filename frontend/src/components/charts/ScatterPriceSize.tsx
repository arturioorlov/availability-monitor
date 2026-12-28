import { useMemo, useState, type ReactNode } from 'react'
import { CartesianGrid, ResponsiveContainer, Scatter, ScatterChart, Tooltip, XAxis, YAxis } from 'recharts'

import { EmptyState } from '@/components/ui/states'
import { formatCompact, formatNumber, formatM2, formatNok } from '@/lib/format'

import { ChartFrame, ChartLegend, ChartTooltipBox, LegendSwatch, tightScale, type TooltipRow } from './parts'
import { axisProps, resolveColor, useChartTheme, type ChartColor } from './theme'

export interface ScatterDatum {
  id: string | number
  /** Size, m². */
  x: number | null | undefined
  /** Price per month, NOK. */
  y: number | null | undefined
  /** Series key (operator key). Colour follows this key, never the row order. */
  group: string
  groupLabel: string
  /** Colour for the group: OPERATOR_SLOT[key] (1–8) or 'muted' for "Прочие". */
  color?: ChartColor
  /** Available now → filled dot; otherwise a hollow ring in the same hue. */
  highlighted?: boolean
  /** Tooltip title, e.g. listing name. */
  title?: ReactNode
  /** Extra tooltip rows after price and size (price per m², …). */
  rows?: TooltipRow[]
  /** Tooltip footer (facility, category, promo). */
  details?: ReactNode
}

export interface ScatterPriceSizeProps {
  data: readonly ScatterDatum[]
  ariaLabel: string
  height?: number
  xFormat?: (n: number) => string
  yFormat?: (n: number) => string
  /** Unit of the y axis (caption flush above the axis). */
  unit?: ReactNode
  /** Unit of the x axis, drawn as an axis label under the ticks. */
  xUnit?: string
  /** Legend labels for the two marks. */
  highlightLabel?: string
  otherLabel?: string
  onPointClick?: (d: ScatterDatum) => void
  /** Controlled emphasis: a group key to highlight (others muted). */
  emphasis?: string | null
  onEmphasisChange?: (group: string | null) => void
  emptyMessage?: ReactNode
  className?: string
}

/**
 * Price per month vs size m², one colour per operator.
 *
 * Two channels, two encodings — they must not fight. Availability used to be OPACITY, and a 35%
 * #d95926 orange composites to a muddy ~#5A2F20 on the dark surface: most dots ended up unnameable
 * browns matching no legend swatch, so neither operator nor availability could be read. Now SHAPE
 * carries availability (filled dot with a surface halo = free, hollow full-chroma ring = taken) and
 * hue stays at full chroma, which is exactly the composite encoding the all-pairs rule asks for.
 * The legend says so in two labelled rows rather than mixing both channels into one flat list.
 *
 * Clicking a legend entry emphasises that operator (the rest turn muted) — with more than 3
 * operators that is how readers separate them reliably. Hit area per point is 24px.
 */
export function ScatterPriceSize({
  data,
  ariaLabel,
  height = 320,
  xFormat = (n) => formatNumber(n, 1),
  yFormat = formatNok,
  unit = 'kr/мес',
  xUnit = 'площадь, м²',
  highlightLabel = 'свободно',
  otherLabel = 'занято / нет данных',
  onPointClick,
  emphasis: controlledEmphasis,
  onEmphasisChange,
  emptyMessage = 'Нет позиций с ценой и площадью',
  className,
}: ScatterPriceSizeProps) {
  const theme = useChartTheme()
  const [innerEmphasis, setInnerEmphasis] = useState<string | null>(null)
  const emphasis = controlledEmphasis !== undefined ? controlledEmphasis : innerEmphasis
  const setEmphasis = (g: string | null) => {
    if (onEmphasisChange) onEmphasisChange(g)
    if (controlledEmphasis === undefined) setInnerEmphasis(g)
  }

  const points = useMemo(
    () =>
      data.filter(
        (d): d is ScatterDatum & { x: number; y: number } =>
          typeof d.x === 'number' && Number.isFinite(d.x) && d.x > 0 && typeof d.y === 'number' && Number.isFinite(d.y),
      ),
    [data],
  )

  const groups = useMemo(() => {
    const map = new Map<string, { key: string; label: string; color: ChartColor | undefined; count: number }>()
    for (const p of points) {
      const g = map.get(p.group)
      if (g) g.count++
      else map.set(p.group, { key: p.group, label: p.groupLabel, color: p.color, count: 1 })
    }
    return [...map.values()]
  }, [points])

  if (points.length === 0) {
    return <EmptyState compact title={emptyMessage} className={className} />
  }

  const colorOf = (d: { group: string; color?: ChartColor }) => {
    if (emphasis && d.group !== emphasis) return theme.muted
    return resolveColor(theme, d.color, 1)
  }

  // Draw emphasised group last so it sits on top; free units above taken ones, they are the signal.
  const ordered = [...points].sort(
    (a, b) =>
      Number(Boolean(emphasis) && a.group === emphasis) - Number(Boolean(emphasis) && b.group === emphasis) ||
      Number(Boolean(a.highlighted)) - Number(Boolean(b.highlighted)),
  )

  // Round ticks, domain stopping just past the data: a 0…5 000 kr axis for a 4 100 kr maximum left
  // the top fifth of the plot empty and the 5 000 gridline unused.
  const xScale = tightScale(0, Math.max(...points.map((p) => p.x)), { zeroBased: true, count: 5 })
  const yScale = tightScale(0, Math.max(...points.map((p) => p.y)), { zeroBased: true, count: 5 })

  return (
    <ChartFrame
      ariaLabel={ariaLabel}
      unit={unit}
      className={className}
      legend={
        // Two channels, two labelled rows. One flat row of identical dots taught "dim = grey" with a
        // grey swatch while the plot showed full-chroma marks, and stacked colour and availability
        // into a single key.
        <div className="flex flex-col gap-1.5 text-xs">
          <div className="flex min-w-0 items-baseline gap-2">
            <span className="shrink-0 pt-px text-fg-3">Оператор:</span>
            <ChartLegend
              className="min-w-0"
              onItemClick={(key) => setEmphasis(emphasis === key ? null : key)}
              items={groups.map((g) => ({
                key: g.key,
                label: g.label,
                color: resolveColor(theme, g.color, 1),
                shape: 'dot',
                active: emphasis === g.key,
                dimmed: Boolean(emphasis && emphasis !== g.key),
              }))}
            />
          </div>
          <div className="flex min-w-0 flex-wrap items-baseline gap-x-4 gap-y-1 text-fg-3">
            <span className="shrink-0">Наличие:</span>
            {/* The glyphs ARE the marks on the plot, drawn in ink so they teach shape, not colour. */}
            <span className="inline-flex items-center gap-1.5">
              <LegendSwatch color={theme.fg2} shape="dot" />
              {highlightLabel}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <LegendSwatch color={theme.fg2} shape="ring" />
              {otherLabel}
            </span>
            {emphasis && (
              <button
                type="button"
                className="focus-ring rounded px-1 text-accent hover:underline"
                onClick={() => setEmphasis(null)}
              >
                Показать всех
              </button>
            )}
          </div>
        </div>
      }
    >
      <div style={{ height }}>
        <ResponsiveContainer width="100%" height="100%">
          {/* no plot frame and no vertical gridlines: horizontal rules alone are enough to read a value */}
          <ScatterChart margin={{ top: 8, right: 12, bottom: 20, left: 0 }}>
            <CartesianGrid vertical={false} stroke={theme.grid} />
            <XAxis
              type="number"
              dataKey="x"
              name="Площадь"
              domain={xScale.domain}
              ticks={xScale.ticks}
              tickFormatter={(v: number) => `${xFormat(v)}`}
              {...axisProps(theme)}
              label={{ value: xUnit, position: 'insideBottom', offset: -16, fill: theme.fg3, fontSize: 11 }}
            />
            <YAxis
              type="number"
              dataKey="y"
              name="Цена"
              domain={yScale.domain}
              ticks={yScale.ticks}
              width={52}
              {...axisProps(theme)}
              axisLine={false}
              tickFormatter={(v: number) => formatCompact(v)}
            />
            <Tooltip
              cursor={false}
              isAnimationActive={false}
              content={({ active, payload }) => {
                if (!active || !payload?.length) return null
                const d = payload[0]?.payload as (ScatterDatum & { x: number; y: number }) | undefined
                if (!d) return null
                return (
                  <ChartTooltipBox
                    title={d.title ?? d.groupLabel}
                    rows={[
                      { key: 'y', label: 'Цена в месяц', value: yFormat(d.y), color: colorOf(d), shape: 'dot' },
                      { key: 'x', label: 'Площадь', value: formatM2(d.x) },
                      ...(d.rows ?? []),
                    ]}
                    footer={d.details}
                  />
                )
              }}
            />
            <Scatter
              data={ordered}
              isAnimationActive={false}
              onClick={onPointClick ? (p) => onPointClick((p as { payload: ScatterDatum }).payload) : undefined}
              shape={(props: { cx?: number; cy?: number; payload?: ScatterDatum }) => {
                const { cx, cy, payload } = props
                if (cx == null || cy == null || !payload) return <g />
                const c = colorOf(payload)
                const muted = Boolean(emphasis && payload.group !== emphasis)
                const dim = muted ? 0.45 : 1
                // Deterministic ±1.5px nudge from the row id: the 1–8 м² cluster stacks coincident
                // prices into one blob, and a stable offset separates them without moving the data
                // (the same point lands in the same place on every render).
                const jx = ((hash(payload.id) % 7) - 3) * 0.5
                return (
                  <g style={{ cursor: onPointClick ? 'pointer' : 'default' }}>
                    {/* 24px transparent hit target */}
                    <circle cx={cx + jx} cy={cy} r={12} fill="transparent" />
                    {payload.highlighted ? (
                      <circle cx={cx + jx} cy={cy} r={4.5} fill={c} stroke={theme.surface} strokeWidth={1.5} opacity={dim} />
                    ) : (
                      <circle cx={cx + jx} cy={cy} r={4} fill="none" stroke={c} strokeWidth={1.4} opacity={dim} />
                    )}
                  </g>
                )
              }}
            />
          </ScatterChart>
        </ResponsiveContainer>
      </div>
    </ChartFrame>
  )
}

/** Stable small hash of a point id, for the anti-overplot nudge. */
function hash(id: string | number): number {
  const s = String(id)
  let h = 0
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0
  return h
}
