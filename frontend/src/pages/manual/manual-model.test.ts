import { describe, expect, it } from 'vitest'

import type { ManualObservation, Overview, OverviewFacility } from '@/api/types'

import {
  daysAgoLabel,
  facilitiesNeedingCheck,
  filterByMethods,
  filterObservations,
  groupObservationsByFacility,
  parseManualFilters,
  parseManualPrices,
  writeManualFilters,
} from './manual-model'

const NB = String.fromCharCode(0xa0)

let seq = 0
function obs(partial: Partial<ManualObservation> & Pick<ManualObservation, 'facility_key' | 'observed_on'>): ManualObservation {
  seq += 1
  return {
    id: seq,
    facility_name: partial.facility_key,
    method: 'call',
    summary: 'Свободных 6 м² нет',
    availability_text: null,
    prices: null,
    capacity_units: null,
    capacity_m2: null,
    notes: null,
    created_at: '2026-09-17T12:00:00+02:00',
    ...partial,
  }
}

function facility(partial: Partial<OverviewFacility> & Pick<OverviewFacility, 'key' | 'name'>): OverviewFacility {
  return {
    operator_key: partial.key,
    operator_name: partial.name,
    source_key: partial.key,
    active: true,
    lat: null,
    lon: null,
    last_snapshot_at: '2026-09-17T14:00:00+02:00',
    listings_present: 5,
    listings_available: 2,
    units_available_sum: 2,
    snapshot_anomaly: null,
    last_run_status: 'ok',
    last_run_at: '2026-09-17T14:00:00+02:00',
    events_7d: 0,
    ...partial,
  }
}

describe('parseManualPrices', () => {
  it('reads the dashboard format and tolerant variants', () => {
    expect(
      parseManualPrices([
        { size_m2: 6, price_nok: 1390, note: null },
        { size: '4,5', price: '990', comment: ' с НДС ' },
        { size_m2: null, price_nok: null, note: 'цены по запросу' },
        { size_m2: null, price_nok: null },
        'junk',
        null,
        [1, 2],
      ]),
    ).toEqual([
      { size_m2: 6, price_nok: 1390, note: null },
      { size_m2: 4.5, price_nok: 990, note: 'с НДС' },
      { size_m2: null, price_nok: null, note: 'цены по запросу' },
    ])
  })

  it('returns [] for anything that is not a list', () => {
    expect(parseManualPrices(null)).toEqual([])
    expect(parseManualPrices({ size_m2: 6 })).toEqual([])
    expect(parseManualPrices('1390 kr')).toEqual([])
  })
})

describe('grouping', () => {
  it('groups by facility, newest group first, newest item first inside', () => {
    const a1 = obs({ facility_key: 'sample_annex', facility_name: 'operators_10', observed_on: '2026-09-01' })
    const b1 = obs({ facility_key: 'operators_8', facility_name: 'operators_8 district_three', observed_on: '2026-09-10' })
    const a2 = obs({ facility_key: 'sample_annex', facility_name: 'operators_10', observed_on: '2026-09-15' })
    const a3 = obs({ facility_key: 'sample_annex', facility_name: 'operators_10', observed_on: '2026-09-15' })
    const groups = groupObservationsByFacility([a1, b1, a2, a3], new Map([['sample_annex', 'fictional_0']]))
    expect(groups.map((g) => g.facilityKey)).toEqual(['sample_annex', 'operators_8'])
    // same day: higher id (entered later) first
    expect(groups[0].items.map((o) => o.id)).toEqual([a3.id, a2.id, a1.id])
    expect(groups[0].latestOn).toBe('2026-09-15')
    expect(groups[0].districtKey).toBe('fictional_0')
    expect(groups[1].districtKey).toBeNull()
  })

  it('filters by method on the client', () => {
    const items = [
      obs({ facility_key: 'a', observed_on: '2026-09-01', method: 'call' }),
      obs({ facility_key: 'a', observed_on: '2026-09-02', method: 'visit' }),
    ]
    expect(filterByMethods(items, [])).toHaveLength(2)
    expect(filterByMethods(items, ['visit']).map((o) => o.method)).toEqual(['visit'])
  })
})

