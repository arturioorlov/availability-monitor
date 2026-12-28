/**
 * Pure data logic for /prices: filtering, operator lookup, scatter points, size-bucket statistics
 * and the listing-history change list. No React here, so everything is unit-tested
 * (price-model.test.ts).
 */
import type {
  Category,
  District,
  ListingStatus,
  Observation,
  Overview,
  PriceBucketGroup,
  PriceBucketGroupBy,
  PriceBucketStat,
  PriceBuckets,
  PriceChange,
  PriceRow,
} from '@/api/types'
import type { BarRow, ChartColor } from '@/components/charts'
import { DISTRICT_SLOT, OPERATOR_SLOT, operatorKeyFromFacilityKey } from '@/lib/colors'
import { DISTRICT_ORDER, districtLabel } from '@/lib/i18n'
import { SIZE_BUCKETS, median, sizeBucket } from '@/lib/size-buckets'

// ---------------------------------------------------------------------------------------------
// Filters
// ---------------------------------------------------------------------------------------------

export interface PriceFilters {
  /** District keys; empty = all. */
  districts: readonly string[]
  /** Category keys; empty = all. */
  categories: readonly string[]
  onlyAvailable: boolean
  onlyPromo: boolean
}

export const EMPTY_FILTERS: PriceFilters = { districts: [], categories: [], onlyAvailable: false, onlyPromo: false }

export function hasPromo(row: Pick<PriceRow, 'promo_text' | 'promo_price_nok'>): boolean {
  return Boolean(row.promo_text && row.promo_text.trim()) || row.promo_price_nok != null
}

/** Applies every filter of the page's filter row; keeps the API order. */
export function filterPriceRows(rows: readonly PriceRow[], filters: PriceFilters): PriceRow[] {
  const districts = filters.districts.length ? new Set(filters.districts) : null
  const categories = filters.categories.length ? new Set(filters.categories) : null
  return rows.filter(
    (r) =>
      (!districts || districts.has(r.district_key)) &&
      (!categories || categories.has(r.category)) &&
      (!filters.onlyAvailable || r.available === true) &&
      (!filters.onlyPromo || hasPromo(r)),
  )
}

export function activeFilterCount(filters: PriceFilters): number {
  return (
    (filters.districts.length ? 1 : 0) +
    (filters.categories.length ? 1 : 0) +
    (filters.onlyAvailable ? 1 : 0) +
    (filters.onlyPromo ? 1 : 0)
  )
}

/** Option list with counts for a filter, in a fixed order (unknown keys last, alphabetically). */
export function countBy<K extends string>(
  rows: readonly PriceRow[],
  pick: (row: PriceRow) => K,
  order: readonly string[],
): { value: K; count: number }[] {
  const counts = new Map<K, number>()
  for (const r of rows) counts.set(pick(r), (counts.get(pick(r)) ?? 0) + 1)
  const rank = (k: string) => {
    const i = order.indexOf(k)
    return i === -1 ? order.length : i
  }
  return [...counts.entries()]
    .map(([value, count]) => ({ value, count }))
    .sort((a, b) => rank(a.value) - rank(b.value) || a.value.localeCompare(b.value))
}

// ---------------------------------------------------------------------------------------------
// Facility → operator / district lookup (PriceRow has no operator fields; /api/overview has them)
// ---------------------------------------------------------------------------------------------

export interface FacilityInfo {
  key: string
  name: string
  operatorKey: string
  operatorName: string
  districtKey: string
  active: boolean
}

export type FacilityIndex = ReadonlyMap<string, FacilityInfo>

export function buildFacilityIndex(overview: Overview | null | undefined): FacilityIndex {
  const index = new Map<string, FacilityInfo>()
  for (const d of overview?.districts ?? []) {
    for (const f of d.facilities) {
      index.set(f.key, {
        key: f.key,
        name: f.name,
        operatorKey: f.operator_key,
        operatorName: f.operator_name,
        districtKey: d.key,
        active: f.active,
      })
    }
  }
  return index
}

export interface OperatorRef {
  key: string
  name: string
}

/** Operator of a price row; falls back to the facility-key prefix when the overview is unavailable. */
export function operatorOf(row: Pick<PriceRow, 'facility_key' | 'facility_name'>, index: FacilityIndex): OperatorRef {
  const info = index.get(row.facility_key)
  if (info) return { key: info.operatorKey, name: info.operatorName }
  const key = operatorKeyFromFacilityKey(row.facility_key)
  return { key, name: key === row.facility_key ? row.facility_name : key }
}

