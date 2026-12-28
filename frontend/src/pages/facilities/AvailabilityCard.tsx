/**
 * "Доступность во времени": facility snapshots as a step area chart. Metric (free units / free listings /
 * listings on the site) depends on what the source publishes; range 7 / 30 days / all.
 * Sparse history renders DataSparseNotice with the current value instead of a broken chart.
 */
import { Hand } from 'lucide-react'
import { useMemo } from 'react'

import { useFacilityTimeseries } from '@/api/hooks'
import type { Facility } from '@/api/types'
import { AreaTimeSeries } from '@/components/charts/AreaTimeSeries'
import { SegmentedControl } from '@/components/ui/segmented-control'
import { QueryState } from '@/components/ui/query-state'
import { ChartSkeleton } from '@/components/ui/skeleton'
import { COLLECTION_STARTED_AT, DataSparseNotice, EmptyState, hasEnoughHistory } from '@/components/ui/states'
import { cn } from '@/lib/cn'
import { formatCount, formatDayMonth, formatInt, osloDateKey } from '@/lib/format'
import { useIsDesktop, useSearchParamState } from '@/lib/hooks'

import { availableMetrics, isTrustedPoint, METRIC_LABELS, metricValue, type AvailabilityMetric } from './history'
import { PanelHeader } from './parts'

const DAY = 86_400_000

type Range = '7d' | '30d' | 'all'
const RANGES: readonly Range[] = ['7d', '30d', 'all']
const RANGE_LABELS: Record<Range, string> = { '7d': '7 дней', '30d': '30 дней', all: 'Всё' }
const RANGE_DAYS: Record<Exclude<Range, 'all'>, number> = { '7d': 7, '30d': 30 }

function metricDescription(metric: AvailabilityMetric, exposes: boolean, completeCatalog: boolean | null): string {
  switch (metric) {
    case 'units':
      return 'Сумма свободных боксов по каждому снимку сайта'
    case 'listings':
      return 'Сколько размеров или боксов на сайте отмечены как свободные'
    case 'present':
      if (!exposes) return 'Сколько позиций показывает сайт — занятость источник не публикует'
      return completeCatalog === false
        ? 'Сколько позиций показывает сайт — сданные позиции с него исчезают'
        : 'Сколько позиций показывает сайт, включая занятые'
  }
}

export interface AvailabilityCardProps {
  facility: Facility
  exposesAvailability: boolean
  /** AnalyticsSummary.data_since */
  since: string | null | undefined
  today: string
  className?: string
}

export function AvailabilityCard({ facility, exposesAvailability, since, today, className }: AvailabilityCardProps) {
  // Taller on desktop so the card lines up with "О площадке" next to it.
  const HEIGHT = useIsDesktop() ? 290 : 220
  const [rangeParam, setRange] = useSearchParamState<string>('range', '30d')
  const range: Range = (RANGES as readonly string[]).includes(rangeParam) ? (rangeParam as Range) : '30d'
  const from = useMemo(
    () => (range === 'all' ? undefined : osloDateKey(Date.parse(`${today}T12:00:00Z`) - (RANGE_DAYS[range] - 1) * DAY)),
    [range, today],
  )
  const ts = useFacilityTimeseries(facility.key, from ? { from } : {}, { enabled: facility.source_key != null })

  const [metricParam, setMetric] = useSearchParamState<string>('metric', '')
  const metrics = useMemo(
    () => availableMetrics(ts.data?.points ?? [], exposesAvailability || facility.latest_snapshot?.units_available_sum != null),
    [ts.data, exposesAvailability, facility.latest_snapshot],
  )
  const metric: AvailabilityMetric = (metrics as string[]).includes(metricParam) ? (metricParam as AvailabilityMetric) : metrics[0]
  const labels = METRIC_LABELS[metric]

  return (
    <section className={cn('flex min-w-0 flex-col rounded-xl border border-line bg-surface', className)} aria-labelledby="availability-title">
      <PanelHeader id="availability-title" title="Доступность во времени" description={
          facility.source_key == null
            ? 'Строится по снимкам сайта'
            : metricDescription(metric, exposesAvailability, facility.latest_snapshot?.complete_catalog ?? facility.complete_catalog_hint)
        } />
      <div className="flex flex-1 flex-col gap-3 px-4 pb-4 pt-3 sm:px-5 sm:pb-5">
        {facility.source_key == null ? (
          <EmptyState
            compact
            icon={Hand}
            title="Графика нет"
            description="Автоматического сбора для этой площадки нет, поэтому снимков сайта тоже нет. Сведения — в ручных наблюдениях ниже."
            className="flex-1 rounded-lg border border-dashed border-line-strong bg-inset"
          />
        ) : (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2">
              {metrics.length > 1 ? (
                <SegmentedControl
                  aria-label="Показатель"
                  size="sm"
                  value={metric}
                  onValueChange={(m) => setMetric(m === metrics[0] ? '' : m)}
                  options={metrics.map((m) => ({ value: m, label: METRIC_LABELS[m].short }))}
                />
              ) : (
                <span className="text-xs text-fg-3">{labels.long}</span>
              )}
              <SegmentedControl
                aria-label="Период"
                size="sm"
                value={range}
                onValueChange={setRange}
                options={RANGES.map((r) => ({ value: r, label: RANGE_LABELS[r] }))}
              />
            </div>
            <QueryState query={ts} skeleton={<ChartSkeleton height={HEIGHT} />} compact errorTitle="Не удалось загрузить историю">
              {(data, { stale }) => {
                const points = data.points.filter(isTrustedPoint)
                if (!hasEnoughHistory(points.map((p) => p.observed_at))) {
                  const current = facility.latest_snapshot
                  const value = current ? metricValue(current, metric) : null
                  const historyStart = Date.parse(since ?? COLLECTION_STARTED_AT)
                  const periodTooShort = from != null && historyStart < Date.parse(`${from}T00:00:00Z`) - DAY
                  return (
                    <DataSparseNotice since={since} height={HEIGHT}>
                      {periodTooShort
                        ? 'За выбранный период мало снимков — выберите период длиннее.'
                        : `История копится с ${formatDayMonth(since ?? COLLECTION_STARTED_AT)} — график наполнится через несколько дней.`}
                      {value != null && (
                        <span className="num mt-1 block text-fg-2">
                          Сейчас: {formatCount(value, metric === 'units' ? ['бокс', 'бокса', 'боксов'] : ['позиция', 'позиции', 'позиций'])}
                          {metric === 'present' ? ' на сайте' : ' свободно'}
                        </span>
                      )}
                    </DataSparseNotice>
                  )
                }
                const rows = points.map((p) => ({
                  t: p.observed_at,
                  value: metricValue(p, metric),
                  present: p.listings_present,
                }))
                return (
                  <AreaTimeSeries
                    ariaLabel={`${labels.long}, ${facility.name}, ${RANGE_LABELS[range].toLowerCase()}`}
                    data={rows}
                    series={[{ key: 'value', label: labels.long, color: metric === 'present' ? 'accent' : 'available' }]}
                    unit={labels.unit}
                    height={HEIGHT}
                    stale={stale}
                    since={since}
                    minPoints={2}
                    tooltipFooter={
                      metric === 'present'
                        ? undefined
                        : (row) => (typeof row.present === 'number' ? `на сайте ${formatInt(row.present)} поз.` : null)
                    }
                  />
                )
              }}
            </QueryState>
          </>
        )}
      </div>
    </section>
  )
}
