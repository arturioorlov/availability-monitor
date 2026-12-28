/**
 * Pure logic for /events (spec §4.4): URL filters → API params, and the day-grouped timeline with
 * baseline events collapsed. Kept free of React so it is unit-tested in events-model.test.ts.
 */
import type { EventsParams } from '@/api/keys'
import type { EventGroup, EventPayload, Overview, Severity, StorageEvent } from '@/api/types'
import { collapseEventPairs, describeEvent, type EventDescription } from '@/lib/event-text'
import { osloDateKey } from '@/lib/format'
import { DISTRICT_LABELS, DISTRICT_ORDER, EVENT_GROUPS, eventTypesOfGroup } from '@/lib/i18n'

// ---------------------------------------------------------------------------------------------
// Filters
// ---------------------------------------------------------------------------------------------

/** Severity filter as one choice: every event, notable (minor + major) or major only. */
export type SeverityFilter = 'all' | 'notable' | 'major'

export const SEVERITY_FILTER_OPTIONS: readonly { value: SeverityFilter; label: string }[] = [
  { value: 'all', label: 'Любая' },
  { value: 'notable', label: 'Важные и заметные' },
  { value: 'major', label: 'Только важные' },
]

export interface EventFilters {
  districts: string[]
  facilities: string[]
  groups: EventGroup[]
  severity: SeverityFilter
}

export const EMPTY_EVENT_FILTERS: EventFilters = { districts: [], facilities: [], groups: [], severity: 'all' }

/** URL query keys (?district=district_two&facility=facilities_2&group=prices&severity=major). */
export const FILTER_PARAM = {
  districts: 'district',
  facilities: 'facility',
  groups: 'group',
  severity: 'severity',
} as const satisfies Record<keyof EventFilters, string>

const unique = <T,>(values: readonly T[]): T[] => Array.from(new Set(values))

export function parseEventFilters(params: URLSearchParams): EventFilters {
  const groups = params.getAll(FILTER_PARAM.groups).filter((g): g is EventGroup => EVENT_GROUPS.includes(g as EventGroup))
  const severity = params.get(FILTER_PARAM.severity)
  return {
    districts: unique(params.getAll(FILTER_PARAM.districts).filter(Boolean)),
    facilities: unique(params.getAll(FILTER_PARAM.facilities).filter(Boolean)),
    // keep the canonical group order so the query key does not depend on click order
    groups: EVENT_GROUPS.filter((g) => groups.includes(g)),
    severity: severity === 'notable' || severity === 'major' ? severity : 'all',
  }
}

/** Applies a patch to a copy of the URL params in ONE step (several setSearchParams calls in a row lose updates). */
export function writeEventFilters(prev: URLSearchParams, patch: Partial<EventFilters>): URLSearchParams {
  const next = new URLSearchParams(prev)
  for (const field of ['districts', 'facilities', 'groups'] as const) {
    const values = patch[field]
    if (values === undefined) continue
    next.delete(FILTER_PARAM[field])
    for (const v of values) next.append(FILTER_PARAM[field], v)
  }
  if (patch.severity !== undefined) {
    if (patch.severity === 'all') next.delete(FILTER_PARAM.severity)
    else next.set(FILTER_PARAM.severity, patch.severity)
  }
  return next
}

export function countActiveFilters(f: EventFilters): number {
  return (
    Number(f.districts.length > 0) +
    Number(f.facilities.length > 0) +
    Number(f.groups.length > 0) +
    Number(f.severity !== 'all')
  )
}

export function severitiesFor(filter: SeverityFilter): Severity[] | undefined {
  if (filter === 'major') return ['major']
  if (filter === 'notable') return ['major', 'minor']
  return undefined
}

export interface FacilityRef {
  key: string
  name: string
  districtKey: string
  districtName: string
  active: boolean
}

export interface DistrictRef {
  key: string
  name: string
}

/** Districts and facilities known from /api/overview (in district order, then facility name). */
export interface FacilityCatalog {
  districts: DistrictRef[]
  facilities: FacilityRef[]
  byKey: Map<string, FacilityRef>
  districtNames: Map<string, string>
}

export function buildFacilityCatalog(overview: Overview | undefined): FacilityCatalog | null {
  if (!overview) return null
  const districts = overview.districts.slice().sort((a, b) => a.sort_order - b.sort_order)
  const facilities: FacilityRef[] = districts.flatMap((d) =>
    d.facilities
      .map((f) => ({ key: f.key, name: f.name, districtKey: d.key, districtName: d.name_ru, active: f.active }))
      .sort((a, b) => a.name.localeCompare(b.name, 'nb')),
  )
  return {
    districts: districts.map((d) => ({ key: d.key, name: d.name_ru })),
    facilities,
    byKey: new Map(facilities.map((f) => [f.key, f])),
    districtNames: new Map(districts.map((d) => [d.key, d.name_ru])),
  }
}

/** District options before /api/overview has loaded (registry fallback). */
export const FALLBACK_DISTRICTS: DistrictRef[] = DISTRICT_ORDER.map((key) => ({ key, name: DISTRICT_LABELS[key] }))

/**
 * Facilities that can be sent to the API: known keys only (the backend answers 404 for unknown
 * ones, e.g. from an old link) and, when districts are selected, only facilities inside them.
 */
export function effectiveFacilities(filters: EventFilters, catalog: FacilityCatalog | null): string[] {
  if (!catalog) return filters.facilities
  return filters.facilities.filter((key) => {
    const ref = catalog.byKey.get(key)
    if (!ref) return false
    return filters.districts.length === 0 || filters.districts.includes(ref.districtKey)
  })
}

