import { describe, expect, it } from 'vitest'

import type {
  AnalyticsSummary,
  DistrictsTimeseries,
  DistrictTimeseriesPoint,
  Overview,
  OverviewFacility,
  StorageEvent,
} from '@/api/types'

import {
  buildDistricts,
  collapseEventPairs,
  districtFreeSummary,
  districtTrend,
  eventsBalance,
  facilityAvailabilityText,
  facilityDataNote,
  groupEventsByDay,
  priceHeadline,
  toFacilityRow,
  totalUnitsTrend,
  trendFromValues,
  trendQueryParams,
  trendWindowLabel,
} from './overview-model'

/** Formatters use non-breaking spaces inside figures; compare texts with plain spaces. */
const NB = String.fromCharCode(160)
function plain(v: string | null): string | null {
  return v == null ? v : v.split(NB).join(' ')
}

const facility = (p: Partial<OverviewFacility>): OverviewFacility => ({
  key: 'f',
  name: 'F',
  operator_key: 'op',
  operator_name: 'Operator',
  source_key: 'src',
  active: true,
  lat: 50.0,
  lon: 10.0,
  last_snapshot_at: '2026-09-17T14:28:00+02:00',
  listings_present: 10,
  listings_available: 0,
  units_available_sum: null,
  snapshot_anomaly: null,
  last_run_status: 'ok',
  last_run_at: '2026-09-17T14:28:00+02:00',
  events_7d: 0,
  ...p,
})

const event = (p: Partial<StorageEvent>): StorageEvent => ({
  id: 1,
  detected_at: '2026-09-17T06:17:56+02:00',
  run_id: 7,
  type: 'became_available',
  severity: 'major',
  message: '',
  old_value: null,
  new_value: null,
  facility_key: 'facilities_5',
  facility_name: 'facilities_5',
  district_key: 'district_two',
  listing_id: 11,
  listing_external_id: 'x',
  listing_name: '8.0 m2',
  ...p,
})

const point = (t: string, p: Partial<DistrictTimeseriesPoint>): DistrictTimeseriesPoint => ({
  t,
  units_available_sum: null,
  listings_available: null,
  listings_present: null,
  facilities_sold_out: null,
  facilities_reporting: 0,
  facilities_with_units: 0,
  ...p,
})

const day = (d: number) => `2026-09-${String(d).padStart(2, '0')}T00:00:00+02:00`

// A small market mirroring production: centre with a sold-out and a counted facility, an
// districts_3 catalogue-only facility (unknown), and a district where nothing publishes availability.
const overview: Overview = {
  generated_at: '2026-09-17T16:00:00+02:00',
  districts: [
    {
      key: 'fictional_0',
      name_ru: 'districts_4',
      sort_order: 4,
      facilities: [facility({ key: 'facilities_11', name: 'facilities_11', listings_present: 1 })],
    },
    {
      key: 'districts_1',
      name_ru: 'districts_1',
      sort_order: 1,
      facilities: [
        facility({ key: 'facilities_2', name: 'facilities_2', listings_present: 9, listings_available: 9, units_available_sum: 9 }),
        facility({ key: 'facilities_1', name: 'facilities_1', listings_present: 20, listings_available: 0, units_available_sum: 0 }),
        facility({ key: 'facilities_7', name: 'facilities_7', listings_present: 1, listings_available: 1 }),
        facility({ key: 'old', name: 'Inactive', active: false }),
      ],
    },
    {
      key: 'districts_3',
      name_ru: 'districts_3',
      sort_order: 3,
      facilities: [
        facility({ key: 'facilities_10', name: 'facilities_10', listings_present: 12 }),
        facility({ key: 'facilities_3', name: 'facilities_3', listings_present: 5, listings_available: 5, units_available_sum: 5 }),
      ],
    },
    { key: 'empty', name_ru: 'Пусто', sort_order: 9, facilities: [] },
  ],
}

const summaryStates: Pick<AnalyticsSummary, 'facility_states'> = {
  facility_states: {
    'facilities_2': 'available',
    'facilities_1': 'sold_out',
    'facilities_7': 'available',
    'facilities_10': 'unknown',
    'facilities_3': 'available',
    'facilities_11': 'unknown',
  },
}

