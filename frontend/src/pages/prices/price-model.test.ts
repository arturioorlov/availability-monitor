import { describe, expect, it } from 'vitest'

import type { Observation, Overview, PriceBucketGroup, PriceRow } from '@/api/types'

import {
  EMPTY_FILTERS,
  OTHER_OPERATORS,
  activeFilterCount,
  bucketChartModel,
  buildFacilityIndex,
  buildScatterPoints,
  collapseObservations,
  computePriceBuckets,
  countBy,
  countKey,
  filterPriceRows,
  needsClientBuckets,
  operatorOf,
  priceChangePct,
  summarizePrices,
} from './price-model'

let nextId = 1
function row(patch: Partial<PriceRow> = {}): PriceRow {
  const id = nextId++
  return {
    facility_key: 'facilities_2',
    facility_name: 'facilities_2',
    district_key: 'districts_1',
    listing_id: id,
    external_id: `x-${id}`,
    name: `Large 6 m2 #${id}`,
    granularity: 'unit',
    category: 'indoor_heated',
    size_m2: 6,
    volume_m3: null,
    present: true,
    status: 'available',
    available: true,
    available_count: 1,
    price_nok: 1200,
    promo_price_nok: null,
    promo_text: null,
    price_per_m2_nok: 200,
    last_seen_at: '2026-09-17T14:28:07+02:00',
    last_price_change: null,
    ...patch,
  }
}

const overview: Overview = {
  generated_at: '2026-09-17T16:00:00+02:00',
  districts: [
    {
      key: 'districts_1',
      name_ru: 'districts_1',
      sort_order: 1,
      facilities: [
        facility('facilities_2', 'operators_2', 'operators_2'),
        facility('facilities_1', 'operators_1', 'operators_1'),
      ],
    },
    {
      key: 'district_two',
      name_ru: 'districts_2',
      sort_order: 2,
      facilities: [facility('operators_6', 'operators_6', 'operators_6'), facility('old-lager', 'old', 'Old AS', false)],
    },
    { key: 'fictional_0', name_ru: 'districts_4', sort_order: 4, facilities: [facility('facilities_11', 'operators_9', 'operators_9')] },
  ],
}

function facility(key: string, operatorKey: string, operatorName: string, active = true) {
  return {
    key,
    name: key,
    operator_key: operatorKey,
    operator_name: operatorName,
    source_key: operatorKey,
    active,
    lat: null,
    lon: null,
    last_snapshot_at: null,
    listings_present: null,
    listings_available: null,
    units_available_sum: null,
    snapshot_anomaly: null,
    last_run_status: null,
    last_run_at: null,
    events_7d: 0,
  }
}

const index = buildFacilityIndex(overview)
const districtName = (k: string) => ({ districts_1: 'districts_1', district_two: 'district_two', fictional_0: 'districts_4' })[k] ?? k
const order = ['districts_1', 'district_two', 'districts_3', 'fictional_0']

describe('filterPriceRows', () => {
  const rows = [
    row({ district_key: 'districts_1', category: 'indoor_heated', available: true }),
    row({ district_key: 'district_two', category: 'container', available: false, promo_text: '50% RABATT I 2 MÅNEDER' }),
    row({ district_key: 'district_two', category: 'indoor_heated', available: null, promo_price_nok: 990 }),
    row({ district_key: 'districts_3', category: 'container', available: true, promo_text: '   ' }),
  ]

  it('returns everything without filters', () => {
    expect(filterPriceRows(rows, EMPTY_FILTERS)).toHaveLength(4)
    expect(activeFilterCount(EMPTY_FILTERS)).toBe(0)
  })

  it('combines district, category, availability and promo filters', () => {
    expect(filterPriceRows(rows, { ...EMPTY_FILTERS, districts: ['district_two'] }).map((r) => r.listing_id)).toEqual([
      rows[1].listing_id,
      rows[2].listing_id,
    ])
    expect(filterPriceRows(rows, { ...EMPTY_FILTERS, categories: ['container'], onlyAvailable: true })).toEqual([rows[3]])
    // blank promo text is not a promo; a promo price alone is
    expect(filterPriceRows(rows, { ...EMPTY_FILTERS, onlyPromo: true })).toEqual([rows[1], rows[2]])
    const f = { districts: ['district_two'], categories: ['indoor_heated'], onlyAvailable: false, onlyPromo: true }
    expect(filterPriceRows(rows, f)).toEqual([rows[2]])
    expect(activeFilterCount(f)).toBe(3)
  })

  it('counts options in a fixed order', () => {
    expect(countBy(rows, (r) => r.district_key, order)).toEqual([
      { value: 'districts_1', count: 1 },
      { value: 'district_two', count: 2 },
      { value: 'districts_3', count: 1 },
    ])
  })
})

