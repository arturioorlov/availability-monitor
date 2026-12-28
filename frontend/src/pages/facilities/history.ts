/**
 * Time helpers for the facility pages:
 *  - availability metrics of facility snapshots (units / listings / present) and which ones make sense;
 *  - fixed-width buckets for card sparklines (last value carried forward, anomalies skipped);
 *  - collapsing a listing's observation history into runs of identical state with Russian change notes.
 * Pure functions (history.test.ts).
 */
import type { ListingStatus, Observation, TimeseriesPoint } from '@/api/types'
import { EMPTY, formatDate, formatInt, formatNok, formatPercent } from '@/lib/format'
import { listingStatusLabel } from '@/lib/i18n'

// ---------------------------------------------------------------------------------------------
// Availability metrics
// ---------------------------------------------------------------------------------------------

export type AvailabilityMetric = 'units' | 'listings' | 'present'

export const METRIC_LABELS: Record<AvailabilityMetric, { long: string; short: string; unit: string }> = {
  units: { long: 'Свободные боксы', short: 'Боксы', unit: 'боксов' },
  listings: { long: 'Свободные позиции', short: 'Позиции', unit: 'позиций' },
  present: { long: 'Позиций на сайте', short: 'На сайте', unit: 'позиций' },
}

export function metricValue(point: TimeseriesPoint, metric: AvailabilityMetric): number | null {
  switch (metric) {
    case 'units':
      return point.units_available_sum
    case 'listings':
      return point.listings_available
    case 'present':
      return point.listings_present
  }
}

/** A snapshot flagged as anomalous and not accepted should not drive trends. */
export function isTrustedPoint(point: TimeseriesPoint): boolean {
  return !point.anomaly || point.anomaly.accepted
}

/**
 * Metrics worth charting, best first: unit counts when any snapshot has them, free listings when the
 * source publishes availability, and always the catalogue size.
 */
export function availableMetrics(points: readonly TimeseriesPoint[], exposesAvailability: boolean): AvailabilityMetric[] {
  const out: AvailabilityMetric[] = []
  if (points.some((p) => p.units_available_sum != null)) out.push('units')
  if (exposesAvailability) out.push('listings')
  out.push('present')
  return out
}

export interface BucketOptions {
  metric: AvailabilityMetric
  /** End of the window (ms), usually now. */
  endMs: number
  spanMs: number
  buckets: number
}

/**
 * Evenly spaced values for a sparkline. Each bucket takes the last trusted snapshot inside it; an
 * empty bucket repeats the previous value (a snapshot holds until the next one). Buckets before the
 * first observation are null. Points before the window seed the carried value.
 */
export function bucketSeries(points: readonly TimeseriesPoint[], { metric, endMs, spanMs, buckets }: BucketOptions): (number | null)[] {
  const startMs = endMs - spanMs
  const size = spanMs / buckets
  const sorted = points
    .filter(isTrustedPoint)
    .map((p) => ({ t: Date.parse(p.observed_at), v: metricValue(p, metric) }))
    .filter((p) => Number.isFinite(p.t) && p.t <= endMs)
    .sort((a, b) => a.t - b.t)

  const out: (number | null)[] = []
  let carried: number | null = null
  let i = 0
  while (i < sorted.length && sorted[i].t < startMs) {
    carried = sorted[i].v
    i++
  }
  for (let b = 0; b < buckets; b++) {
    const bucketEnd = b === buckets - 1 ? endMs + 1 : startMs + (b + 1) * size
    while (i < sorted.length && sorted[i].t < bucketEnd) {
      carried = sorted[i].v
      i++
    }
    out.push(carried)
  }
  return out
}

// ---------------------------------------------------------------------------------------------
// Observation runs (listing history drawer)
// ---------------------------------------------------------------------------------------------

export interface ObservationRun {
  key: string
  /** First observation of the run (oldest). */
  first: Observation
  /** Last observation of the run (newest); equals `first` for a single observation. */
  last: Observation
  count: number
  /** Human changes compared with the previous run; empty for the very first run. */
  changes: string[]
  initial: boolean
}

