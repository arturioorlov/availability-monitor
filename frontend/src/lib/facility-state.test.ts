import { describe, expect, it } from 'vitest'

import type { Listing, OverviewFacility, Snapshot } from '@/api/types'

import {
  demandLevel,
  deriveFacilityState,
  freeUnits,
  fromApiFacilityState,
  listingsState,
  overviewFacilityState,
  resolveFacilityState,
  snapshotState,
  soldOutShare,
} from './facility-state'
import { SIZE_BUCKETS, median, sizeBucket } from './size-buckets'

const overview = (p: Partial<OverviewFacility>): OverviewFacility => ({
  key: 'f',
  name: 'F',
  operator_key: 'o',
  operator_name: 'O',
  source_key: 's',
  active: true,
  lat: null,
  lon: null,
  last_snapshot_at: '2026-09-17T14:28:00+02:00',
  listings_present: 10,
  listings_available: 0,
  units_available_sum: null,
  snapshot_anomaly: null,
  last_run_status: 'ok',
  last_run_at: null,
  events_7d: 0,
  ...p,
})

const listing = (available: boolean | null, present = true): Listing => ({
  id: 1,
  external_id: '1',
  granularity: 'unit',
  name: 'U',
  category: 'indoor_heated',
  size_m2: 5,
  volume_m3: null,
  first_seen_at: '2026-09-17T14:00:00+02:00',
  last_seen_at: '2026-09-17T14:00:00+02:00',
  state: {
    present,
    absent_since: null,
    absence_confirmed: false,
    last_seen_at: '2026-09-17T14:00:00+02:00',
    status: available ? 'available' : available === false ? 'rented' : 'listed',
    available,
    available_count: null,
    price_nok: 1000,
    promo_price_nok: null,
    promo_text: null,
    available_from: null,
    last_observation_id: 1,
    total_count: null,
    capacity_lower_bound: null,
    raw_status: null,
    extra: null,
  },
})

describe('deriveFacilityState', () => {
  it('is available when any listing or unit is free', () => {
    expect(deriveFacilityState({ listings_present: 9, listings_available: 9, units_available_sum: 9 })).toBe('available')
    expect(deriveFacilityState({ listings_present: 1, listings_available: 1, units_available_sum: null })).toBe('available')
  })

  it('is sold out when counts are exposed and zero', () => {
    expect(deriveFacilityState({ listings_present: 20, listings_available: 0, units_available_sum: 0 })).toBe('soldout')
    expect(
      deriveFacilityState({ listings_present: 12, listings_available: 0, units_available_sum: null, exposes_availability: true }),
    ).toBe('soldout')
    expect(
      deriveFacilityState({ listings_present: 0, listings_available: 0, units_available_sum: null, complete_catalog: false }),
    ).toBe('soldout')
  })

  it('is unknown without a snapshot, on anomalies and for catalogue-only sources', () => {
    expect(deriveFacilityState(null)).toBe('unknown')
    expect(deriveFacilityState({ listings_present: null, listings_available: null, units_available_sum: null })).toBe('unknown')
    expect(
      deriveFacilityState({ listings_present: 9, listings_available: 9, units_available_sum: 9, anomaly: 'count_drop' }),
    ).toBe('unknown')
    expect(deriveFacilityState({ listings_present: 12, listings_available: 0, units_available_sum: null })).toBe('unknown')
  })

  it('handles overview rows and snapshots', () => {
    expect(overviewFacilityState(overview({ listings_available: 0, units_available_sum: 0 }))).toBe('soldout')
    expect(overviewFacilityState(overview({ listings_present: null, listings_available: null }))).toBe('unknown')
    const snap: Snapshot = {
      run_id: 1,
      observed_at: '2026-09-17T14:28:00+02:00',
      listings_present: 5,
      listings_available: 2,
      units_available_sum: 2,
      complete_catalog: true,
      anomaly: { reason: 'accepted jump', accepted: true },
      meta: {},
    }
    expect(snapshotState(snap)).toBe('available')
    expect(snapshotState({ ...snap, anomaly: { reason: 'held back', accepted: false } })).toBe('unknown')
    expect(snapshotState({ ...snap, listings_available: 0, units_available_sum: null }, [listing(false)])).toBe('soldout')
    expect(snapshotState(null)).toBe('unknown')
  })
})

describe('backend facility states', () => {
  it('maps API spelling and prefers the summary', () => {
    expect(fromApiFacilityState('sold_out')).toBe('soldout')
    expect(fromApiFacilityState('available')).toBe('available')
    expect(fromApiFacilityState('weird')).toBe('unknown')
    const summary = { facility_states: { a: 'sold_out' as const } }
    expect(resolveFacilityState('a', summary, 'available')).toBe('soldout')
    expect(resolveFacilityState('b', summary, 'available')).toBe('available')
    expect(resolveFacilityState('a', undefined)).toBe('unknown')
  })
})

describe('listing-based helpers', () => {
  it('derives state from present listings', () => {
    expect(listingsState([listing(true), listing(false)])).toBe('available')
    expect(listingsState([listing(false), listing(true, false)])).toBe('soldout')
    expect(listingsState([listing(null)])).toBe('unknown')
    expect(listingsState([])).toBe('unknown')
  })

  it('computes free units, sold-out share and demand level', () => {
    expect(freeUnits({ listings_present: 5, listings_available: 2, units_available_sum: 7 })).toBe(7)
    expect(freeUnits({ listings_present: 5, listings_available: 2, units_available_sum: null })).toBe(2)
    expect(freeUnits({ listings_present: 5, listings_available: 0, units_available_sum: null })).toBeNull()
    expect(soldOutShare(20, 0)).toBe(1)
    expect(soldOutShare(10, 4)).toBeCloseTo(0.6)
    expect(soldOutShare(0, 0)).toBeNull()
    expect(demandLevel(0.9)).toBe('high')
    expect(demandLevel(0.6)).toBe('elevated')
    expect(demandLevel(0.3)).toBe('moderate')
    expect(demandLevel(0.1)).toBe('low')
    expect(demandLevel(null)).toBe('unknown')
  })
})

describe('size buckets', () => {
  it('uses inclusive upper bounds and backend keys', () => {
    expect(SIZE_BUCKETS.map((b) => b.key)).toEqual(['0-2', '2-4', '4-6', '6-9', '9-14', '14+'])
    expect(sizeBucket(2)?.key).toBe('0-2')
    expect(sizeBucket(2.1)?.key).toBe('2-4')
    expect(sizeBucket(14)?.key).toBe('9-14')
    expect(sizeBucket(14.1)?.key).toBe('14+')
    expect(sizeBucket(0)).toBeNull()
    expect(median([3, null, 1, 2])).toBe(2)
    expect(median([1, 2, 3, 4])).toBe(2.5)
    expect(median([])).toBeNull()
  })
})