describe('operators and scatter points', () => {
  it('uses overview operators and falls back to the facility key prefix', () => {
    expect(operatorOf(row({ facility_key: 'facilities_1' }), index)).toEqual({ key: 'operators_1', name: 'operators_1' })
    expect(operatorOf(row({ facility_key: 'operators_4-unit' }), new Map())).toEqual({ key: 'operators_4', name: 'operators_4' })
  })

  it('skips rows without price or size, folds unslotted operators into "Прочие" and orders by slot', () => {
    const rows = [
      row({ facility_key: 'facilities_11', size_m2: 14, price_nok: 800, available: null }),
      row({ facility_key: 'facilities_1', available: false }),
      row({ facility_key: 'facilities_2' }),
      row({ facility_key: 'facilities_10', price_nok: null }),
      row({ facility_key: 'operators_10', size_m2: null }),
    ]
    const { points, skipped } = buildScatterPoints(rows, index)
    expect(skipped).toBe(2)
    expect(points.map((p) => p.group)).toEqual(['operators_2', 'operators_1', OTHER_OPERATORS])
    expect(points[0]).toMatchObject({ x: 6, y: 1200, color: 1, highlighted: true, groupLabel: 'operators_2' })
    expect(points[1]).toMatchObject({ color: 2, highlighted: false })
    expect(points[2]).toMatchObject({ color: 'muted', groupLabel: 'Прочие', highlighted: false })
  })
})

describe('price buckets', () => {
  it('needs client statistics only for filters the endpoint cannot express', () => {
    expect(needsClientBuckets(EMPTY_FILTERS, 'district')).toBe(false)
    expect(needsClientBuckets({ ...EMPTY_FILTERS, districts: ['district_two'] }, 'district')).toBe(false)
    expect(needsClientBuckets({ ...EMPTY_FILTERS, districts: ['district_two'] }, 'operator')).toBe(true)
    expect(needsClientBuckets({ ...EMPTY_FILTERS, onlyPromo: true }, 'district')).toBe(true)
    expect(needsClientBuckets({ ...EMPTY_FILTERS, categories: ['container'], onlyAvailable: true }, 'operator')).toBe(false)
  })

  it('computes medians per group and size bucket like the backend', () => {
    const rows = [
      row({ district_key: 'district_two', facility_key: 'operators_6', size_m2: 4, price_nok: 1000 }), // 250 → 2-4 (inclusive)
      row({ district_key: 'district_two', facility_key: 'operators_6', size_m2: 4.2, price_nok: 1470 }), // 350 → 4-6
      row({ district_key: 'districts_1', facility_key: 'facilities_2', size_m2: 2, price_nok: 600 }), // 300 → 0-2
      row({ district_key: 'districts_1', facility_key: 'facilities_1', size_m2: 1.5, price_nok: 400 }), // 266.67 → 0-2
      row({ district_key: 'districts_1', facility_key: 'facilities_1', size_m2: 3, price_nok: null }), // no price
      row({ district_key: 'districts_1', facility_key: 'facilities_2', size_m2: 6, price_nok: 1200, present: false }), // absent
      row({ district_key: 'district_two', facility_key: 'old-lager', size_m2: 6, price_nok: 9999 }), // inactive facility
    ]
    const out = computePriceBuckets(rows, { groupBy: 'district', index, districtName, districtOrder: order })
    expect(out.groups.map((g) => [g.key, g.name, g.listings])).toEqual([
      ['districts_1', 'districts_1', 2],
      ['district_two', 'district_two', 2],
    ])
    const districts_1 = out.groups[0].buckets
    expect(districts_1.map((b) => b.bucket)).toEqual(['0-2', '2-4', '4-6', '6-9', '9-14', '14+'])
    expect(districts_1[0]).toEqual({
      bucket: '0-2',
      listings: 2,
      median_price_per_m2_nok: 283.3,
      mean_price_per_m2_nok: 283.3,
      min_price_per_m2_nok: 266.7,
      max_price_per_m2_nok: 300,
    })
    expect(districts_1[1].listings).toBe(0)
    expect(districts_1[1].median_price_per_m2_nok).toBeNull()
    expect(out.groups[1].buckets[1].median_price_per_m2_nok).toBe(250)
    expect(out.groups[1].buckets[2].median_price_per_m2_nok).toBe(350)
    expect(out.overall.listings).toBe(4)

    const byOperator = computePriceBuckets(rows, { groupBy: 'operator', index, districtName, districtOrder: order })
    // sorted by operator name
    expect(byOperator.groups.map((g) => g.name)).toEqual(['operators_1', 'operators_2', 'operators_6'])
  })

  it('builds chart rows with stable colours, counts and thin-cell stats', () => {
    const stat = (bucket: string, listings: number, median: number | null) => ({
      bucket,
      listings,
      median_price_per_m2_nok: median,
      mean_price_per_m2_nok: median,
      min_price_per_m2_nok: median,
      max_price_per_m2_nok: median,
    })
    const groups: PriceBucketGroup[] = [
      { key: 'districts_1', name: 'districts_1', listings: 5, buckets: [stat('0-2', 1, 310), stat('2-4', 4, 280)] },
      { key: 'district_two', name: 'district_two', listings: 3, buckets: [stat('4-6', 3, 240)] },
      { key: 'districts_3', name: 'districts_3', listings: 0, buckets: [] },
    ]
    const all = bucketChartModel(groups, 'district')
    expect(all.series.map((s) => [s.groupKey, s.color])).toEqual([
      ['districts_1', 1],
      ['district_two', 2],
    ])
    expect(all.rows).toHaveLength(6)
    const [first, second] = all.rows
    expect(first).toMatchObject({ category: '0-2', label: '≤2', g_districts_1: 310, g_district_two: null })
    expect(first[countKey('g_districts_1')]).toBe(1)
    expect(second.g_districts_1).toBe(280)
    expect(all.cells).toBe(3)
    expect(all.thinCells).toBe(1)

    // District filter keeps the survivor's colour (colour follows the entity).
    const onlydistrict_two = bucketChartModel(groups, 'district', ['district_two'])
    expect(onlydistrict_two.series).toEqual([{ key: 'g_district_two', groupKey: 'district_two', label: 'district_two', color: 2, listings: 3 }])

    const ops = bucketChartModel(
      [
        { key: 'operators_5', name: 'operators_5', listings: 1, buckets: [stat('14+', 1, 150)] },
        { key: 'operators_9', name: 'operators_9', listings: 1, buckets: [stat('9-14', 1, 57)] },
      ],
      'operator',
    )
    expect(ops.series.map((s) => [s.key, s.color])).toEqual([
      ['g_operators_5', 7],
      ['g_operators_9', 'muted'],
    ])
  })
})

