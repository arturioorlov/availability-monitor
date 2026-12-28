/**
 * Pure view-model logic for the overview page ("/"): facility rows, district aggregates and demand
 * pressure, availability trends from /api/analytics/districts/timeseries, the KPI price headline
 * and the "Последние важные события" feed. Kept free of React so it can be unit-tested.
 */
import type { DistrictsTimeseriesParams } from '@/api/keys'
import type {
  AnalyticsSummary,
  Category,
  DistrictsTimeseries,
  DistrictTimeseries,
  FacilityState,
  Overview,
  OverviewFacility,
  StorageEvent,
} from '@/api/types'
import { hasEnoughHistory } from '@/components/ui/states'
import { demandLevel, overviewFacilityState, resolveFacilityState, soldOutShare, type DemandLevel } from '@/lib/facility-state'
import {
  formatCount,
  formatDate,
  formatDayHeading,
  formatInt,
  hoursSince,
  osloDateKey,
  osloParts,
  pluralRu,
  toDate,
} from '@/lib/format'
import { districtLabel } from '@/lib/i18n'

// ---------------------------------------------------------------------------------------------
// Russian word forms
// ---------------------------------------------------------------------------------------------

export const FACILITY_FORMS = ['площадка', 'площадки', 'площадок'] as const
export const BOX_FORMS = ['бокс', 'бокса', 'боксов'] as const
export const LISTING_FORMS = ['позиция', 'позиции', 'позиций'] as const
/** After the preposition "по", which governs the dative: "по 1 позиции", "по 70 позициям". */
export const LISTING_DATIVE_FORMS = ['позиции', 'позициям', 'позициям'] as const
/** After "из N": "из 1 позиции", "из 5 позиций". */
export const LISTING_GENITIVE_FORMS = ['позиции', 'позиций', 'позиций'] as const
/** "в 1 районе", "в 4 районах". */
export const DISTRICT_PREPOSITIONAL_FORMS = ['районе', 'районах', 'районах'] as const

type SummaryStates = Pick<AnalyticsSummary, 'facility_states'> | null | undefined

// ---------------------------------------------------------------------------------------------
// Facilities
// ---------------------------------------------------------------------------------------------

export interface FacilityRow {
  key: string
  name: string
  operatorName: string
  districtKey: string
  districtName: string
  state: FacilityState
  listingsPresent: number | null
  listingsAvailable: number | null
  /** Free units where the source publishes counts. */
  units: number | null
  lat: number | null
  lon: number | null
  lastSnapshotAt: string | null
  /** An automated source is configured (false = manual observations only). */
  hasSource: boolean
  anomaly: string | null
}

export function toFacilityRow(
  f: OverviewFacility,
  district: { key: string; name: string },
  summary?: SummaryStates,
): FacilityRow {
  return {
    key: f.key,
    name: f.name,
    operatorName: f.operator_name,
    districtKey: district.key,
    districtName: district.name,
    state: resolveFacilityState(f.key, summary, overviewFacilityState(f)),
    listingsPresent: f.listings_present,
    listingsAvailable: f.listings_available,
    units: f.units_available_sum,
    lat: f.lat,
    lon: f.lon,
    lastSnapshotAt: f.last_snapshot_at,
    hasSource: f.source_key != null,
    anomaly: f.snapshot_anomaly,
  }
}

/** Facilities with a known state first, then by name (stable across visits while states change). */
function compareRows(a: FacilityRow, b: FacilityRow): number {
  const ak = a.state === 'unknown' ? 1 : 0
  const bk = b.state === 'unknown' ? 1 : 0
  return ak - bk || a.name.localeCompare(b.name, 'nb')
}

/** Popover / aria text: "Свободно 9 из 20 позиций · 4 бокса". */
export function facilityAvailabilityText(row: FacilityRow): string {
  const present = row.listingsPresent
  if (present == null) return row.hasSource ? 'Данные ещё не собраны' : 'Автоматический сбор не настроен'
  if (row.state === 'unknown') return `${formatCount(present, LISTING_FORMS)} в каталоге, наличие мест неизвестно`
  const available = row.listingsAvailable ?? 0
  const base = `Свободно ${formatInt(available)} из ${formatInt(present)} ${pluralRu(present, LISTING_GENITIVE_FORMS)}`
  // Unit counts only add information when they differ from the free listings (types with several units).
  return row.units != null && row.units !== available ? `${base} · ${formatCount(row.units, BOX_FORMS)}` : base
}

