import { describe, expect, it } from 'vitest'

import { observationStepPoints } from './step-gaps'

const obs = (observed_at: string, price_nok = 789, status = 'available') => ({
  observed_at,
  price_nok,
  promo_price_nok: null,
  status,
})

describe('observationStepPoints', () => {
  const now = new Date('2026-09-17T16:00:00+02:00')

  it('keeps a regular history as is (quiet-hour pauses are not gaps)', () => {
    const points = observationStepPoints(
      [obs('2026-09-16T20:00:00+02:00'), obs('2026-09-16T22:00:00+02:00'), obs('2026-09-17T06:00:00+02:00'), obs('2026-09-17T08:00:00+02:00'), obs('2026-09-17T14:00:00+02:00')],
      { now },
    )
    expect(points).toHaveLength(5)
    expect(points.every((p) => p.status === 'available')).toBe(true)
  })

  it('marks the days a listing was off the site, and a trailing absence', () => {
    const points = observationStepPoints(
      [
        obs('2026-08-18T18:00:00+02:00', 779),
        obs('2026-08-18T21:00:00+02:00', 779),
        obs('2026-08-19T06:00:00+02:00', 779),
        obs('2026-09-05T09:00:00+02:00', 789),
        obs('2026-09-05T12:00:00+02:00', 789),
        obs('2026-09-05T15:00:00+02:00', 789),
      ],
      { now },
    )
    const gaps = points.filter((p) => p.value === null)
    expect(gaps).toHaveLength(2)
    expect(gaps.every((p) => p.status === 'unknown' && p.secondary === null)).toBe(true)
    // first gap starts one typical interval (3 h) after the last sighting on 19 Aug
    expect(new Date(gaps[0].t as number).toISOString()).toBe('2026-08-19T07:00:00.000Z')
    expect(points.map((p) => p.value)).toEqual([779, 779, 779, null, 789, 789, 789, null])
  })

  it('returns an empty list for no observations', () => {
    expect(observationStepPoints([], { now })).toEqual([])
  })
})