describe('buildDistricts', () => {
  const districts = buildDistricts(overview, summaryStates)
  const districts_1 = districts.find((d) => d.key === 'districts_1')!
  const districts_3 = districts.find((d) => d.key === 'districts_3')!
  const fictional_0 = districts.find((d) => d.key === 'fictional_0')!

  it('orders districts by sort_order and drops districts without active facilities', () => {
    expect(districts.map((d) => d.key)).toEqual(['districts_1', 'districts_3', 'fictional_0'])
    expect(districts_1.facilities.map((f) => f.key)).not.toContain('old')
  })

  it('lists facilities with a known state first, then by name', () => {
    expect(districts_3.facilities.map((f) => f.key)).toEqual(['facilities_3', 'facilities_10'])
    expect(districts_1.facilities.map((f) => f.name)).toEqual([
      'facilities_1',
      'facilities_2',
      'facilities_7',
    ])
  })

  it('computes demand from taken listings of facilities that publish availability only', () => {
    expect(districts_1.counts).toEqual({ available: 2, soldout: 1, unknown: 0 })
    expect(districts_1.listingsPresent).toBe(30)
    expect(districts_1.listingsAvailable).toBe(10)
    expect(districts_1.soldOutShare).toBeCloseTo(2 / 3)
    expect(districts_1.demand).toBe('elevated')
    // operators_8's 12 catalogue listings with "0 available" must not count as sold out.
    expect(districts_3.listingsPresent).toBe(5)
    expect(districts_3.demand).toBe('low')
    expect(fictional_0.soldOutShare).toBeNull()
    expect(fictional_0.demand).toBe('unknown')
  })

  it('sums unit counts and counts available facilities without numbers', () => {
    expect(districts_1.freeUnits).toBe(9)
    expect(districts_1.uncountedAvailable).toBe(1)
    const free = districtFreeSummary(districts_1)
    expect([plain(free.value), plain(free.hint)]).toEqual(['9 боксов', 'и ещё 1 площадка без точных чисел'])
    expect(districtFreeSummary(fictional_0)).toEqual({ value: '—', hint: 'нет данных о наличии' })
  })

  it('falls back to the client-side state when the summary lacks a facility', () => {
    const [d] = buildDistricts({ ...overview, districts: [overview.districts[1]] }, null)
    expect(d.facilities.find((f) => f.key === 'facilities_1')?.state).toBe('soldout')
  })
})

describe('districtFreeSummary', () => {
  const base = buildDistricts(overview, summaryStates)[0]
  it('shows free listings when no source publishes unit counts', () => {
    const free = districtFreeSummary({ ...base, freeUnits: null, listingsAvailable: 7 })
    expect([plain(free.value), free.hint]).toEqual(['7 позиций', 'число боксов не публикуется'])
  })
  it('says there is nothing free when every known facility is taken', () => {
    expect(districtFreeSummary({ ...base, freeUnits: null, listingsAvailable: 0 })).toEqual({
      value: 'Нет',
      hint: 'все площадки заняты',
    })
  })
})

describe('facility texts', () => {
  const row = (p: Partial<OverviewFacility>, state?: 'available' | 'sold_out' | 'unknown') =>
    toFacilityRow(facility(p), { key: 'district_two', name: 'district_two' }, state ? { facility_states: { f: state } } : null)

  it('builds the availability sentence with Russian plurals', () => {
    const text = (p: Partial<OverviewFacility>, state?: 'available' | 'sold_out' | 'unknown') =>
      plain(facilityAvailabilityText(row(p, state)))
    expect(text({ listings_present: 9, listings_available: 1, units_available_sum: 2 })).toBe('Свободно 1 из 9 позиций · 2 бокса')
    expect(text({ listings_present: 1, listings_available: 1 })).toBe('Свободно 1 из 1 позиции')
    expect(text({ listings_present: 14, listings_available: 0, units_available_sum: 0 })).toBe('Свободно 0 из 14 позиций')
    expect(text({ listings_present: 12, listings_available: 0 }, 'unknown')).toBe('12 позиций в каталоге, наличие мест неизвестно')
    expect(text({ listings_present: null, source_key: null, last_snapshot_at: null })).toBe('Автоматический сбор не настроен')
  })

  it('adds a data note only for stale, anomalous or manual-only facilities', () => {
    const now = new Date('2026-09-17T18:00:00+02:00')
    expect(facilityDataNote(row({}), now)).toBeNull()
    expect(plain(facilityDataNote(row({ last_snapshot_at: '2026-09-15T19:26:56+02:00' }), now))).toBe('данные от 15 сент')
    expect(facilityDataNote(row({ snapshot_anomaly: 'truncated' }), now)).toBe('последний снимок отложен как аномальный')
    expect(facilityDataNote(row({ source_key: null, last_snapshot_at: null }), now)).toBe('только ручные наблюдения')
  })
})