/** Small caveat under a facility name, only when the numbers need context. */
export function facilityDataNote(row: FacilityRow, now: Date = new Date()): string | null {
  if (!row.lastSnapshotAt) return row.hasSource ? 'данные ещё не собраны' : 'только ручные наблюдения'
  if (row.anomaly) return 'последний снимок отложен как аномальный'
  const age = hoursSince(row.lastSnapshotAt, now)
  if (age != null && age > 36) return `данные от ${formatDate(row.lastSnapshotAt, now)}`
  return null
}

// ---------------------------------------------------------------------------------------------
// Districts
// ---------------------------------------------------------------------------------------------

export interface DistrictModel {
  key: string
  name: string
  sortOrder: number
  facilities: FacilityRow[]
  counts: Record<FacilityState, number>
  /** Facilities that publish availability (available + sold out). */
  knownFacilities: number
  /** Listings of facilities with a known state. */
  listingsPresent: number
  listingsAvailable: number
  /** Share of taken listings among facilities with a known state (0..1). */
  soldOutShare: number | null
  demand: DemandLevel
  /** Sum of free units where sources publish counts; null when none does. */
  freeUnits: number | null
  /** Available facilities without unit counts. */
  uncountedAvailable: number
}

export function buildDistricts(overview: Overview, summary?: SummaryStates): DistrictModel[] {
  return [...overview.districts]
    .sort((a, b) => a.sort_order - b.sort_order || a.key.localeCompare(b.key))
    .map((d) => {
      const name = d.name_ru || districtLabel(d.key)
      const facilities = d.facilities
        .filter((f) => f.active)
        .map((f) => toFacilityRow(f, { key: d.key, name }, summary))
        .sort(compareRows)
      const counts: Record<FacilityState, number> = { available: 0, soldout: 0, unknown: 0 }
      let listingsPresent = 0
      let listingsAvailable = 0
      let freeUnits: number | null = null
      let uncountedAvailable = 0
      for (const row of facilities) {
        counts[row.state] += 1
        if (row.state === 'unknown') continue
        listingsPresent += row.listingsPresent ?? 0
        listingsAvailable += row.listingsAvailable ?? 0
        if (row.units != null) freeUnits = (freeUnits ?? 0) + row.units
        else if (row.state === 'available') uncountedAvailable += 1
      }
      const knownFacilities = counts.available + counts.soldout
      const share = knownFacilities > 0 ? soldOutShare(listingsPresent, listingsAvailable) : null
      return {
        key: d.key,
        name,
        sortOrder: d.sort_order,
        facilities,
        counts,
        knownFacilities,
        listingsPresent,
        listingsAvailable,
        soldOutShare: share,
        demand: demandLevel(share),
        freeUnits,
        uncountedAvailable,
      }
    })
    .filter((d) => d.facilities.length > 0)
}

export interface FreeSummary {
  value: string
  hint: string | null
}

/** "Свободно сейчас" figure of a district card. */
export function districtFreeSummary(d: DistrictModel): FreeSummary {
  if (d.knownFacilities === 0) return { value: '—', hint: 'нет данных о наличии' }
  if (d.freeUnits != null) {
    return {
      value: formatCount(d.freeUnits, BOX_FORMS),
      hint: d.uncountedAvailable > 0 ? `и ещё ${formatCount(d.uncountedAvailable, FACILITY_FORMS)} без точных чисел` : null,
    }
  }
  if (d.listingsAvailable > 0) {
    return { value: formatCount(d.listingsAvailable, LISTING_FORMS), hint: 'число боксов не публикуется' }
  }
  return { value: 'Нет', hint: 'все площадки заняты' }
}

