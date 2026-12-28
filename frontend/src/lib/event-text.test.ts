import { describe, expect, it } from 'vitest'

import type { EventType, StorageEvent } from '@/api/types'

import { describeEvent, displayListingName, listingLabel, parseSizeFromName, parseUnitCode } from './event-text'
import { EVENT_TYPE_GROUP, eventTypesOfGroup } from './i18n'

const NB = String.fromCharCode(0xa0)

function ev(partial: Partial<StorageEvent> & { type: EventType }): StorageEvent {
  return {
    id: 1,
    detected_at: '2026-09-17T14:28:07+02:00',
    run_id: 1,
    severity: 'major',
    message: 'technical',
    old_value: null,
    new_value: null,
    facility_key: 'facilities_2',
    facility_name: 'operators_2 districts_1',
    district_key: 'districts_1',
    listing_id: 10,
    listing_external_id: '130',
    listing_name: null,
    ...partial,
  }
}

describe('displayListingName', () => {
  it('drops the raw size suffix the «Размер» column already shows', () => {
    expect(displayListingName('Bod B-11 1,3 m2 / 4,6 m3')).toBe('Bod B-11')
    expect(displayListingName('Large 6 m2 #130')).toBe('Large #130')
    expect(displayListingName('Small 2.5 m2 #328')).toBe('Small #328')
    expect(displayListingName('Container 13.8 m2 #C05')).toBe('Container #C05')
  })

  // The old `\b` tail could not match after «²»/«³», so these fell through untouched and the size
  // was printed twice — once in raw Latin — next to the «Размер» column.
  it('strips a superscript size prefix and the separator it leaves behind', () => {
    expect(displayListingName('13,9 m² · Lagercontainer, Utemperert')).toBe('Lagercontainer, Utemperert')
    expect(displayListingName('1 m² · Locker')).toBe('Locker')
    expect(displayListingName('10.0 m2 - districts_1')).toBe('districts_1')
  })

  it('keeps the name when the size IS the identity', () => {
    expect(displayListingName('Liten (1.0m²)')).toBe('Liten (1.0m²)')
    expect(displayListingName('Liten - 2 m²')).toBe('Liten - 2 m²')
    expect(displayListingName('Ekstra stor - 10m²')).toBe('Ekstra stor - 10m²')
    expect(displayListingName('Lagerbod på 5 m2')).toBe('Lagerbod på 5 m2')
  })

  it('keeps the raw name when stripping would leave nothing', () => {
    expect(displayListingName('8.0 m2')).toBe('8.0 m2')
    expect(displayListingName('2,5 m²')).toBe('2,5 m²')
    expect(displayListingName('Container 20 fot')).toBe('Container 20 fot')
    expect(displayListingName(null)).toBe('')
  })
})

describe('listing labels', () => {
  it('parses sizes and unit codes from Norwegian listing names', () => {
    expect(parseSizeFromName('Large 6 m2 #130')).toBe(6)
    expect(parseSizeFromName('Liten (1.5m²)')).toBe(1.5)
    expect(parseSizeFromName('Bod B-11 1,3 m2 / 4,6 m3')).toBe(1.3)
    expect(parseSizeFromName('Garasje')).toBeNull()
    expect(parseUnitCode('Unit #328 2.5 m2')).toBe('#328')
    expect(parseUnitCode('Bod B-11 1,3 m2')).toBe('B-11')
  })

  it('builds short labels', () => {
    expect(listingLabel('Unit #328 2.5 m2')).toBe(`#328 2,5${NB}м²`)
    expect(listingLabel('Stor bod', 6)).toBe(`6${NB}м²`)
    expect(listingLabel('Garasje')).toBe('Garasje')
    expect(listingLabel(null)).toBeNull()
  })
})