describe('summarizePrices', () => {
  it('summarises prices, promos and availability', () => {
    const rows = [
      row({ facility_key: 'facilities_2', size_m2: 2, price_nok: 600, promo_text: '1 kr første måned' }),
      row({ facility_key: 'facilities_1', size_m2: 4, price_nok: 1000, available: false }),
      row({ facility_key: 'facilities_1', size_m2: null, price_nok: 400, available: null, promo_price_nok: 200 }),
      row({ facility_key: 'operators_6', size_m2: 5, price_nok: null, available: true, promo_text: 'Første måned gratis' }),
    ]
    expect(summarizePrices(rows, index)).toEqual({
      listings: 4,
      pricedWithSize: 2,
      withPrice: 3,
      medianPerM2: 275,
      meanPerM2: 275,
      minPrice: 400,
      maxPrice: 1000,
      promoListings: 3,
      promoOperators: 3,
      available: 2,
      availabilityKnown: 3,
    })
  })
})

describe('priceChangePct', () => {
  it('prefers the API percent and derives it otherwise', () => {
    const base = { event_id: 1, detected_at: '2026-09-18T10:00:00+02:00', delta: 10 }
    expect(priceChangePct(null)).toBeNull()
    expect(priceChangePct({ ...base, old_price_nok: 1419, new_price_nok: 1429, pct: 0.7 })).toBe(0.7)
    expect(priceChangePct({ ...base, old_price_nok: 1000, new_price_nok: 900, pct: null })).toBe(-10)
    expect(priceChangePct({ ...base, old_price_nok: null, new_price_nok: 900, pct: null })).toBeNull()
  })
})

describe('collapseObservations', () => {
  const obs = (id: number, at: string, patch: Partial<Observation> = {}): Observation => ({
    id,
    run_id: id,
    observed_at: at,
    status: 'available',
    available: true,
    available_count: 1,
    total_count: null,
    capacity_lower_bound: null,
    price_nok: 1419,
    promo_price_nok: null,
    promo_text: null,
    available_from: null,
    raw_status: null,
    extra: null,
    ...patch,
  })

  it('keeps the first observation and every visible change, newest first', () => {
    const list = [
      obs(3, '2026-09-17T18:00:00+02:00', { price_nok: 1429 }),
      obs(1, '2026-09-17T14:00:00+02:00'),
      obs(2, '2026-09-17T16:00:00+02:00'),
      obs(4, '2026-09-17T20:00:00+02:00', { price_nok: 1429 }),
      obs(5, '2026-09-17T22:00:00+02:00', { price_nok: 1429, status: 'rented', available: false, available_count: 0 }),
      obs(6, '2026-09-18T08:00:00+02:00', { price_nok: 1429, status: 'rented', available: false, available_count: 0 }),
    ]
    expect(collapseObservations(list).map((o) => o.id)).toEqual([5, 3, 1])
    expect(collapseObservations([])).toEqual([])
  })
})