type Comparable = Pick<
  Observation,
  'status' | 'available_count' | 'total_count' | 'capacity_lower_bound' | 'price_nok' | 'promo_price_nok' | 'promo_text' | 'available_from'
>

function signature(o: Comparable): string {
  return JSON.stringify([
    o.status,
    o.available_count,
    o.total_count,
    o.capacity_lower_bound,
    o.price_nok,
    o.promo_price_nok,
    o.promo_text?.trim() || null,
    o.available_from,
  ])
}

const countText = (n: number | null | undefined) => (n == null ? EMPTY : formatInt(n))

/** Russian lines describing what changed between two observations. */
export function describeObservationChanges(prev: Comparable, next: Comparable): string[] {
  const out: string[] = []
  if (prev.status !== next.status) {
    out.push(`Статус: ${listingStatusLabel(prev.status as ListingStatus)} → ${listingStatusLabel(next.status as ListingStatus)}`)
  }
  if (prev.available_from !== next.available_from) {
    if (!prev.available_from && next.available_from) out.push(`Освободится ${formatDate(next.available_from)}`)
    else if (prev.available_from && !next.available_from) out.push('Дата освобождения снята')
    else out.push(`Дата освобождения: ${formatDate(prev.available_from)} → ${formatDate(next.available_from)}`)
  }
  if (prev.available_count !== next.available_count) {
    out.push(`Свободно: ${countText(prev.available_count)} → ${countText(next.available_count)}`)
  }
  if (prev.total_count !== next.total_count) {
    out.push(`Всего: ${countText(prev.total_count)} → ${countText(next.total_count)}`)
  }
  if (prev.capacity_lower_bound !== next.capacity_lower_bound) {
    out.push(`Вместимость не меньше: ${countText(prev.capacity_lower_bound)} → ${countText(next.capacity_lower_bound)}`)
  }
  if (prev.price_nok !== next.price_nok) {
    const before = prev.price_nok
    const after = next.price_nok
    const pct = before && after != null ? ((after - before) / before) * 100 : null
    const pctText = pct != null && pct !== 0 ? ` (${formatPercent(pct, { signed: true })})` : ''
    out.push(`Цена: ${before != null ? formatInt(before) : EMPTY} → ${formatNok(after)}${pctText}`)
  }
  const prevPromo = prev.promo_text?.trim() || null
  const nextPromo = next.promo_text?.trim() || null
  if (prevPromo !== nextPromo) {
    if (!prevPromo && nextPromo) out.push(`Началась акция: ${nextPromo}`)
    else if (prevPromo && !nextPromo) out.push(`Акция закончилась: ${prevPromo}`)
    else out.push(`Акция: ${prevPromo} → ${nextPromo}`)
  }
  if (prev.promo_price_nok !== next.promo_price_nok) {
    if (next.promo_price_nok == null) out.push('Цена по акции снята')
    else out.push(`Цена по акции: ${formatNok(prev.promo_price_nok)} → ${formatNok(next.promo_price_nok)}`)
  }
  return out
}

/**
 * Collapses consecutive observations with the same state into runs. Input in any order; output is
 * newest run first (for the drawer list).
 */
export function collapseObservations(observations: readonly Observation[]): ObservationRun[] {
  const sorted = [...observations].sort(
    (a, b) => Date.parse(a.observed_at) - Date.parse(b.observed_at) || a.id - b.id,
  )
  const runs: ObservationRun[] = []
  let sig: string | null = null
  for (const obs of sorted) {
    const s = signature(obs)
    const current = runs.at(-1)
    if (current && s === sig) {
      current.last = obs
      current.count += 1
      continue
    }
    runs.push({
      key: `${obs.id}`,
      first: obs,
      last: obs,
      count: 1,
      changes: current ? describeObservationChanges(current.last, obs) : [],
      initial: !current,
    })
    sig = s
  }
  return runs.reverse()
}