describe('URL filters', () => {
  it('parses known methods only and writes both lists in one step', () => {
    expect(parseManualFilters(new URLSearchParams('district=district_two&method=visit&method=fax&method=call'))).toEqual({
      districts: ['district_two'],
      methods: ['call', 'visit'],
      facilities: [],
    })
    const next = writeManualFilters(new URLSearchParams('district=district_two&x=1'), { districts: [], methods: ['email'] })
    expect(next.toString()).toBe('x=1&method=email')
  })

  it('reads ?facility= from the facility page link and filters by it in the browser', () => {
    const filters = parseManualFilters(new URLSearchParams('facility=facilities_10'))
    expect(filters.facilities).toEqual(['facilities_10'])
    expect(writeManualFilters(new URLSearchParams('facility=a&method=call'), { facilities: [] }).toString()).toBe('method=call')
    const items = [
      { id: 1, facility_key: 'facilities_10', method: 'call' },
      { id: 2, facility_key: 'facilities_11', method: 'call' },
      { id: 3, facility_key: 'facilities_10', method: 'visit' },
    ] as ManualObservation[]
    expect(filterObservations(items, filters).map((o) => o.id)).toEqual([1, 3])
    expect(filterObservations(items, { ...filters, methods: ['visit'] }).map((o) => o.id)).toEqual([3])
  })
})

describe('daysAgoLabel', () => {
  it('speaks Russian with correct plurals', () => {
    expect(daysAgoLabel('2026-09-17', '2026-09-17')).toBe('сегодня')
    expect(daysAgoLabel('2026-09-16', '2026-09-17')).toBe('вчера')
    expect(daysAgoLabel('2026-09-15', '2026-09-17')).toBe(`2${NB}дня назад`)
    expect(daysAgoLabel('2026-09-12', '2026-09-17')).toBe(`5${NB}дней назад`)
    expect(daysAgoLabel('2026-08-27', '2026-09-17')).toBe(`21${NB}день назад`)
    expect(daysAgoLabel('2026-06-17', '2026-09-17')).toBe(`3${NB}месяца назад`)
    expect(daysAgoLabel('2024-09-17', '2026-09-17')).toBe(`2${NB}года назад`)
  })

  it('crosses the DST change without off-by-one', () => {
    // UTC leaves summer time on 25 Oct 2026
    expect(daysAgoLabel('2026-10-24', '2026-10-26')).toBe(`2${NB}дня назад`)
  })
})

describe('facilitiesNeedingCheck', () => {
  const overview: Overview = {
    generated_at: '2026-09-17T15:00:00+02:00',
    districts: [
      {
        key: 'districts_3',
        name_ru: 'districts_3',
        sort_order: 3,
        facilities: [facility({ key: 'facilities_10', name: 'operators_8 district_three', units_available_sum: null, listings_available: 0 })],
      },
      {
        key: 'district_two',
        name_ru: 'districts_2',
        sort_order: 2,
        facilities: [
          facility({ key: 'operators_6', name: 'operators_6' }),
          facility({ key: 'operators_11', name: 'operators_11', source_key: null, listings_present: null, listings_available: null, units_available_sum: null }),
          facility({ key: 'closed', name: 'Closed', source_key: null, active: false }),
        ],
      },
      {
        key: 'fictional_0',
        name_ru: 'districts_4',
        sort_order: 4,
        facilities: [facility({ key: 'sample_annex', name: 'operators_10', units_available_sum: null, listings_available: 0 })],
      },
    ],
  }

  it('lists facilities without online availability, never-checked first, then the oldest check', () => {
    const summary = {
      facility_states: {
        'facilities_10': 'unknown',
        'operators_6': 'available',
        operators_11: 'unknown',
        sample_annex: 'unknown',
      } as const,
    }
    const observations = [
      obs({ facility_key: 'sample_annex', observed_on: '2026-09-10' }),
      obs({ facility_key: 'sample_annex', observed_on: '2026-09-14' }),
      obs({ facility_key: 'facilities_10', observed_on: '2026-07-01' }),
    ]
    const result = facilitiesNeedingCheck(overview, summary, observations, '2026-09-17')
    expect(result.map((c) => c.key)).toEqual(['operators_11', 'facilities_10', 'sample_annex'])
    expect(result[0]).toMatchObject({ reason: 'no_source', lastObservedOn: null, due: true, districtName: 'districts_2' })
    expect(result[1]).toMatchObject({ reason: 'no_availability', lastObservedOn: '2026-07-01', daysSinceCheck: 78, due: true })
    expect(result[2]).toMatchObject({ lastObservedOn: '2026-09-14', daysSinceCheck: 3, due: false })
  })

  it('prefers the backend state over the client derivation', () => {
    const result = facilitiesNeedingCheck(overview, { facility_states: { sample_annex: 'sold_out' } }, [], '2026-09-17')
    expect(result.map((c) => c.key)).not.toContain('sample_annex')
  })
})