describe('trends', () => {
  it('trims empty leading buckets and compares with the value a week earlier', () => {
    const ts = [day(1), day(2), day(3), day(4), day(5), day(6), day(7), day(8), day(9), day(10)]
    const trend = trendFromValues([null, null, 6, 5, 4, null, 3, 4, 2, 1], ts, 'units')
    expect(trend.values).toEqual([6, 5, 4, null, 3, 4, 2, 1])
    expect(trend.since).toBe(day(3))
    expect(trend.latest).toBe(1)
    // 10 Sep − 7 days = 3 Sep (value 6)
    expect(trend.delta).toBe(-5)
    expect(trend.deltaWindow).toBe('7d')
    expect(trend.enough).toBe(true)
    expect(trendWindowLabel(trend)).toBe('за 7 дн')
  })

  it('uses the first value when the history is shorter than a week', () => {
    const hours = ['2026-09-17T14:00:00+02:00', '2026-09-17T20:00:00+02:00', '2026-09-18T08:00:00+02:00']
    const trend = trendFromValues([4, 6, 7], hours, 'listings')
    expect(trend.delta).toBe(3)
    expect(trend.deltaWindow).toBe('range')
    expect(plain(trendWindowLabel(trend, new Date('2026-09-18T09:00:00+02:00')))).toBe('с 17 сент')
  })

  it('reports sparse history', () => {
    const trend = trendFromValues([3, 4], ['2026-09-17T14:00:00+02:00', '2026-09-17T15:00:00+02:00'], 'units')
    expect(trend.enough).toBe(false)
    expect(trend.delta).toBe(1)
    expect(trendFromValues([null, null], [day(1), day(2)], 'units')).toMatchObject({ values: [], latest: null, enough: false })
  })

  it('picks unit counts when a facility publishes them, else free listings', () => {
    const units = districtTrend(
      {
        points: [
          point(day(1), { units_available_sum: 3, listings_available: 5, facilities_reporting: 2, facilities_with_units: 1 }),
          point(day(2), { units_available_sum: 2, listings_available: 4, facilities_reporting: 2, facilities_with_units: 1 }),
        ],
      },
      true,
    )
    expect(units.metric).toBe('units')
    expect(units.values).toEqual([3, 2])

    const listings = districtTrend(
      {
        points: [
          point(day(1), {}),
          point(day(2), { listings_available: 4, facilities_reporting: 1 }),
          point(day(3), { listings_available: 7, facilities_reporting: 1 }),
        ],
      },
      true,
    )
    expect(listings.metric).toBe('listings')
    expect(listings.values).toEqual([4, 7])

    expect(districtTrend({ points: [point(day(1), { listings_available: 0, facilities_reporting: 2 })] }, false).metric).toBeNull()
  })

  it('sums free units over districts per bucket', () => {
    const ts = {
      bucket_starts: [day(1), day(2), day(3)],
      districts: [
        { points: [point(day(1), {}), point(day(2), { units_available_sum: 4 }), point(day(3), { units_available_sum: 2 })] },
        { points: [point(day(1), {}), point(day(2), { units_available_sum: 1 }), point(day(3), {})] },
      ],
    } as unknown as DistrictsTimeseries
    expect(totalUnitsTrend(ts).values).toEqual([5, 2])
  })

  it('asks for hourly buckets while the history is young', () => {
    const now = new Date('2026-09-18T10:00:00+02:00')
    expect(trendQueryParams('2026-09-17T14:28:07.589609+02:00', now)).toEqual({ bucket: 'hour', from: '2026-09-17T14:00' })
    expect(trendQueryParams('2026-08-18T18:02:25+02:00', now)).toEqual({ bucket: 'day' })
    expect(trendQueryParams(null, now)).toEqual({ bucket: 'day' })
  })
})

