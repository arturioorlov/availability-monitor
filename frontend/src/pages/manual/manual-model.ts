/**
 * Pure logic for /manual (spec §4.7): URL filters, grouping observations by facility, reading the
 * free-form `prices` JSON defensively, and picking facilities whose websites do not show
 * availability (the ones worth a call or a visit). Unit-tested in manual-model.test.ts.
 */
import type {
  AnalyticsSummary,
  ManualMethod,
  ManualObservation,
  ManualPriceEntry,
  Overview,
} from '@/api/types'
import { MANUAL_METHODS } from '@/api/types'
import { overviewFacilityState, resolveFacilityState } from '@/lib/facility-state'
import { formatCount } from '@/lib/format'

// ---------------------------------------------------------------------------------------------
// Filters (?district=district_two&method=call&facility=facilities_2)
// ---------------------------------------------------------------------------------------------

export interface ManualFilters {
  districts: string[]
  methods: ManualMethod[]
  /** Facility keys (the facility page links here with ?facility=<key>); filtered in the browser. */
  facilities: string[]
}

export const EMPTY_MANUAL_FILTERS: ManualFilters = { districts: [], methods: [], facilities: [] }

export function parseManualFilters(params: URLSearchParams): ManualFilters {
  const methods = params.getAll('method')
  return {
    districts: Array.from(new Set(params.getAll('district').filter(Boolean))),
    methods: MANUAL_METHODS.filter((m) => methods.includes(m)),
    facilities: Array.from(new Set(params.getAll('facility').filter(Boolean))),
  }
}

export function writeManualFilters(prev: URLSearchParams, patch: Partial<ManualFilters>): URLSearchParams {
  const next = new URLSearchParams(prev)
  if (patch.districts) {
    next.delete('district')
    for (const d of patch.districts) next.append('district', d)
  }
  if (patch.methods) {
    next.delete('method')
    for (const m of patch.methods) next.append('method', m)
  }
  if (patch.facilities) {
    next.delete('facility')
    for (const f of patch.facilities) next.append('facility', f)
  }
  return next
}

export function filterByMethods(items: readonly ManualObservation[], methods: readonly ManualMethod[]): ManualObservation[] {
  if (methods.length === 0) return [...items]
  return items.filter((o) => methods.includes(o.method))
}

/** Method and facility filters (both applied in the browser; the district filter goes to the API). */
export function filterObservations(
  items: readonly ManualObservation[],
  filters: Pick<ManualFilters, 'methods' | 'facilities'>,
): ManualObservation[] {
  const byMethod = filterByMethods(items, filters.methods)
  if (filters.facilities.length === 0) return byMethod
  return byMethod.filter((o) => filters.facilities.includes(o.facility_key))
}

// ---------------------------------------------------------------------------------------------
// Prices JSON
// ---------------------------------------------------------------------------------------------

function toNumber(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  if (typeof value === 'string') {
    const s = value.replace(/\s+/g, '').replace(',', '.')
    if (/^-?\d+(\.\d+)?$/.test(s)) return Number(s)
  }
  return null
}

/**
 * `prices` is free JSON. The dashboard writes ManualPriceEntry[]; older or hand-made rows may use
 * strings ("4,5") or other keys (size / price). Anything unreadable is skipped, never thrown.
 */
export function parseManualPrices(raw: unknown): ManualPriceEntry[] {
  if (!Array.isArray(raw)) return []
  const out: ManualPriceEntry[] = []
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue
    const e = entry as Record<string, unknown>
    const size = toNumber(e.size_m2 ?? e.size)
    const price = toNumber(e.price_nok ?? e.price)
    const noteRaw = e.note ?? e.comment
    const note = typeof noteRaw === 'string' && noteRaw.trim() ? noteRaw.trim() : null
    if (size == null && price == null && !note) continue
    out.push({ size_m2: size, price_nok: price, note })
  }
  return out
}

// ---------------------------------------------------------------------------------------------
// Grouping
// ---------------------------------------------------------------------------------------------

export interface FacilityObservationGroup {
  facilityKey: string
  facilityName: string
  districtKey: string | null
  /** Newest first. */
  items: ManualObservation[]
  /** observed_on of the newest item. */
  latestOn: string
}

const byNewest = (a: ManualObservation, b: ManualObservation) =>
  a.observed_on === b.observed_on ? b.id - a.id : a.observed_on < b.observed_on ? 1 : -1