/** Entity-stable series colour; operators/districts without a slot are muted ("Прочие"). */
export function operatorColor(key: string): ChartColor {
  return OPERATOR_SLOT[key] ?? 'muted'
}

export function districtColor(key: string): ChartColor {
  return DISTRICT_SLOT[key] ?? 'muted'
}

/** District key → Russian name, preferring /api/districts. */
export function districtNames(districts: readonly District[] | null | undefined): (key: string) => string {
  const map = new Map((districts ?? []).map((d) => [d.key, d.name_ru]))
  return (key) => map.get(key) ?? districtLabel(key)
}

/** District keys in display order (API sort_order, then the registry order). */
export function districtOrder(districts: readonly District[] | null | undefined): string[] {
  if (districts?.length) return [...districts].sort((a, b) => a.sort_order - b.sort_order).map((d) => d.key)
  return [...DISTRICT_ORDER]
}

// ---------------------------------------------------------------------------------------------
// Scatter
// ---------------------------------------------------------------------------------------------

export const OTHER_OPERATORS = '__other'
export const OTHER_OPERATORS_LABEL = 'Прочие'

/**
 * Categorical hues that survive the scatter's small marks. Eight were unreadable: in the light theme
 * «operators_5» (slot 7) was indistinguishable from «Прочие» grey. Slot 6 used to be excluded for
 * the same reason — it was a second green, a twin of slot 3 — and now that it is a warm bronze
 * (tokens.css) operators_6 gets its own colour instead of folding into grey. Operators beyond this
 * still fold into one muted «Прочие» group and are told apart through the legend emphasis.
 */
export const SCATTER_COLOUR_SLOTS = 6

export interface PricePoint {
  id: number
  x: number
  y: number
  group: string
  groupLabel: string
  color: ChartColor
  highlighted: boolean
  title: string
  row: PriceRow
}

/**
 * Price per month (list price) vs size. Operators with a colour slot keep their own group; the rest
 * fold into "Прочие" (one muted group), so no generated 9th hue. Points are ordered by slot so the
 * legend order is stable across filters.
 */
export function buildScatterPoints(rows: readonly PriceRow[], index: FacilityIndex): { points: PricePoint[]; skipped: number } {
  const points: PricePoint[] = []
  let skipped = 0
  for (const row of rows) {
    if (row.price_nok == null || row.size_m2 == null || !(row.size_m2 > 0) || !(row.price_nok > 0)) {
      skipped++
      continue
    }
    const op = operatorOf(row, index)
    const slotted = (OPERATOR_SLOT[op.key] ?? Infinity) <= SCATTER_COLOUR_SLOTS
    points.push({
      id: row.listing_id,
      x: row.size_m2,
      y: row.price_nok,
      group: slotted ? op.key : OTHER_OPERATORS,
      groupLabel: slotted ? op.name : OTHER_OPERATORS_LABEL,
      color: slotted ? operatorColor(op.key) : 'muted',
      highlighted: row.available === true,
      title: row.name,
      row,
    })
  }
  const slot = (p: PricePoint) => (p.group === OTHER_OPERATORS ? 99 : (OPERATOR_SLOT[p.group] ?? 98))
  points.sort((a, b) => slot(a) - slot(b))
  return { points, skipped }
}

// ---------------------------------------------------------------------------------------------
// Price per m² by size bucket
// ---------------------------------------------------------------------------------------------

/**
 * /api/analytics/price-buckets filters by category and availability only. When the page filters by
 * something the endpoint cannot express (promo, or districts while grouping by operator), the same
 * statistics are computed from the filtered /api/prices rows with the backend's rules
 * (analytics.build_price_buckets), so every block on the page shows the same slice.
 */
export function needsClientBuckets(filters: PriceFilters, groupBy: PriceBucketGroupBy): boolean {
  return filters.onlyPromo || (groupBy === 'operator' && filters.districts.length > 0)
}

const round1 = (n: number) => Math.round(n * 10) / 10