describe('priceHeadline', () => {
  const summary: Pick<AnalyticsSummary, 'avg_price_per_m2' | 'avg_price_per_m2_all'> = {
    avg_price_per_m2: [
      { district_key: 'districts_1', category: 'container', avg_price_per_m2_nok: 166.8, listings: 2 },
      { district_key: 'districts_1', category: 'indoor_heated', avg_price_per_m2_nok: 284, listings: 31 },
      { district_key: 'district_two', category: 'indoor_heated', avg_price_per_m2_nok: 306.6, listings: 39 },
    ],
    avg_price_per_m2_all: [
      { district_key: null, category: 'container', avg_price_per_m2_nok: 157.9, listings: 90 },
      { district_key: null, category: 'indoor_heated', avg_price_per_m2_nok: 296.6, listings: 70 },
    ],
  }

  it('prefers indoor heated units and lists districts by name', () => {
    const h = priceHeadline(summary, { districts_1: 'districts_1' })!
    expect(h).toMatchObject({ category: 'indoor_heated', value: 296.6, listings: 70 })
    expect(h.byDistrict).toEqual([
      { key: 'districts_1', name: 'districts_1', value: 284, listings: 31 },
      { key: 'district_two', name: 'districts_2', value: 306.6, listings: 39 },
    ])
  })

  it('falls back to the largest category, or null without prices', () => {
    const noHeated = { ...summary, avg_price_per_m2_all: summary.avg_price_per_m2_all.slice(0, 1) }
    expect(priceHeadline(noHeated)?.category).toBe('container')
    expect(priceHeadline({ avg_price_per_m2: [], avg_price_per_m2_all: [] })).toBeNull()
  })
})

describe('eventsBalance', () => {
  it('reads freed vs rented units', () => {
    expect(eventsBalance(0, 0)).toBe('Свободные места не менялись')
    expect(eventsBalance(35, 34)).toBe('Сдают примерно столько же, сколько освобождается')
    expect(eventsBalance(10, 20)).toBe('Сдают быстрее, чем освобождается')
    expect(eventsBalance(0, 3)).toBe('Сдают быстрее, чем освобождается')
    expect(eventsBalance(9, 4)).toBe('Освобождается больше, чем сдают')
    expect(eventsBalance(1, 2)).toBe('Сдают примерно столько же, сколько освобождается')
  })
})

describe('events feed', () => {
  it('keeps the count change when a type sells out in the same run', () => {
    const events = [
      event({ id: 3, type: 'count_changed', old_value: { available_count: 1 }, new_value: { available_count: 0, delta: -1 } }),
      event({ id: 2, type: 'became_unavailable' }),
      event({ id: 1, type: 'became_available', listing_id: 12 }),
      event({ id: 0, type: 'became_unavailable', run_id: 6 }),
    ]
    expect(collapseEventPairs(events).map((e) => e.id)).toEqual([3, 1, 0])
  })

  it('groups by Oslo day with human headings', () => {
    const now = new Date('2026-09-17T18:00:00+02:00')
    const groups = groupEventsByDay(
      [
        event({ id: 4, detected_at: '2026-09-17T16:16:50+02:00' }),
        event({ id: 3, detected_at: '2026-09-17T00:10:00+02:00' }),
        // 23:30 UTC on the 15th is already the 16th in Oslo
        event({ id: 2, detected_at: '2026-09-15T23:30:00Z' }),
        event({ id: 1, detected_at: '2026-09-14T12:00:00+02:00' }),
      ],
      now,
    )
    expect(groups.map((g) => [g.heading, g.events.map((e) => e.id)])).toEqual([
      ['Сегодня', [4, 3]],
      ['Вчера', [2]],
      ['Понедельник, 14 сентября', [1]],
    ])
  })
})