describe('describeEvent (spec §4 examples)', () => {
  it('became_available → "Освободился бокс 6 м² — facility"', () => {
    const d = describeEvent(ev({ type: 'became_available', listing_name: 'Large 6 m2' }))
    expect(d.text).toBe(`Освободился бокс 6${NB}м²`)
    expect(d.sentence).toBe(`Освободился бокс 6${NB}м² — operators_2 districts_1`)
    expect(d.direction).toBe('freed')
    expect(d.tone).toBe('available')
    expect(d.group).toBe('availability')
  })

  it('listing_gone_confirmed in an incomplete catalogue → "Сдан (нет 48 ч): #328 2,5 м²"', () => {
    const d = describeEvent(
      ev({
        type: 'listing_gone_confirmed',
        listing_name: 'Unit #328 2.5 m2',
        new_value: { hours_absent: 48, complete_catalog: false },
      }),
    )
    expect(d.text).toBe(`Сдан (нет 48${NB}ч): #328 2,5${NB}м²`)
    expect(d.direction).toBe('taken')
    expect(d.group).toBe('catalog')
  })

  it('listing_gone_confirmed in a complete catalogue is a catalogue change, not a rental', () => {
    const d = describeEvent(
      ev({ type: 'listing_gone_confirmed', listing_name: 'Unit #328 2.5 m2', new_value: { hours_absent: 72, complete_catalog: true } }),
    )
    expect(d.text.startsWith('Убран из каталога')).toBe(true)
    expect(d.direction).toBeNull()
  })

  it('price_changed → "Цена 1 419 → 1 429 kr (+0,7 %)"', () => {
    const d = describeEvent(
      ev({ type: 'price_changed', old_value: { price_nok: 1419 }, new_value: { price_nok: 1429, delta: 10, pct: 0.7 } }),
    )
    expect(d.text).toBe(`Цена 1${NB}419 →${NB}1${NB}429${NB}kr (+0,7${NB}%)`)
    expect(d.group).toBe('prices')
  })

  it('price_changed computes the percent when the payload lacks it', () => {
    const d = describeEvent(ev({ type: 'price_changed', old_value: { price_nok: 1000 }, new_value: { price_nok: 950 } }))
    expect(d.text).toContain(`${String.fromCharCode(0x2212)}5${NB}%`)
  })

  it('promo_started → "Началась акция: 50% RABATT I 2 MÅNEDER"', () => {
    const d = describeEvent(ev({ type: 'promo_started', new_value: { promo_text: '50% RABATT I 2 MÅNEDER' } }))
    expect(d.text).toBe('Началась акция: 50% RABATT I 2 MÅNEDER')
    expect(d.group).toBe('promos')
  })

  it('count_changed reads as freed / taken', () => {
    const up = describeEvent(ev({ type: 'count_changed', old_value: { available_count: 0 }, new_value: { available_count: 2, delta: 2 } }))
    expect(up.text).toBe(`Освободились боксы: 0 →${NB}2`)
    expect(up.direction).toBe('freed')
    const down = describeEvent(ev({ type: 'count_changed', old_value: { available_count: 3 }, new_value: { available_count: 1, delta: -2 } }))
    expect(down.text).toContain(`3 →${NB}1`)
    expect(down.direction).toBe('taken')
  })

  it('status_changed uses Russian status labels', () => {
    const d = describeEvent(ev({ type: 'status_changed', old_value: { status: 'available' }, new_value: { status: 'waitlist' } }))
    expect(d.text).toBe('Статус: Свободно → Лист ожидания')
    expect(d.direction).toBe('taken')
  })

  it('baseline uses the listing count (available is a number here)', () => {
    const d = describeEvent(ev({ type: 'baseline', listing_id: null, new_value: { listings: 13, available: 7, complete_catalog: false } }))
    expect(d.text).toBe('Начало наблюдения: 13 поз., свободно 7')
    expect(d.group).toBe('service')
  })

  it('never throws on unexpected payloads or unknown types', () => {
    expect(() => describeEvent(ev({ type: 'capacity_changed', old_value: null, new_value: null }))).not.toThrow()
    const d = describeEvent(ev({ type: 'something_new' as EventType, listing_name: 'X' }))
    expect(d.text).toContain('something_new')
    expect(d.group).toBe('service')
  })
})

describe('event groups', () => {
  it('covers every event type and splits into the five filter groups', () => {
    expect(Object.keys(EVENT_TYPE_GROUP)).toHaveLength(15)
    expect(eventTypesOfGroup('prices')).toEqual(['price_changed'])
    expect(eventTypesOfGroup('promos')).toHaveLength(3)
    expect(eventTypesOfGroup('service')).toEqual(['baseline'])
  })
})