/** Groups by facility; groups with the most recent observation come first. */
export function groupObservationsByFacility(
  items: readonly ManualObservation[],
  facilityDistricts?: ReadonlyMap<string, string>,
): FacilityObservationGroup[] {
  const groups = new Map<string, FacilityObservationGroup>()
  for (const item of [...items].sort(byNewest)) {
    let group = groups.get(item.facility_key)
    if (!group) {
      group = {
        facilityKey: item.facility_key,
        facilityName: item.facility_name || item.facility_key,
        districtKey: facilityDistricts?.get(item.facility_key) ?? null,
        items: [],
        latestOn: item.observed_on,
      }
      groups.set(item.facility_key, group)
    }
    group.items.push(item)
  }
  return [...groups.values()].sort((a, b) =>
    a.latestOn === b.latestOn ? a.facilityName.localeCompare(b.facilityName, 'nb') : a.latestOn < b.latestOn ? 1 : -1,
  )
}

// ---------------------------------------------------------------------------------------------
// Dates
// ---------------------------------------------------------------------------------------------

/** Whole days between two "YYYY-MM-DD" dates (today − date). */
export function daysBetween(dateKey: string, todayKey: string): number {
  return Math.round((Date.parse(`${todayKey}T00:00:00Z`) - Date.parse(`${dateKey}T00:00:00Z`)) / 86_400_000)
}

/** "сегодня", "вчера", "5 дней назад", "2 месяца назад". */
export function daysAgoLabel(dateKey: string, todayKey: string): string {
  const days = daysBetween(dateKey, todayKey)
  if (!Number.isFinite(days)) return ''
  if (days <= 0) return 'сегодня'
  if (days === 1) return 'вчера'
  if (days < 45) return `${formatCount(days, ['день', 'дня', 'дней'])} назад`
  if (days < 365) {
    const months = Math.round(days / 30)
    return `${formatCount(months, ['месяц', 'месяца', 'месяцев'])} назад`
  }
  const years = Math.floor(days / 365)
  return `${formatCount(years, ['год', 'года', 'лет'])} назад`
}

// ---------------------------------------------------------------------------------------------
// Where a manual check is needed
// ---------------------------------------------------------------------------------------------

/** A manual check older than this is due again. */
export const RECHECK_AFTER_DAYS = 30

export type CheckReason = 'no_source' | 'no_availability'

export const CHECK_REASON_LABELS: Record<CheckReason, string> = {
  no_source: 'Нет онлайн-источника',
  no_availability: 'Сайт не показывает наличие',
}

export interface CheckCandidate {
  key: string
  name: string
  districtKey: string
  districtName: string
  reason: CheckReason
  lastObservedOn: string | null
  daysSinceCheck: number | null
  /** Never checked, or the last check is older than RECHECK_AFTER_DAYS. */
  due: boolean
}

/**
 * Active facilities without online availability: no source at all, or a source whose state is
 * 'unknown' (catalogue-only pages, statuses set by hand). Never-checked first, then oldest check.
 */
export function facilitiesNeedingCheck(
  overview: Overview,
  summary: Pick<AnalyticsSummary, 'facility_states'> | null | undefined,
  observations: readonly ManualObservation[],
  todayKey: string,
): CheckCandidate[] {
  const latest = new Map<string, string>()
  for (const o of observations) {
    const prev = latest.get(o.facility_key)
    if (!prev || o.observed_on > prev) latest.set(o.facility_key, o.observed_on)
  }

  const candidates: (CheckCandidate & { order: number })[] = []
  for (const district of overview.districts) {
    for (const f of district.facilities) {
      if (!f.active) continue
      const noSource = f.source_key == null
      const state = resolveFacilityState(f.key, summary, overviewFacilityState(f))
      if (!noSource && state !== 'unknown') continue
      const lastObservedOn = latest.get(f.key) ?? null
      const daysSinceCheck = lastObservedOn ? daysBetween(lastObservedOn, todayKey) : null
      candidates.push({
        key: f.key,
        name: f.name,
        districtKey: district.key,
        districtName: district.name_ru,
        reason: noSource ? 'no_source' : 'no_availability',
        lastObservedOn,
        daysSinceCheck,
        due: daysSinceCheck == null || daysSinceCheck > RECHECK_AFTER_DAYS,
        order: district.sort_order,
      })
    }
  }

  return candidates
    .sort((a, b) => {
      if ((a.lastObservedOn == null) !== (b.lastObservedOn == null)) return a.lastObservedOn == null ? -1 : 1
      if (a.lastObservedOn && b.lastObservedOn && a.lastObservedOn !== b.lastObservedOn) {
        return a.lastObservedOn < b.lastObservedOn ? -1 : 1
      }
      return a.order - b.order || a.name.localeCompare(b.name, 'nb')
    })
    .map(({ order: _order, ...c }) => c)
}
