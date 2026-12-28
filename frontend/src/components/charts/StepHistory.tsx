import { useMemo, type ReactNode } from 'react'
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'

import { STATUS_TONE_BG, StatusDot } from '@/components/ui/status-badge'
import { DataSparseNotice } from '@/components/ui/states'
import { Tooltip as UiTooltip } from '@/components/ui/tooltip'
import { cn } from '@/lib/cn'
import { formatCompact, formatDate, formatNok } from '@/lib/format'
import { listingStatusLabel, listingStatusTone } from '@/lib/i18n'

import { ChartFrame, ChartLegend, ChartTooltipBox, formatPointTime, formatTick, niceScale, timeTicks, toMs } from './parts'
import { axisProps, resolveColor, useChartTheme, type ChartColor } from './theme'

export interface StepPoint {
  t: string | number | Date
  /** Main value (e.g. list price); null = unknown at that time. */
  value: number | null | undefined
  /** Optional second value drawn as its own line (e.g. promo price). */
  secondary?: number | null
  /** Listing status at that time; drives the status strip under the plot. */
  status?: string | null
}

export interface StepHistoryProps {
  data: readonly StepPoint[]
  /** Required: what the chart shows. */
  ariaLabel: string
  valueLabel?: string
  secondaryLabel?: string
  valueFormat?: (n: number) => string
  /** Unit caption above the plot. */
  unit?: ReactNode
  color?: ChartColor
  secondaryColor?: ChartColor
  /** Plot height without the status strip. */
  height?: number
  /** Carry the last observation to "now" so a single observation still draws a line. Default true. */
  extendToNow?: boolean
  now?: Date
  /** Default: shown when any point has a status. */
  showStatusStrip?: boolean
  /** y-axis from 0 (counts). Default false (prices: tight domain). */
  zeroBased?: boolean
  /**
   * Below this many distinct values the plot is dropped and only the status strip is drawn: a 250px
   * chart of two prices is not data-first, and the change list below the chart already says it better.
   */
  minDistinctValues?: number
  /** Shown in place of the plot when there are too few distinct values. */
  flatMessage?: ReactNode
  since?: string | null
  sparseMessage?: ReactNode
  className?: string
}

const Y_AXIS_W = 52
const RIGHT_MARGIN = 12
/** Height Recharts reserves for the x axis inside the plot box. */
const X_AXIS_H = 26
/** «нет данных» fits from about this share of the plot width. */
const GAP_LABEL_MIN_PCT = 11

type Row = { __t: number; value: number | null; secondary: number | null; status: string | null; synthetic: boolean }

/**
 * Value that changes in steps over time (price, status) — listing history drawer.
 * Lines hold their value until the next observation (stepAfter). A status strip under the plot shows
 * the listing status for each period (colour + legend with icon-free labels; tooltip names it too).
 *
 *   <StepHistory ariaLabel="История цены" unit="kr/мес" valueLabel="Цена" secondaryLabel="По акции"
 *     data={history.observations.map(o => ({ t: o.observed_at, value: o.price_nok, secondary: o.promo_price_nok, status: o.status }))} />
 */
