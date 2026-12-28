import { describe, expect, it } from 'vitest'

import {
  EMPTY,
  formatCompact,
  formatCount,
  formatDate,
  formatDateLong,
  formatDateTime,
  formatDayHeading,
  formatDayMonth,
  formatDelta,
  formatHours,
  formatInt,
  formatIntervalMinutes,
  formatM2,
  formatNok,
  formatNokPerM2,
  formatPercent,
  formatRelative,
  formatTime,
  osloDateKey,
  pluralRu,
} from './format'

// Built from char codes so the expectations are unambiguous in the source.
const NB = String.fromCharCode(0xa0)
const MINUS = String.fromCharCode(0x2212)

describe('numbers', () => {
  it('formats NOK with non-breaking group separator and unit', () => {
    expect(formatNok(1390)).toBe(`1${NB}390${NB}kr`)
    expect(formatNok(12345.6)).toBe(`12${NB}346${NB}kr`)
    expect(formatNok(490)).toBe(`490${NB}kr`)
  })

  it('formats m² with a decimal comma', () => {
    expect(formatM2(4.5)).toBe(`4,5${NB}м²`)
    expect(formatM2(6)).toBe(`6${NB}м²`)
    expect(formatM2(13.85)).toBe(`13,9${NB}м²`)
  })

  it('formats price per m², integers and compact ticks', () => {
    expect(formatNokPerM2(214.6)).toBe(`215${NB}kr/м²`)
    expect(formatInt(1234567)).toBe(`1${NB}234${NB}567`)
    expect(formatCompact(1390)).toBe(`1${NB}390`)
    expect(formatCompact(25_000)).toBe(`25${NB}тыс.`)
  })

  it('formats percents and deltas with a real minus sign', () => {
    expect(formatPercent(0.7, { signed: true })).toBe(`+0,7${NB}%`)
    expect(formatPercent(-2.5)).toBe(`${MINUS}2,5${NB}%`)
    expect(formatPercent(0.25, { ratio: true })).toBe(`25${NB}%`)
    expect(formatDelta(2)).toBe('+2')
    expect(formatDelta(-3)).toBe(`${MINUS}3`)
    expect(formatDelta(0)).toBe('0')
  })

  it('renders missing values as a dash', () => {
    expect(formatNok(null)).toBe(EMPTY)
    expect(formatM2(undefined)).toBe(EMPTY)
    expect(formatPercent(Number.NaN)).toBe(EMPTY)
  })

  it('pluralizes Russian nouns', () => {
    const forms = ['бокс', 'бокса', 'боксов'] as const
    expect(pluralRu(1, forms)).toBe('бокс')
    expect(pluralRu(3, forms)).toBe('бокса')
    expect(pluralRu(5, forms)).toBe('боксов')
    expect(pluralRu(11, forms)).toBe('боксов')
    expect(pluralRu(21, forms)).toBe('бокс')
    expect(pluralRu(112, forms)).toBe('боксов')
    expect(formatCount(22, forms)).toBe(`22${NB}бокса`)
  })

  it('formats durations', () => {
    expect(formatHours(48)).toBe(`48${NB}ч`)
    expect(formatHours(0.5)).toBe(`30${NB}мин`)
    expect(formatIntervalMinutes(30)).toBe(`30${NB}мин`)
    expect(formatIntervalMinutes(120)).toBe(`2${NB}ч`)
    expect(formatIntervalMinutes(10080)).toBe(`7${NB}дн`)
  })
})

describe('dates in UTC', () => {
  const now = new Date('2026-09-17T15:00:00+02:00')

  it('renders API timestamps in Oslo time regardless of the input offset', () => {
    expect(formatTime('2026-09-17T12:28:00Z')).toBe('14:28')
    expect(formatDateTime('2026-09-17T14:28:07.589609+02:00', now)).toBe(`17${NB}сент, 14:28`)
    // winter time (+01:00)
    expect(formatTime('2026-12-01T08:00:00Z')).toBe('09:00')
  })

  it('adds the year only for other years', () => {
    expect(formatDate('2026-09-17', now)).toBe(`17${NB}сент`)
    expect(formatDate('2025-03-02', now)).toBe(`2${NB}мар 2025`)
    expect(formatDateLong('2026-09-17')).toBe('17 сентября 2026')
    expect(formatDayMonth('2026-09-17T14:28:00+02:00')).toBe('17 сентября')
  })

  it('keeps calendar dates on their day and groups by Oslo day', () => {
    expect(osloDateKey('2026-09-17')).toBe('2026-09-17')
    // 23:30 UTC on the 17th is already the 18th in Oslo
    expect(osloDateKey('2026-09-17T23:30:00Z')).toBe('2026-09-18')
  })

  it('formats relative time in the past and future', () => {
    expect(formatRelative(new Date(now.getTime() - 20_000), now)).toBe('только что')
    expect(formatRelative(new Date(now.getTime() - 12 * 60_000), now)).toBe(`12${NB}мин назад`)
    expect(formatRelative(new Date(now.getTime() - 3 * 3_600_000), now)).toBe(`3${NB}ч назад`)
    expect(formatRelative('2026-09-16T14:28:00+02:00', now)).toBe('вчера, 14:28')
    expect(formatRelative('2026-09-10T09:05:00+02:00', now)).toBe(`10${NB}сент, 09:05`)
    expect(formatRelative(new Date(now.getTime() + 5 * 60_000), now)).toBe(`через 5${NB}мин`)
    expect(formatRelative('2026-09-18T06:00:00+02:00', now)).toBe('завтра, 06:00')
    expect(formatRelative(null, now)).toBe(EMPTY)
  })

  it('builds day headings for timelines', () => {
    expect(formatDayHeading('2026-09-17T08:00:00+02:00', now)).toBe('Сегодня')
    expect(formatDayHeading('2026-09-16T08:00:00+02:00', now)).toBe('Вчера')
    expect(formatDayHeading('2026-09-14T08:00:00+02:00', now)).toBe('Понедельник, 14 сентября')
    expect(formatDayHeading('2026-08-03T08:00:00+02:00', now)).toBe('3 августа')
  })
})
