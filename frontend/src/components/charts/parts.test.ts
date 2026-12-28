import { describe, expect, it } from 'vitest'

import { niceCeil, niceScale, tightScale, timeTicks } from './parts'

describe('tightScale', () => {
  it('keeps round ticks but stops the domain just past the data', () => {
    // niceScale has to END on a tick, so 0…4 100 becomes 0…5 000 and the top fifth of a scatter is
    // empty with an unused gridline. tightScale keeps the ticks and drops the dead band.
    const s = tightScale(0, 4100, { zeroBased: true, count: 5 })
    expect(s.domain[0]).toBe(0)
    expect(s.domain[1]).toBeGreaterThan(4100)
    expect(s.domain[1]).toBeLessThan(4400)
    expect(s.ticks.every((t) => t <= s.domain[1])).toBe(true)
    expect(s.ticks).toContain(4000)
    expect(s.ticks).not.toContain(5000)
  })

  it('falls back to the nice scale when the range is degenerate', () => {
    expect(tightScale(5, 5).ticks.length).toBeGreaterThan(1)
  })
})

describe('niceScale', () => {
  it('rounds price domains to clean steps', () => {
    const s = niceScale(990, 1429, { count: 4 })
    expect(s.domain).toEqual([900, 1500])
    expect(s.ticks).toEqual([900, 1000, 1100, 1200, 1300, 1400, 1500])
  })

  it('handles flat series and zero-based counts', () => {
    const flat = niceScale(1390, 1390)
    expect(flat.domain[0]).toBeLessThan(1390)
    expect(flat.domain[1]).toBeGreaterThan(1390)
    expect(niceScale(3, 17, { zeroBased: true }).domain[0]).toBe(0)
  })

  it('keeps the padding above the data small instead of overshooting a whole step', () => {
    // 0…4 200 kr used to round up to 6 000 (40% dead ink)
    const prices = niceScale(0, 4200, { zeroBased: true })
    expect(prices.domain[1]).toBeLessThanOrEqual(5000)
    expect(prices.domain[1]).toBeGreaterThanOrEqual(4200)
  })

  it('uses integer steps for counts', () => {
    const counts = niceScale(0, 9, { zeroBased: true, integer: true })
    expect(counts.domain).toEqual([0, 10])
    expect(counts.ticks.every(Number.isInteger)).toBe(true)
    expect(niceCeil(9, true)).toBe(10)
  })
})

describe('timeTicks', () => {
  it('uses Oslo midnights for multi-day spans and hours for short spans', () => {
    const start = Date.parse('2026-09-01T10:00:00+02:00')
    const end = Date.parse('2026-09-17T10:00:00+02:00')
    const days = timeTicks(start, end)
    expect(days.showTime).toBe(false)
    expect(days.ticks.length).toBeGreaterThan(1)
    expect(days.ticks.length).toBeLessThanOrEqual(7)
    // every tick is 00:00 in Oslo
    for (const t of days.ticks) {
      expect(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Oslo', hour: '2-digit', minute: '2-digit' }).format(t)).toBe('00:00')
    }
    const hours = timeTicks(start, start + 10 * 3_600_000)
    expect(hours.showTime).toBe(true)
  })
})