export function StepHistory({
  data,
  ariaLabel,
  valueLabel = 'Цена',
  secondaryLabel = 'Цена по акции',
  valueFormat = formatNok,
  unit,
  color = 1,
  secondaryColor = 2,
  height = 180,
  extendToNow = true,
  now,
  showStatusStrip,
  zeroBased = false,
  minDistinctValues = 3,
  flatMessage,
  since,
  sparseMessage,
  className,
}: StepHistoryProps) {
  const theme = useChartTheme()

  const rows = useMemo<Row[]>(() => {
    const sorted = data
      .map((p) => ({
        __t: toMs(p.t),
        value: typeof p.value === 'number' && Number.isFinite(p.value) ? p.value : null,
        secondary: typeof p.secondary === 'number' && Number.isFinite(p.secondary) ? p.secondary : null,
        status: p.status ?? null,
        synthetic: false,
      }))
      .filter((r) => Number.isFinite(r.__t))
      .sort((a, b) => a.__t - b.__t)
    const last = sorted.at(-1)
    const nowMs = (now ?? new Date()).getTime()
    if (extendToNow && last && nowMs - last.__t > 60_000) sorted.push({ ...last, __t: nowMs, synthetic: true })
    return sorted
  }, [data, extendToNow, now])

  const realPoints = rows.filter((r) => !r.synthetic)
  const hasValues = rows.some((r) => r.value != null || r.secondary != null)
  const hasSecondary = rows.some((r) => r.secondary != null)
  const hasStatus = rows.some((r) => r.status)
  const strip = showStatusStrip ?? hasStatus

  if (realPoints.length === 0 || (!hasValues && !hasStatus) || rows.length < 2) {
    return (
      <DataSparseNotice since={since} height={height} className={className}>
        {sparseMessage ?? 'Наблюдений пока нет — история появится после следующих сборов.'}
      </DataSparseNotice>
    )
  }

  const min = rows[0].__t
  const max = rows[rows.length - 1].__t
  const { ticks, showTime } = timeTicks(min, max, 5)
  const mainColor = resolveColor(theme, color, 1)
  const secColor = resolveColor(theme, secondaryColor, 2)

  const values = rows.flatMap((r) => [r.value, r.secondary]).filter((v): v is number => v != null)
  const scale = values.length ? niceScale(Math.min(...values), Math.max(...values), { count: 4, zeroBased }) : null
  const distinct = new Set(values).size
  const showPlot = hasValues && distinct >= minDistinctValues

  const segments = strip ? statusSegments(rows, min, max) : []
  const statusesPresent = [...new Set(segments.map((s) => s.status))]
  const gaps = gapSpans(rows, min, max)

  return (
    <ChartFrame
      ariaLabel={ariaLabel}
      unit={showPlot ? unit : undefined}
      className={className}
      legend={
        hasSecondary ? (
          <ChartLegend
            items={[
              { key: 'value', label: valueLabel, color: mainColor, shape: 'line' },
              { key: 'secondary', label: secondaryLabel, color: secColor, shape: 'line' },
            ]}
          />
        ) : undefined
      }
    >
      {showPlot && (
        <div className="relative" style={{ height }}>
          {/* Periods when the listing was not on the site at all: the price line breaks there, and a
              hatched band says why instead of leaving a mysterious hole between two stubs. */}
          {gaps.length > 0 && (
            <div
              className="pointer-events-none absolute z-[1]"
              style={{ left: Y_AXIS_W, right: RIGHT_MARGIN, top: 8, bottom: X_AXIS_H }}
              aria-hidden
            >
              {gaps.map((g) => (
                <div
                  key={g.start}
                  className="absolute inset-y-0 rounded-[2px]"
                  style={{
                    left: `${g.left}%`,
                    width: `${g.width}%`,
                    background:
                      'repeating-linear-gradient(45deg, var(--line-strong) 0 1px, transparent 1px 7px)',
                    boxShadow: 'inset 0 0 0 1px var(--line)',
                  }}
                >
                  {g.width >= GAP_LABEL_MIN_PCT && (
                    <span className="absolute inset-x-0 top-1/2 -translate-y-1/2 text-center text-[10px] leading-4 text-fg-3">
                      нет данных
                    </span>
                  )}
                </div>
              ))}
            </div>
          )}
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={rows} margin={{ top: 8, right: RIGHT_MARGIN, bottom: 0, left: 0 }}>
              <CartesianGrid vertical={false} stroke={theme.grid} />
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
                width={Y_AXIS_W}
                domain={scale?.domain ?? ['auto', 'auto']}
                ticks={scale?.ticks}
                allowDecimals={false}
                tickFormatter={(v: number) => formatCompact(v)}
              />
              <Tooltip
                cursor={{ stroke: theme.axis, strokeWidth: 1 }}
                isAnimationActive={false}
                content={({ active, payload }) => {
                  if (!active || !payload?.length) return null
                  const row = payload[0]?.payload as Row | undefined
                  if (!row) return null
                  const lastReal = row.synthetic ? realPoints.at(-1) : null
                  return (
                    <ChartTooltipBox
                      title={row.synthetic ? `Сейчас · без изменений с ${formatDate(lastReal?.__t)}` : formatPointTime(row.__t)}
                      rows={[
                        { key: 'value', label: valueLabel, value: row.value != null ? valueFormat(row.value) : '—', color: mainColor },
                        ...(hasSecondary
                          ? [
                              {
                                key: 'secondary',
                                label: secondaryLabel,
                                value: row.secondary != null ? valueFormat(row.secondary) : '—',
                                color: secColor,
                              },
                            ]
                          : []),
                      ]}
                      footer={
                        row.status ? (
                          <span className="inline-flex items-center gap-1.5">
                            <StatusDot tone={listingStatusTone(row.status)} />
                            {listingStatusLabel(row.status)}
                          </span>
                        ) : undefined
                      }
                    />
                  )
                }}
              />
              <Line
                dataKey="value"
                name={valueLabel}
                type="stepAfter"
                stroke={mainColor}
                strokeWidth={2}
                strokeLinejoin="round"
                strokeLinecap="round"
                dot={false}
                activeDot={{ r: 4, stroke: theme.surface, strokeWidth: 2, fill: mainColor }}
                connectNulls={false}
                isAnimationActive={false}
              />
              {hasSecondary && (
                <Line
                  dataKey="secondary"
                  name={secondaryLabel}
                  type="stepAfter"
                  stroke={secColor}
                  strokeWidth={2}
                  strokeLinejoin="round"
                  strokeLinecap="round"
                  dot={false}
                  activeDot={{ r: 4, stroke: theme.surface, strokeWidth: 2, fill: secColor }}
                  connectNulls={false}
                  isAnimationActive={false}
                />
              )}
            </LineChart>
          </ResponsiveContainer>
        </div>
      )}

      {/* This sentence is about the PRICE. Without its own sub-label it sat directly above the status
          strip and read as that strip's caption — a caption about price over a graphic about status. */}
      {!showPlot && hasValues && (
        <div className="space-y-0.5">
          <p className="text-xs font-medium text-fg-3">{valueLabel}</p>
          <p className="text-[13px] leading-5 text-fg-2">
            {flatMessage ??
              (distinct <= 1
                ? 'Цена не менялась за всё время наблюдения.'
                : 'Цена менялась один раз — оба значения есть в списке изменений ниже.')}
          </p>
        </div>
      )}

      {strip && segments.length > 0 && (
        <div className="mt-3 space-y-1" style={{ marginLeft: showPlot ? Y_AXIS_W : 0, marginRight: showPlot ? RIGHT_MARGIN : 0 }}>
          <p className="text-xs font-medium text-fg-3">Статус</p>
          <div className="relative h-2" role="img" aria-label={`Статусы: ${statusesPresent.map((s) => listingStatusLabel(s)).join(', ')}`}>
            {segments.map((s) => (
              // Radix tooltip, like everywhere else in this app; a native `title=` was a slow,
              // unstyled OS popup and the only affordance this strip had.
              <UiTooltip
                key={`${s.start}-${s.status}`}
                content={`${listingStatusLabel(s.status)} · ${formatPointTime(s.start)} — ${formatPointTime(s.end)}`}
              >
                <button
                  type="button"
                  aria-label={`${listingStatusLabel(s.status)} с ${formatPointTime(s.start)}`}
                  className={cn(
                    'focus-ring absolute inset-y-0 rounded-[3px]',
                    "after:absolute after:-inset-y-2 after:inset-x-0 after:content-['']",
                    STATUS_TONE_BG[listingStatusTone(s.status)],
                  )}
                  style={{ left: `${s.left}%`, width: `max(calc(${s.width}% - 2px), 2px)` }}
                />
              </UiTooltip>
            ))}
          </div>
          {/* When the plot is dropped its x-axis labels go with it, and the strip loses every time
              reference: grey «Нет данных» bands spanning an invisible scale. These are that scale. */}
          {!showPlot && (
            <div className="flex items-baseline justify-between text-[11px] leading-4 text-fg-3">
              <span className="num">{formatDate(min)}</span>
              <span>сейчас</span>
            </div>
          )}
          <ul className="flex flex-wrap gap-x-4 gap-y-1 pt-1 text-xs text-fg-2">
            {statusesPresent.map((s) => (
              <li key={s} className="inline-flex items-center gap-1.5">
                <StatusDot tone={listingStatusTone(s)} />
                {listingStatusLabel(s)}
              </li>
            ))}
          </ul>
        </div>
      )}
    </ChartFrame>
  )
}

