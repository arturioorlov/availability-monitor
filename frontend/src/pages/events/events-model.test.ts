import { describe, expect, it } from 'vitest'

import type { EventType, Overview, StorageEvent } from '@/api/types'

import {
  buildEventsParams,
  buildFacilityCatalog,
  buildTimeline,
  countActiveFilters,
  EMPTY_EVENT_FILTERS,
  onlyBaselineEvents,
  parseEventFilters,
  pruneFacilitiesForDistricts,
  writeEventFilters,
  type TimelineBaselineItem,
  type TimelineEventItem,
} from './events-model'

let seq = 0
function ev(partial: Partial<StorageEvent> & { type: EventType; detected_at: string }): StorageEvent {
  seq += 1
  return {
    id: seq,
    run_id: 1,
    severity: 'major',
    message: 'technical',
    old_value: null,
    new_value: null,
    facility_key: 'facilities_2',
    facility_name: 'facilities_2',
    district_key: 'districts_1',
    listing_id: 10,
    listing_external_id: '130',
    listing_name: 'Large 6 m2 #130',
    ...partial,
  }
}

const overview: Overview = {
  generated_at: '2026-09-17T15:00:00+02:00',
  districts: [
    {
      key: 'district_two',
      name_ru: 'districts_2',
      sort_order: 2,
      facilities: [
        { key: 'operators_6', name: 'operators_6', active: true } as Overview['districts'][number]['facilities'][number],
      ],
    },
    {
      key: 'districts_1',
      name_ru: 'districts_1',
      sort_order: 1,
      facilities: [
        { key: 'facilities_2', name: 'facilities_2', active: true },
        { key: 'facilities_1', name: 'facilities_1', active: true },
      ] as Overview['districts'][number]['facilities'],
    },
  ],
}
const catalog = buildFacilityCatalog(overview)

describe('URL filters', () => {
  it('parses, validates and normalises order', () => {
    const f = parseEventFilters(
      new URLSearchParams('district=district_two&group=promos&group=bogus&group=availability&severity=major&facility=x&facility=x'),
    )
    expect(f).toEqual({ districts: ['district_two'], facilities: ['x'], groups: ['availability', 'promos'], severity: 'major' })
    expect(parseEventFilters(new URLSearchParams('severity=nope')).severity).toBe('all')
  })

  it('writes several fields in one step and keeps unrelated params', () => {
    const next = writeEventFilters(new URLSearchParams('district=district_two&facility=a&keep=1&severity=major'), {
      districts: ['districts_1', 'districts_3'],
      facilities: [],
      severity: 'all',
    })
    expect(next.getAll('district')).toEqual(['districts_1', 'districts_3'])
    expect(next.has('facility')).toBe(false)
    expect(next.has('severity')).toBe(false)
    expect(next.get('keep')).toBe('1')
    expect(writeEventFilters(next, EMPTY_EVENT_FILTERS).toString()).toBe('keep=1')
  })

  it('counts active filters', () => {
    expect(countActiveFilters(EMPTY_EVENT_FILTERS)).toBe(0)
    expect(countActiveFilters({ districts: ['district_two', 'districts_1'], facilities: [], groups: ['prices'], severity: 'major' })).toBe(3)
  })
})

describe('buildEventsParams', () => {
  it('omits empty filters', () => {
    expect(buildEventsParams(EMPTY_EVENT_FILTERS, catalog)).toEqual({})
  })

  it('maps groups to event types and severity choices to lists', () => {
    const params = buildEventsParams({ ...EMPTY_EVENT_FILTERS, groups: ['prices', 'promos'], severity: 'notable' }, catalog)
    expect(params.type).toEqual(['price_changed', 'promo_started', 'promo_ended', 'promo_changed'])
    expect(params.severity).toEqual(['major', 'minor'])
  })

  it('sends no type filter when every group is selected', () => {
    const params = buildEventsParams(
      { ...EMPTY_EVENT_FILTERS, groups: ['availability', 'prices', 'promos', 'catalog', 'service'] },
      catalog,
    )
    expect(params.type).toBeUndefined()
  })

  it('drops unknown keys (the API answers 404) and facilities outside the selected districts', () => {
    const params = buildEventsParams(
      { ...EMPTY_EVENT_FILTERS, districts: ['districts_1', 'atlantis'], facilities: ['facilities_2', 'operators_6', 'gone'] },
      catalog,
    )
    expect(params.district).toEqual(['districts_1'])
    expect(params.facility).toEqual(['facilities_2'])
  })

  it('passes keys through while the catalogue is still loading', () => {
    const params = buildEventsParams({ ...EMPTY_EVENT_FILTERS, facilities: ['gone'] }, null)
    expect(params.facility).toEqual(['gone'])
  })

  it('prunes facility selection when districts change', () => {
    expect(pruneFacilitiesForDistricts(['facilities_2', 'operators_6'], ['district_two'], catalog)).toEqual(['operators_6'])
    expect(pruneFacilitiesForDistricts(['facilities_2'], [], catalog)).toEqual(['facilities_2'])
  })

  it('orders the catalogue by district sort order', () => {
    expect(catalog?.districts.map((d) => d.key)).toEqual(['districts_1', 'district_two'])
    expect(catalog?.facilities.map((f) => f.key)).toEqual(['facilities_1', 'facilities_2', 'operators_6'])
  })
})

