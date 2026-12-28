import { describe, expect, it } from 'vitest'

import { isoToRu, ruToIso } from './date-input'

describe('date-input', () => {
  it('renders ISO dates in the Russian order', () => {
    expect(isoToRu('2026-09-17')).toBe('17.09.2026')
    expect(isoToRu('')).toBe('')
    expect(isoToRu(null)).toBe('')
  })

  it('parses ДД.ММ.ГГГГ back to ISO and rejects impossible dates', () => {
    expect(ruToIso('17.09.2026')).toBe('2026-09-17')
    expect(ruToIso('1.9.2026')).toBe('2026-09-01')
    expect(ruToIso('31.02.2026')).toBeNull()
    expect(ruToIso('17.13.2026')).toBeNull()
    expect(ruToIso('17.09')).toBeNull()
    expect(ruToIso('')).toBeNull()
  })
})
