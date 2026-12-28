/**
 * /facilities list model: Facility → card model, filters (district, state, text), state counts for
 * the filter control, sorting and grouping by district. Pure functions (facility-cards.test.ts).
 */
import type { AnalyticsSummary, Facility, FacilityState } from '@/api/types'
import { resolveFacilityState, snapshotState } from '@/lib/facility-state'
import { DISTRICT_ORDER, districtLabel } from '@/lib/i18n'

import { summarizeListings } from './listings'

export interface FacilityCardModel {
  key: string
  name: string
  operatorKey: string
  operatorName: string
  districtKey: string
  address: string | null
  state: FacilityState
  listingsPresent: number | null
  listingsAvailable: number | null
  /** Free units where the source publishes unit counts. */
  unitsAvailable: number | null
  /** The source publishes availability at all (false for catalogue-only and manual-only facilities). */
  exposesAvailability: boolean
  /** No automatic source: data comes from manual observations only. */
  manualOnly: boolean
  minPrice: number | null
  promos: number
  /** Latest snapshot time. */
  updatedAt: string | null
  /** Anomaly reason of the latest snapshot (not accepted), else null. */
  anomaly: string | null
  /** Share of present listings that are free (0..1); null when availability is not published. */
  freeShare: number | null
}

export function toFacilityCard(
  facility: Facility,
  summary?: Pick<AnalyticsSummary, 'facility_states'> | null,
): FacilityCardModel {
  const snap = facility.latest_snapshot
  const listings = summarizeListings(facility.listings)
  const exposesAvailability = listings.exposesAvailability || snap?.units_available_sum != null
  const listingsPresent = snap?.listings_present ?? (facility.listings.length ? listings.present : null)
  const listingsAvailable = snap?.listings_available ?? (listings.exposesAvailability ? listings.available : null)
  const anomaly = snap?.anomaly && !snap.anomaly.accepted ? snap.anomaly.reason : null
  return {
    key: facility.key,
    name: facility.name,
    operatorKey: facility.operator.key,
    operatorName: facility.operator.name,
    districtKey: facility.district_key,
    address: facility.address,
    state: resolveFacilityState(facility.key, summary, snapshotState(snap, facility.listings)),
    listingsPresent,
    listingsAvailable,
    unitsAvailable: snap?.units_available_sum ?? null,
    exposesAvailability,
    manualOnly: facility.source_key == null,
    minPrice: listings.minPrice,
    promos: listings.promos,
    updatedAt: snap?.observed_at ?? null,
    anomaly,
    freeShare:
      exposesAvailability && listingsPresent && listingsAvailable != null
        ? Math.min(1, Math.max(0, listingsAvailable / listingsPresent))
        : null,
  }
}

// ---------------------------------------------------------------------------------------------
// Filters
// ---------------------------------------------------------------------------------------------

export type FacilityStateFilter = 'all' | FacilityState

export interface FacilityFilters {
  /** District key or 'all'. */
  district: string
  state: FacilityStateFilter
  /** Free text over name, operator and address. */
  query: string
}

/** Case- and diacritics-insensitive text key: "Example City Sjøgata" → "fictional_5 sjogata". */
export function searchKey(text: string): string {
  return text
    .toLowerCase()
    .replace(/ø/g, 'o')
    .replace(/æ/g, 'ae')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/\s+/g, ' ')
    .trim()
}

export function matchesQuery(card: FacilityCardModel, query: string): boolean {
  const q = searchKey(query)
  if (!q) return true
  const haystack = searchKey([card.name, card.operatorName, card.address ?? '', districtLabel(card.districtKey)].join(' '))
  return q.split(' ').every((word) => haystack.includes(word))
}

export function filterFacilityCards(cards: readonly FacilityCardModel[], filters: FacilityFilters): FacilityCardModel[] {
  return cards.filter(
    (c) =>
      (filters.district === 'all' || c.districtKey === filters.district) &&
      (filters.state === 'all' || c.state === filters.state) &&
      matchesQuery(c, filters.query),
  )
}

/** Counts per state for the state control, after the district and text filters (not the state filter itself). */
export function facilityStateCounts(
  cards: readonly FacilityCardModel[],
  filters: Pick<FacilityFilters, 'district' | 'query'>,
): Record<FacilityStateFilter, number> {
  const pool = filterFacilityCards(cards, { ...filters, state: 'all' })
  const counts: Record<FacilityStateFilter, number> = { all: pool.length, available: 0, soldout: 0, unknown: 0 }
  for (const c of pool) counts[c.state] += 1
  return counts
}

// ---------------------------------------------------------------------------------------------
// Sorting and grouping
// ---------------------------------------------------------------------------------------------

export type FacilitySort = 'district' | 'free-desc' | 'free-asc'

const STATE_RANK: Record<FacilityState, number> = { available: 0, soldout: 1, unknown: 2 }

const byName = (a: FacilityCardModel, b: FacilityCardModel) => a.name.localeCompare(b.name, 'nb')

/**
 * 'district': by name (groups are built separately); 'free-desc': most free share first;
 * 'free-asc': fullest first. Facilities without published availability always go last.
 */
export function sortFacilityCards(cards: readonly FacilityCardModel[], sort: FacilitySort): FacilityCardModel[] {
  const list = [...cards]
  if (sort === 'district') return list.sort(byName)
  const dir = sort === 'free-desc' ? -1 : 1
  return list.sort((a, b) => {
    if (a.freeShare == null || b.freeShare == null) {
      if (a.freeShare != null) return -1
      if (b.freeShare != null) return 1
      return STATE_RANK[a.state] - STATE_RANK[b.state] || byName(a, b)
    }
    return (
      dir * (a.freeShare - b.freeShare) ||
      dir * ((a.unitsAvailable ?? a.listingsAvailable ?? 0) - (b.unitsAvailable ?? b.listingsAvailable ?? 0)) ||
      byName(a, b)
    )
  })
}

export interface DistrictInfo {
  key: string
  name_ru: string
  sort_order: number
}

export interface DistrictGroup {
  key: string
  name: string
  cards: FacilityCardModel[]
  available: number
  soldOut: number
}

/**
 * Groups cards by district in registry order (API sort_order, then DISTRICT_ORDER, then name).
 * Districts without cards are omitted; cards keep their order inside a group.
 */
export function groupCardsByDistrict(cards: readonly FacilityCardModel[], districts: readonly DistrictInfo[] = []): DistrictGroup[] {
  const info = new Map(districts.map((d) => [d.key, d]))
  const groups = new Map<string, DistrictGroup>()
  for (const card of cards) {
    let g = groups.get(card.districtKey)
    if (!g) {
      g = {
        key: card.districtKey,
        name: info.get(card.districtKey)?.name_ru ?? districtLabel(card.districtKey),
        cards: [],
        available: 0,
        soldOut: 0,
      }
      groups.set(card.districtKey, g)
    }
    g.cards.push(card)
    if (card.state === 'available') g.available += 1
    if (card.state === 'soldout') g.soldOut += 1
  }
  const fallbackRank = (key: string) => {
    const i = (DISTRICT_ORDER as readonly string[]).indexOf(key)
    return i === -1 ? DISTRICT_ORDER.length : i
  }
  return [...groups.values()].sort((a, b) => {
    const ao = info.get(a.key)?.sort_order
    const bo = info.get(b.key)?.sort_order
    if (ao != null && bo != null && ao !== bo) return ao - bo
    return fallbackRank(a.key) - fallbackRank(b.key) || a.name.localeCompare(b.name, 'ru')
  })
}