describe('buildTimeline', () => {
  it('groups by Oslo calendar day, not UTC day', () => {
    const days = buildTimeline([
      // 00:30 Oslo on 18 Sep is still 17 Sep in UTC
      ev({ type: 'became_available', detected_at: '2026-09-18T00:30:00+02:00' }),
      ev({ type: 'became_unavailable', detected_at: '2026-09-17T23:50:00+02:00' }),
    ])
    expect(days.map((d) => d.key)).toEqual(['2026-09-18', '2026-09-17'])
    expect(days[0].freed).toBe(1)
    expect(days[1].taken).toBe(1)
  })

  it('counts demand direction and drops duplicate events from shifted pages', () => {
    const a = ev({ type: 'became_available', detected_at: '2026-09-17T14:00:00+02:00', run_id: 3 })
    const b = ev({
      type: 'count_changed',
      run_id: 2,
      detected_at: '2026-09-17T13:00:00+02:00',
      old_value: { available_count: 3 },
      new_value: { available_count: 1, delta: -2 },
    })
    const c = ev({ type: 'price_changed', detected_at: '2026-09-17T12:00:00+02:00', old_value: { price_nok: 1419 }, new_value: { price_nok: 1429 } })
    const [day] = buildTimeline([a, b, b, c])
    expect(day.total).toBe(3)
    expect(day.freed).toBe(1)
    expect(day.taken).toBe(1)
    const texts = day.items.map((i) => (i as TimelineEventItem).description.text)
    expect(texts[2]).toMatch(/^Цена .*1\s419 →\s1\s429\skr/)
  })

  it('shows a count_changed + became_* pair of one run as the count change only', () => {
    const count = ev({
      type: 'count_changed',
      run_id: 40,
      detected_at: '2026-09-17T06:09:00+02:00',
      old_value: { available_count: 1 },
      new_value: { available_count: 0, delta: -1 },
    })
    const became = ev({ type: 'became_unavailable', run_id: 40, detected_at: '2026-09-17T06:09:00+02:00' })
    const [day] = buildTimeline([count, became])
    expect(day.items.map((i) => (i as TimelineEventItem).event.type)).toEqual(['count_changed'])
    expect([day.total, day.freed, day.taken]).toEqual([1, 0, 1])
  })

  it('collapses 2+ baseline events of a day into one row at the first baseline position', () => {
    const events = [
      ev({ type: 'became_available', detected_at: '2026-09-17T15:00:00+02:00' }),
      ev({ type: 'baseline', detected_at: '2026-09-17T14:29:33+02:00', facility_key: 'sample_annex', listing_id: null, new_value: { listings: 3, available: 0 } }),
      ev({ type: 'promo_started', detected_at: '2026-09-17T14:29:00+02:00', new_value: { promo_text: '50% RABATT I 2 MÅNEDER' } }),
      ev({ type: 'baseline', detected_at: '2026-09-17T14:28:07+02:00', facility_key: 'facilities_3', listing_id: null, new_value: { listings: 5, available: 5 } }),
    ]
    const [day] = buildTimeline(events)
    expect(day.items.map((i) => i.kind)).toEqual(['event', 'baseline', 'event'])
    const group = day.items[1] as TimelineBaselineItem
    expect(group.facilities).toBe(2)
    expect(group.listings).toBe(8)
    expect(group.available).toBe(5)
    expect(group.latestAt).toBe('2026-09-17T14:29:33+02:00')
    expect(day.total).toBe(4)
  })

  it('keeps a single baseline as a normal row and can skip collapsing', () => {
    const one = buildTimeline([ev({ type: 'baseline', detected_at: '2026-09-17T14:00:00+02:00', new_value: { listings: 3, available: 0 } })])
    expect(one[0].items[0].kind).toBe('event')
    const many = [
      ev({ type: 'baseline', detected_at: '2026-09-17T14:00:00+02:00' }),
      ev({ type: 'baseline', detected_at: '2026-09-17T13:00:00+02:00' }),
    ]
    expect(buildTimeline(many, { collapseBaseline: false })[0].items).toHaveLength(2)
    expect((buildTimeline(many)[0].items[0] as TimelineBaselineItem).listings).toBeNull()
  })

  it('detects a baseline-only history', () => {
    expect(onlyBaselineEvents([])).toBe(false)
    expect(onlyBaselineEvents([ev({ type: 'baseline', detected_at: '2026-09-17T14:00:00+02:00' })])).toBe(true)
    expect(
      onlyBaselineEvents([
        ev({ type: 'baseline', detected_at: '2026-09-17T14:00:00+02:00' }),
        ev({ type: 'price_changed', detected_at: '2026-09-17T14:00:00+02:00' }),
      ]),
    ).toBe(false)
  })
})