interface Segment {
  status: string
  start: number
  end: number
  left: number
  width: number
}

/** Spans (as % of the time axis) in which neither price is known — the listing was off the site. */
function gapSpans(rows: Row[], min: number, max: number): { start: number; left: number; width: number }[] {
  const span = max - min || 1
  const out: { start: number; left: number; width: number }[] = []
  for (let i = 0; i < rows.length - 1; i++) {
    if (rows[i].value != null || rows[i].secondary != null) continue
    const start = rows[i].__t
    const end = rows[i + 1].__t
    const prev = out.at(-1)
    if (prev && Math.abs(prev.start + (prev.width / 100) * span - start) < 1) {
      prev.width = ((end - prev.start) / span) * 100
    } else {
      out.push({ start, left: ((start - min) / span) * 100, width: ((end - start) / span) * 100 })
    }
  }
  return out
}

function statusSegments(rows: Row[], min: number, max: number): Segment[] {
  const span = max - min || 1
  const out: Segment[] = []
  for (let i = 0; i < rows.length - 1; i++) {
    const status = rows[i].status ?? 'unknown'
    const start = rows[i].__t
    const end = rows[i + 1].__t
    const prev = out.at(-1)
    if (prev && prev.status === status) {
      prev.end = end
      prev.width = ((end - prev.start) / span) * 100
    } else {
      out.push({ status, start, end, left: ((start - min) / span) * 100, width: ((end - start) / span) * 100 })
    }
  }
  return out
}
