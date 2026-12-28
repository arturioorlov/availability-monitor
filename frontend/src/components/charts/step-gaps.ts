/**
 * Listing history → StepHistory points, with the periods when the listing was NOT observed marked.
 *
 * Observations exist only for runs in which the source listed the unit. Operators that list only free
 * units (operators_2, operators_6) drop a unit from the site while it is rented, so a listing's
 * history can have gaps of days or weeks. StepHistory holds every value until the next point, which
 * would paint such a gap as "still free at the old price". A synthetic point (value null, status
 * 'unknown' → «Нет данных») right after the last observation before a gap breaks the price line and
 * greys the status strip until the listing is seen again. The same applies after the last observation
 * when the listing has not been seen for a while (e.g. rented and gone from the site).
 *
 * A gap is a pause longer than max(minGapMs, 3 × the typical interval between observations). The 12 h
 * default keeps the nightly quiet hours (23–06) and a missed run or two from counting as absence.
 */
import type { StepPoint } from './StepHistory'

const HOUR_MS = 3_600_000

export interface ObservationLike {
  observed_at: string
  price_nok: number | null
  promo_price_nok: number | null
  status: string | null
}

export interface StepPointsOptions {
  /** Shortest pause treated as "not on the site". Default 12 h. */
  minGapMs?: number
  /** Reference time for a trailing gap. Default: now. */
  now?: Date
}

function medianOf(values: number[]): number | null {
  if (values.length === 0) return null
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
}

export function observationStepPoints(
  observations: readonly ObservationLike[],
  { minGapMs = 12 * HOUR_MS, now = new Date() }: StepPointsOptions = {},
): StepPoint[] {
  const rows = observations
    .map((o) => ({ o, t: Date.parse(o.observed_at) }))
    .filter((r) => Number.isFinite(r.t))
    .sort((a, b) => a.t - b.t)
  if (rows.length === 0) return []

  const intervals: number[] = []
  for (let i = 1; i < rows.length; i += 1) intervals.push(rows[i].t - rows[i - 1].t)
  const typical = medianOf(intervals.filter((d) => d > 0)) ?? HOUR_MS
  const threshold = Math.max(minGapMs, typical * 3)
  // Where the grey "not observed" period starts: one typical interval after the last sighting,
  // capped so a long cadence (weekly sources) never pushes it past the next observation.
  const gapPoint = (fromMs: number, untilMs: number): StepPoint => ({
    t: Math.min(fromMs + typical, fromMs + (untilMs - fromMs) / 2),
    value: null,
    secondary: null,
    status: 'unknown',
  })

  const points: StepPoint[] = []
  rows.forEach(({ o, t }, i) => {
    points.push({ t: o.observed_at, value: o.price_nok, secondary: o.promo_price_nok, status: o.status })
    const next = rows[i + 1]
    if (next && next.t - t > threshold) points.push(gapPoint(t, next.t))
  })
  const last = rows[rows.length - 1].t
  const nowMs = now.getTime()
  if (nowMs - last > threshold) points.push(gapPoint(last, nowMs))
  return points
}

/**
 * Distinct prices (list + promo) in a step series. A chart of two values is not a chart: the caller
 * should render the change list instead (design critique «drawer-price-chart-broken»).
 */
export function distinctStepValues(points: readonly StepPoint[]): number {
  const seen = new Set<number>()
  for (const p of points) {
    if (typeof p.value === 'number' && Number.isFinite(p.value)) seen.add(p.value)
    if (typeof p.secondary === 'number' && Number.isFinite(p.secondary)) seen.add(p.secondary)
  }
  return seen.size
}