// ---------------------------------------------------------------------------------------------
// Trends (sparklines)
// ---------------------------------------------------------------------------------------------

export type TrendMetric = 'units' | 'listings'

export interface TrendModel {
  metric: TrendMetric | null
  /** Oldest → newest, leading empty buckets trimmed; null = gap. */
  values: (number | null)[]
  timestamps: string[]
  latest: number | null
  /** latest − value 7 days earlier (or − first value when the history is shorter). */
  delta: number | null
  deltaWindow: '7d' | 'range' | null
  /** First bucket with data. */
  since: string | null
  /** Enough points for a meaningful line (≥3 points over ≥12 h). */
  enough: boolean
}

const EMPTY_TREND: TrendModel = {
  metric: null,
  values: [],
  timestamps: [],
  latest: null,
  delta: null,
  deltaWindow: null,
  since: null,
  enough: false,
}

const WEEK_MS = 7 * 86_400_000
/** DST shifts a calendar week by an hour; tolerate it when looking for the value a week ago. */
const WEEK_TOLERANCE_MS = 2 * 3_600_000

export function trendFromValues(
  raw: readonly (number | null | undefined)[],
  timestamps: readonly string[],
  metric: TrendMetric,
): TrendModel {
  const first = raw.findIndex((v) => v != null)
  if (first < 0) return { ...EMPTY_TREND, metric }
  const values = raw.slice(first).map((v) => (v == null ? null : v))
  const ts = timestamps.slice(first, first + values.length)
  let lastIdx = values.length - 1
  while (lastIdx > 0 && values[lastIdx] == null) lastIdx -= 1
  const latest = values[lastIdx]
  const withData = ts.filter((_, i) => values[i] != null)

  const lastT = Date.parse(ts[lastIdx])
  let baseIdx = -1
  for (let i = lastIdx - 1; i >= 0; i -= 1) {
    if (values[i] != null && Date.parse(ts[i]) <= lastT - WEEK_MS + WEEK_TOLERANCE_MS) {
      baseIdx = i
      break
    }
  }
  let deltaWindow: TrendModel['deltaWindow'] = '7d'
  if (baseIdx < 0) {
    baseIdx = 0
    deltaWindow = 'range'
  }
  const base = values[baseIdx]
  const hasDelta = baseIdx < lastIdx && latest != null && base != null

  return {
    metric,
    values,
    timestamps: ts,
    latest,
    delta: hasDelta ? latest - base : null,
    deltaWindow: hasDelta ? deltaWindow : null,
    since: ts[0] ?? null,
    enough: hasEnoughHistory(withData, { minPoints: 3, minSpanHours: 12 }),
  }
}

/**
 * Free units of a district over time. Uses unit counts when any facility in the district publishes
 * them, otherwise free listings. Districts without facilities that publish availability get no trend
 * (their "0 free listings" would be meaningless).
 */
export function districtTrend(series: Pick<DistrictTimeseries, 'points'> | undefined, hasKnownAvailability: boolean): TrendModel {
  if (!series || !hasKnownAvailability) return EMPTY_TREND
  const pts = series.points
  const metric: TrendMetric | null = pts.some((p) => p.facilities_with_units > 0)
    ? 'units'
    : pts.some((p) => p.facilities_reporting > 0)
      ? 'listings'
      : null
  if (!metric) return EMPTY_TREND
  const raw = pts.map((p) =>
    metric === 'units' ? p.units_available_sum : p.facilities_reporting > 0 ? p.listings_available : null,
  )
  return trendFromValues(
    raw,
    pts.map((p) => p.t),
    metric,
  )
}

/** Market-wide free units per bucket (sum over districts, null when no district reports counts). */
export function totalUnitsTrend(ts: Pick<DistrictsTimeseries, 'bucket_starts' | 'districts'> | undefined): TrendModel {
  if (!ts) return EMPTY_TREND
  const raw = ts.bucket_starts.map((_, i) => {
    let sum: number | null = null
    for (const d of ts.districts) {
      const v = d.points[i]?.units_available_sum
      if (v != null) sum = (sum ?? 0) + v
    }
    return sum
  })
  return trendFromValues(raw, ts.bucket_starts, 'units')
}

