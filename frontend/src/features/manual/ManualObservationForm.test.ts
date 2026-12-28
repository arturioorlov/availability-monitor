import { describe, expect, it } from 'vitest'

import { initialManualDraft, parseDecimal, validateManualDraft, type ManualDraft } from './ManualObservationForm'

const today = '2026-09-17'

function draft(patch: Partial<ManualDraft> = {}): ManualDraft {
  return { ...initialManualDraft('facilities_2'), observed_on: today, summary: 'Свободных 6 м² нет', ...patch }
}

describe('parseDecimal', () => {
  it('accepts Russian decimal commas and spaces', () => {
    expect(parseDecimal('4,5')).toBe(4.5)
    expect(parseDecimal('1 390')).toBe(1390)
    expect(parseDecimal('')).toBeNull()
    expect(Number.isNaN(parseDecimal('abc'))).toBe(true)
  })
})

describe('validateManualDraft', () => {
  it('builds a clean payload', () => {
    const d = draft({
      method: 'visit',
      availability_text: '  ',
      prices: [
        { id: 1, size: '6', price: '1 429', note: '' },
        { id: 2, size: '', price: '', note: '' },
      ],
      capacity_units: '120',
      capacity_m2: '850,5',
    })
    const { errors, payload } = validateManualDraft(d, today)
    expect(errors).toEqual({})
    expect(payload).toEqual({
      facility_key: 'facilities_2',
      observed_on: today,
      method: 'visit',
      summary: 'Свободных 6 м² нет',
      availability_text: null,
      prices: [{ size_m2: 6, price_nok: 1429, note: null }],
      capacity_units: 120,
      capacity_m2: 850.5,
      notes: null,
    })
  })

  it('requires facility and summary and rejects future dates', () => {
    const { errors, payload } = validateManualDraft(draft({ facility_key: '', summary: ' ', observed_on: '2026-09-18' }), today)
    expect(payload).toBeNull()
    expect(errors.facility_key).toBeTruthy()
    expect(errors.summary).toBeTruthy()
    expect(errors.observed_on).toBe('Дата не может быть в будущем')
  })

  it('flags invalid price rows and capacities', () => {
    const { errors } = validateManualDraft(
      draft({
        prices: [
          { id: 7, size: '-1', price: '900', note: '' },
          { id: 8, size: '5', price: '', note: '' },
        ],
        capacity_units: '2,5',
      }),
      today,
    )
    expect(errors.priceRows?.[7]).toBeTruthy()
    expect(errors.priceRows?.[8]).toBe('Укажите цену')
    expect(errors.capacity_units).toBeTruthy()
  })
})
