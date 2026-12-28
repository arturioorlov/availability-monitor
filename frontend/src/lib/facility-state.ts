/**
 * Facility state for markers, badges and filters: 'available' | 'soldout' | 'unknown'.
 *
 * Source of truth: AnalyticsSummary.facility_states (backend analytics.py). Use
 * resolveFacilityState(key, summary, fallback) — it prefers the backend value and falls back to the
 * client-side derivation below while the summary is loading or lacks the facility.
 *
 * Client-side rules (mirror the backend as far as the payload allows):
 *  1. no snapshot yet, or the latest snapshot is anomalous                → unknown
 *  2. listings_available > 0 or units_available_sum > 0                   → available
 *  3. units_available_sum === 0, or the facility is known to expose availability
 *     (exposes_availability, e.g. listings with a known `available` flag)  → soldout
 *  4. 0 listings present in an incomplete catalog (sold-out units disappear from the source) → soldout
 *  5. otherwise (catalogue-only sources like page_watch/operators_8)           → unknown
 */
import type { AnalyticsSummary, ApiFacilityState, FacilityState, Listing, OverviewFacility, Snapshot } from '@/api/types'

export interface FacilitySnapshotLike {
  listings_present: number | null | undefined
  listings_available: number | null | undefined
  units_available_sum: number | null | undefined
  /** From Snapshot.complete_catalog or Facility.complete_catalog_hint when known. */
  complete_catalog?: boolean | null
  /** Truthy when the snapshot is anomalous (OverviewFacility.snapshot_anomaly or Snapshot.anomaly). */
  anomaly?: unknown
  /** The source publishes availability for this facility (any listing has a known available flag). */
  exposes_availability?: boolean | null
}

export function deriveFacilityState(s: FacilitySnapshotLike | null | undefined): FacilityState {
  if (!s || s.listings_present == null) return 'unknown'
  if (s.anomaly) return 'unknown'
  if ((s.listings_available ?? 0) > 0 || (s.units_available_sum ?? 0) > 0) return 'available'
  if (s.units_available_sum === 0 || s.exposes_availability === true) return 'soldout'
  if (s.listings_present === 0 && s.complete_catalog === false) return 'soldout'
  return 'unknown'
}

/** 'sold_out' (API) → 'soldout' (UI). Unknown strings → 'unknown'. */
export function fromApiFacilityState(state: ApiFacilityState | string | null | undefined): FacilityState {
  if (state === 'available') return 'available'
  if (state === 'sold_out' || state === 'soldout') return 'soldout'
  return 'unknown'
}

/**
 * Preferred way to get a facility's state on any page:
 *   const state = resolveFacilityState(f.key, summaryQuery.data, overviewFacilityState(f))
 */
export function resolveFacilityState(
  key: string,
  summary: Pick<AnalyticsSummary, 'facility_states'> | null | undefined,
  fallback: FacilityState = 'unknown',
): FacilityState {
  const fromApi = summary?.facility_states?.[key]
  return fromApi ? fromApiFacilityState(fromApi) : fallback
}

/** State of an /api/overview facility. */
export function overviewFacilityState(f: OverviewFacility, completeCatalogHint?: boolean | null): FacilityState {
  return deriveFacilityState({
    listings_present: f.listings_present,
    listings_available: f.listings_available,
    units_available_sum: f.units_available_sum,
    complete_catalog: completeCatalogHint,
    anomaly: f.snapshot_anomaly,
  })
}

/** State from a facility's latest snapshot (/api/facilities/{key}); pass listings to detect exposed availability. */
export function snapshotState(snapshot: Snapshot | null | undefined, listings?: readonly Listing[]): FacilityState {
  if (!snapshot) return 'unknown'
  return deriveFacilityState({
    listings_present: snapshot.listings_present,
    listings_available: snapshot.listings_available,
    units_available_sum: snapshot.units_available_sum,
    complete_catalog: snapshot.complete_catalog,
    anomaly: snapshot.anomaly && !snapshot.anomaly.accepted ? snapshot.anomaly : null,
    exposes_availability: listings ? listings.some((l) => l.state != null && l.state.available != null) : null,
  })
}

/** State from current listings (present ones only). */
export function listingsState(listings: readonly Listing[]): FacilityState {
  const present = listings.filter((l) => l.state?.present)
  if (present.some((l) => l.state?.available === true)) return 'available'
  if (present.length > 0 && present.every((l) => l.state?.available === false)) return 'soldout'
  return 'unknown'
}
/** Free units where the source exposes counts, else free listings; null when unknown. */
export function freeUnits(s: FacilitySnapshotLike): number | null {
  if (s.units_available_sum != null) return s.units_available_sum
  if (s.listings_available != null && s.listings_available > 0) return s.listings_available
  return null
}

/** Share of present listings that are not available (0..1), null when not computable. */
export function soldOutShare(listingsPresent: number | null | undefined, listingsAvailable: number | null | undefined): number | null {
  if (!listingsPresent || listingsAvailable == null) return null
  return Math.min(1, Math.max(0, 1 - listingsAvailable / listingsPresent))
}

export type DemandLevel = 'high' | 'elevated' | 'moderate' | 'low' | 'unknown'

export const DEMAND_LABELS: Record<DemandLevel, string> = {
  high: 'Высокий спрос',
  elevated: 'Спрос выше среднего',
  moderate: 'Умеренный спрос',
  low: 'Низкий спрос',
  unknown: 'Мало данных',
}

/**
 * Demand pressure from the share of sold-out listings (spec §4 district cards).
 * Only meaningful for sources that expose availability — pass null share otherwise.
 */
export function demandLevel(share: number | null | undefined): DemandLevel {
  if (share == null || !Number.isFinite(share)) return 'unknown'
  if (share >= 0.85) return 'high'
  if (share >= 0.6) return 'elevated'
  if (share >= 0.3) return 'moderate'
  return 'low'
}