export function effectiveDistricts(filters: EventFilters, catalog: FacilityCatalog | null): string[] {
  if (!catalog) return filters.districts
  return filters.districts.filter((key) => catalog.districtNames.has(key))
}

export type EventQueryParams = Omit<EventsParams, 'offset' | 'limit'>

/** Filters → /api/events params. Empty filters are omitted (not sent as empty lists). */
export function buildEventsParams(filters: EventFilters, catalog: FacilityCatalog | null): EventQueryParams {
  const params: EventQueryParams = {}
  const districts = effectiveDistricts(filters, catalog)
  const facilities = effectiveFacilities(filters, catalog)
  if (districts.length) params.district = districts
  if (facilities.length) params.facility = facilities
  if (filters.groups.length > 0 && filters.groups.length < EVENT_GROUPS.length) {
    params.type = filters.groups.flatMap((g) => eventTypesOfGroup(g))
  }
  const severity = severitiesFor(filters.severity)
  if (severity) params.severity = severity
  return params
}

/** When the district selection changes, drop selected facilities that are outside the new districts. */
export function pruneFacilitiesForDistricts(
  facilities: readonly string[],
  districts: readonly string[],
  catalog: FacilityCatalog | null,
): string[] {
  if (!catalog || districts.length === 0) return [...facilities]
  return facilities.filter((key) => {
    const ref = catalog.byKey.get(key)
    return !ref || districts.includes(ref.districtKey)
  })
}

// ---------------------------------------------------------------------------------------------
// Timeline
// ---------------------------------------------------------------------------------------------

export interface TimelineEventItem {
  kind: 'event'
  key: string
  event: StorageEvent
  description: EventDescription
}

/** Several "Начало наблюдения" events of one day, shown as one collapsible row. */
export interface TimelineBaselineItem {
  kind: 'baseline'
  key: string
  events: StorageEvent[]
  /** Newest detected_at in the group (events arrive newest first). */
  latestAt: string
  facilities: number
  /** Sum of listings over the group; null when no event carries the number. */
  listings: number | null
  available: number | null
}

export type TimelineItem = TimelineEventItem | TimelineBaselineItem

export interface TimelineDay {
  /** Oslo calendar date "YYYY-MM-DD". */
  key: string
  /** A timestamp inside the day (for the heading). */
  at: string
  items: TimelineItem[]
  /** Events in the day (a collapsed baseline counts each event). */
  total: number
  freed: number
  taken: number
}

export interface BuildTimelineOptions {
  /** Collapse 2+ baseline events of a day into one row (default true). */
  collapseBaseline?: boolean
}

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)

function sumPayload(events: readonly StorageEvent[], field: keyof EventPayload): number | null {
  let seen = false
  let total = 0
  for (const e of events) {
    const n = num(e.new_value?.[field])
    if (n != null) {
      seen = true
      total += n
    }
  }
  return seen ? total : null
}

/**
 * Groups events (API order: newest first) by Oslo calendar day.
 * - Duplicates by id are dropped: offset pages shift when new events arrive between page loads.
 * - Baseline events of a day collapse into one item placed where the first of them appeared.
 */
export function buildTimeline(events: readonly StorageEvent[], options: BuildTimelineOptions = {}): TimelineDay[] {
  const { collapseBaseline = true } = options
  const seen = new Set<number>()
  const days: TimelineDay[] = []
  const dayIndex = new Map<string, TimelineDay>()

  // count_changed + became_* twins of one run are one change (same rule as the analytics summary).
  for (const event of collapseEventPairs(events)) {
    if (seen.has(event.id)) continue
    seen.add(event.id)
    const key = osloDateKey(event.detected_at)
    let day = dayIndex.get(key)
    if (!day) {
      day = { key, at: event.detected_at, items: [], total: 0, freed: 0, taken: 0 }
      dayIndex.set(key, day)
      days.push(day)
    }
    const description = describeEvent(event)
    day.total += 1
    if (description.direction === 'freed') day.freed += 1
    if (description.direction === 'taken') day.taken += 1
    day.items.push({ kind: 'event', key: `e${event.id}`, event, description })
  }

  if (!collapseBaseline) return days

  for (const day of days) {
    const baselines = day.items.filter((i): i is TimelineEventItem => i.kind === 'event' && i.event.type === 'baseline')
    if (baselines.length < 2) continue
    const groupEvents = baselines.map((b) => b.event)
    const group: TimelineBaselineItem = {
      kind: 'baseline',
      key: `baseline-${day.key}`,
      events: groupEvents,
      latestAt: groupEvents[0].detected_at,
      facilities: new Set(groupEvents.map((e) => e.facility_key)).size,
      listings: sumPayload(groupEvents, 'listings'),
      available: sumPayload(groupEvents, 'available'),
    }
    const items: TimelineItem[] = []
    let placed = false
    for (const item of day.items) {
      if (item.kind === 'event' && item.event.type === 'baseline') {
        if (!placed) {
          items.push(group)
          placed = true
        }
        continue
      }
      items.push(item)
    }
    day.items = items
  }
  return days
}

/** True when the loaded events are only "Начало наблюдения" (history has just started). */
export function onlyBaselineEvents(events: readonly StorageEvent[]): boolean {
  return events.length > 0 && events.every((e) => e.type === 'baseline')
}