function bucketStats(valuesByBucket: ReadonlyMap<string, number[]>): PriceBucketStat[] {
  return SIZE_BUCKETS.map((b) => {
    const values = valuesByBucket.get(b.key) ?? []
    if (!values.length) {
      return {
        bucket: b.key,
        listings: 0,
        median_price_per_m2_nok: null,
        mean_price_per_m2_nok: null,
        min_price_per_m2_nok: null,
        max_price_per_m2_nok: null,
      }
    }
    return {
      bucket: b.key,
      listings: values.length,
      median_price_per_m2_nok: round1(median(values) ?? 0),
      mean_price_per_m2_nok: round1(values.reduce((s, v) => s + v, 0) / values.length),
      min_price_per_m2_nok: round1(Math.min(...values)),
      max_price_per_m2_nok: round1(Math.max(...values)),
    }
  })
}

export interface ComputeBucketsOptions {
  groupBy: PriceBucketGroupBy
  index: FacilityIndex
  districtName: (key: string) => string
  districtOrder: readonly string[]
}

/** Client-side twin of the price-buckets endpoint for already-filtered rows. */
export function computePriceBuckets(
  rows: readonly PriceRow[],
  { groupBy, index, districtName, districtOrder: order }: ComputeBucketsOptions,
): Pick<PriceBuckets, 'group' | 'groups' | 'overall'> {
  const names = new Map<string, string>()
  const perGroup = new Map<string, Map<string, number[]>>()
  const overall = new Map<string, number[]>()
  for (const row of rows) {
    if (!row.present || row.price_nok == null || !(row.price_nok > 0) || row.size_m2 == null || !(row.size_m2 > 0)) continue
    if (index.get(row.facility_key)?.active === false) continue
    const bucket = sizeBucket(row.size_m2)
    if (!bucket) continue
    const value = row.price_nok / row.size_m2
    let key: string
    if (groupBy === 'operator') {
      const op = operatorOf(row, index)
      key = op.key
      if (!names.has(key)) names.set(key, op.name)
    } else {
      key = row.district_key
      if (!names.has(key)) names.set(key, districtName(key))
    }
    const buckets = perGroup.get(key) ?? new Map<string, number[]>()
    perGroup.set(key, buckets)
    buckets.set(bucket.key, [...(buckets.get(bucket.key) ?? []), value])
    overall.set(bucket.key, [...(overall.get(bucket.key) ?? []), value])
  }
  const toGroup = (key: string, name: string, values: ReadonlyMap<string, number[]>): PriceBucketGroup => ({
    key,
    name,
    listings: [...values.values()].reduce((s, v) => s + v.length, 0),
    buckets: bucketStats(values),
  })
  const keys = [...perGroup.keys()]
  if (groupBy === 'operator') {
    keys.sort((a, b) => (names.get(a) ?? a).localeCompare(names.get(b) ?? b, 'ru') || a.localeCompare(b))
  } else {
    const rank = (k: string) => (order.indexOf(k) === -1 ? order.length : order.indexOf(k))
    keys.sort((a, b) => rank(a) - rank(b) || a.localeCompare(b))
  }
  return {
    group: groupBy,
    groups: keys.map((k) => toGroup(k, names.get(k) ?? k, perGroup.get(k) ?? new Map())),
    overall: toGroup('all', 'Все', overall),
  }
}

export interface BucketSeries {
  /** Safe property name inside chart rows. */
  key: string
  /** District or operator key. */
  groupKey: string
  label: string
  color: ChartColor
  listings: number
}

export interface BucketChartModel {
  rows: BarRow[]
  series: BucketSeries[]
  /** Group × bucket cells with data but only 1–2 listings (medians there are indicative). */
  thinCells: number
  /** Cells with data. */
  cells: number
}

const seriesKey = (groupKey: string) => `g_${groupKey.replace(/[^a-zA-Z0-9_]/g, '_')}`
export const countKey = (key: string) => `${key}__n`

/**
 * Rows for <GroupedBars>: one row per size bucket, one series per district/operator with data.
 * `onlyGroups` limits series (the district filter when grouping by district).
 */