/** History shorter than this uses hourly buckets so the first days already show movement. */
export const HOURLY_HISTORY_DAYS = 4

/**
 * Timeseries query for the sparklines, derived from the (stable) data_since timestamp so the query
 * key does not change on every render: hourly buckets from the first snapshot while the history is
 * young, otherwise the backend default (daily, last 30 days).
 */
export function trendQueryParams(dataSince: string | null | undefined, now: Date = new Date()): DistrictsTimeseriesParams {
  const since = toDate(dataSince)
  if (!since) return { bucket: 'day' }
  const ageDays = (now.getTime() - since.getTime()) / 86_400_000
  if (ageDays >= HOURLY_HISTORY_DAYS) return { bucket: 'day' }
  const hour = String(osloParts(since).hour).padStart(2, '0')
  return { bucket: 'hour', from: `${osloDateKey(since)}T${hour}:00` }
}

/** "за 7 дн" / "с 17 сент". */
export function trendWindowLabel(trend: Pick<TrendModel, 'deltaWindow' | 'since'>, now: Date = new Date()): string {
  if (trend.deltaWindow === '7d') return 'за 7 дн'
  return trend.since ? `с ${formatDate(trend.since, now)}` : ''
}

// ---------------------------------------------------------------------------------------------
// KPI: price headline, event balance
// ---------------------------------------------------------------------------------------------

export interface PriceHeadline {
  category: Category
  value: number
  listings: number
  byDistrict: { key: string; name: string; value: number; listings: number }[]
}

/** Average price per m² for indoor heated units (the market's main product), else the largest category. */
export function priceHeadline(
  summary: Pick<AnalyticsSummary, 'avg_price_per_m2' | 'avg_price_per_m2_all'>,
  districtNames: Record<string, string> = {},
): PriceHeadline | null {
  const all = summary.avg_price_per_m2_all
  if (!all.length) return null
  const pick = all.find((r) => r.category === 'indoor_heated') ?? [...all].sort((a, b) => b.listings - a.listings)[0]
  return {
    category: pick.category,
    value: pick.avg_price_per_m2_nok,
    listings: pick.listings,
    byDistrict: summary.avg_price_per_m2
      .filter((r) => r.category === pick.category && r.district_key)
      .map((r) => ({
        key: r.district_key as string,
        name: districtNames[r.district_key as string] ?? districtLabel(r.district_key),
        value: r.avg_price_per_m2_nok,
        listings: r.listings,
      })),
  }
}

/** One-line reading of units freed vs taken over 7 days. */
export function eventsBalance(freed: number, rented: number): string {
  if (freed + rented === 0) return 'Свободные места не менялись'
  if (rented - freed >= 2 && rented >= freed * 1.25) return 'Сдают быстрее, чем освобождается'
  if (freed - rented >= 2 && freed >= rented * 1.25) return 'Освобождается больше, чем сдают'
  return 'Сдают примерно столько же, сколько освобождается'
}

// ---------------------------------------------------------------------------------------------
// Events feed
// ---------------------------------------------------------------------------------------------

/** Shared with /events and the facility page (src/lib/event-text.ts). */
export { collapseEventPairs } from '@/lib/event-text'

export interface EventDayGroup {
  /** Oslo date "YYYY-MM-DD". */
  key: string
  /** "Сегодня", "Вчера", "Понедельник, 14 сентября". */
  heading: string
  events: StorageEvent[]
}

/** Groups events by Oslo calendar day; groups and events keep the input order (newest first). */
export function groupEventsByDay(events: readonly StorageEvent[], now: Date = new Date()): EventDayGroup[] {
  const groups = new Map<string, EventDayGroup>()
  for (const e of events) {
    const key = osloDateKey(e.detected_at)
    let group = groups.get(key)
    if (!group) {
      group = { key, heading: formatDayHeading(e.detected_at, now), events: [] }
      groups.set(key, group)
    }
    group.events.push(e)
  }
  return [...groups.values()]
}