export function bucketChartModel(
  groups: readonly PriceBucketGroup[],
  groupBy: PriceBucketGroupBy,
  onlyGroups: readonly string[] = [],
): BucketChartModel {
  const allowed = onlyGroups.length ? new Set(onlyGroups) : null
  const visible = groups.filter((g) => g.listings > 0 && (!allowed || allowed.has(g.key)))
  const series: BucketSeries[] = visible.map((g) => ({
    key: seriesKey(g.key),
    groupKey: g.key,
    label: g.name,
    color: groupBy === 'district' ? districtColor(g.key) : operatorColor(g.key),
    listings: g.listings,
  }))
  let thinCells = 0
  let cells = 0
  const rows: BarRow[] = SIZE_BUCKETS.map((b) => {
    const row: BarRow = { category: b.key, label: b.short }
    visible.forEach((g, i) => {
      const stat = g.buckets.find((s) => s.bucket === b.key)
      const key = series[i].key
      row[key] = stat?.median_price_per_m2_nok ?? null
      row[countKey(key)] = stat?.listings ?? 0
      if (stat && stat.listings > 0 && stat.median_price_per_m2_nok != null) {
        cells++
        if (stat.listings <= 2) thinCells++
      }
    })
    return row
  })
  return { rows, series, thinCells, cells }
}

// ---------------------------------------------------------------------------------------------
// Summary strip
// ---------------------------------------------------------------------------------------------

export interface PriceSummary {
  listings: number
  /** Rows with price and size (used for price per m²). */
  pricedWithSize: number
  withPrice: number
  medianPerM2: number | null
  /** Shown next to the median so the two statistics are never confused for one another. */
  meanPerM2: number | null
  minPrice: number | null
  maxPrice: number | null
  promoListings: number
  promoOperators: number
  available: number
  /** Rows whose source reports availability (available is true/false). */
  availabilityKnown: number
}

export function summarizePrices(rows: readonly PriceRow[], index: FacilityIndex): PriceSummary {
  const prices = rows.map((r) => r.price_nok).filter((p): p is number => p != null && p > 0)
  const perM2 = rows
    .filter((r) => r.price_nok != null && r.price_nok > 0 && r.size_m2 != null && r.size_m2 > 0)
    .map((r) => (r.price_nok as number) / (r.size_m2 as number))
  const promoRows = rows.filter(hasPromo)
  return {
    listings: rows.length,
    pricedWithSize: perM2.length,
    withPrice: prices.length,
    medianPerM2: median(perM2),
    meanPerM2: perM2.length ? perM2.reduce((a, b) => a + b, 0) / perM2.length : null,
    minPrice: prices.length ? Math.min(...prices) : null,
    maxPrice: prices.length ? Math.max(...prices) : null,
    promoListings: promoRows.length,
    promoOperators: new Set(promoRows.map((r) => operatorOf(r, index).key)).size,
    available: rows.filter((r) => r.available === true).length,
    availabilityKnown: rows.filter((r) => r.available != null).length,
  }
}

// ---------------------------------------------------------------------------------------------
// Table helpers
// ---------------------------------------------------------------------------------------------

const STATUS_RANK: Record<ListingStatus, number> = {
  available: 0,
  reserve_from: 1,
  waitlist: 2,
  rented: 3,
  listed: 4,
  unknown: 5,
}

export function statusRank(status: string | null | undefined): number {
  return STATUS_RANK[status as ListingStatus] ?? 6
}

/** Percent change of the last price change (API pct, or derived from old/new). */
export function priceChangePct(change: PriceChange | null | undefined): number | null {
  if (!change) return null
  if (change.pct != null && Number.isFinite(change.pct)) return change.pct
  if (change.old_price_nok && change.new_price_nok != null) {
    return ((change.new_price_nok - change.old_price_nok) / change.old_price_nok) * 100
  }
  return null
}

export function isCategory(value: string): value is Category {
  return ['indoor_heated', 'indoor_unheated', 'container', 'drive_in', 'parking', 'other'].includes(value)
}

// ---------------------------------------------------------------------------------------------
// Listing history
// ---------------------------------------------------------------------------------------------

const observationSignature = (o: Observation) =>
  [o.status, o.price_nok, o.promo_price_nok, o.promo_text ?? '', o.available_count, o.available_from].join('|')

/**
 * Observations where something visible changed (status, price, promo, count, free-from date),
 * newest first. The first observation always stays (it is where the history starts).
 */
export function collapseObservations(observations: readonly Observation[]): Observation[] {
  const sorted = [...observations].sort((a, b) => Date.parse(a.observed_at) - Date.parse(b.observed_at))
  const out: Observation[] = []
  let previous: string | null = null
  for (const o of sorted) {
    const sig = observationSignature(o)
    if (sig !== previous) out.push(o)
    previous = sig
  }
  return out.reverse()
}
