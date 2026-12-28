/**
 * Timeline helpers for the facility page: grouping by Oslo calendar day, event direction counts for
 * the 7-day KPI, and defensive parsing of manual-observation prices (free JSON on the API).
 * Pure functions (timeline.test.ts).
 */
import type { EventType, ManualPriceEntry, StorageEvent } from '@/api/types'
import { EVENT_TYPES } from '@/api/types'
import { collapseEventPairs, describeEvent } from '@/lib/event-text'
import { formatDayHeading, formatM2, formatNok, osloDateKey } from '@/lib/format'

export interface DayGroup<T> {
  /** Oslo date "YYYY-MM-DD". */
  key: string
  /** "Сегодня", "Вчера", "Понедельник, 14 сентября". */
  heading: string
  items: T[]
}

/** Groups items by Oslo day, keeping the input order (newest first stays newest first). */
export function groupByOsloDay<T>(items: readonly T[], getTime: (item: T) => string, now: Date = new Date()): DayGroup<T>[] {
  const groups: DayGroup<T>[] = []
  const index = new Map<string, DayGroup<T>>()
  for (const item of items) {
    const t = getTime(item)
    const key = osloDateKey(t)
    let g = index.get(key)
    if (!g) {
      g = { key, heading: formatDayHeading(t, now), items: [] }
      index.set(key, g)
      groups.push(g)
    }
    g.items.push(item)
  }
  return groups
}

/** Event types without the service `baseline` (the facility timeline hides it by default). */
export const NON_SERVICE_EVENT_TYPES: EventType[] = EVENT_TYPES.filter((t) => t !== 'baseline')

export interface DemandCounts {
  freed: number
  taken: number
}

/** Freed / taken demand signals among events (describeEvent direction; count/became_* twins count once). */
export function demandCounts(events: readonly StorageEvent[]): DemandCounts {
  let freed = 0
  let taken = 0
  for (const e of collapseEventPairs(events)) {
    const { direction } = describeEvent(e)
    if (direction === 'freed') freed += 1
    else if (direction === 'taken') taken += 1
  }
  return { freed, taken }
}

// ---------------------------------------------------------------------------------------------
// Manual observation prices
// ---------------------------------------------------------------------------------------------

const toNumber = (v: unknown): number | null => {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null
  if (typeof v === 'string' && v.trim()) {
    const n = Number(v.replace(/\s+/g, '').replace(',', '.'))
    return Number.isFinite(n) ? n : null
  }
  return null
}

/**
 * ManualObservation.prices is free JSON. The dashboard writes ManualPriceEntry[], older rows may be
 * a {"4.5": 1290} map or contain junk: keep only entries with a size, a price or a note.
 */
export function parseManualPrices(prices: unknown): ManualPriceEntry[] {
  if (Array.isArray(prices)) {
    return prices.flatMap((raw): ManualPriceEntry[] => {
      if (!raw || typeof raw !== 'object') return []
      const r = raw as Record<string, unknown>
      const size = toNumber(r.size_m2 ?? r.size)
      const price = toNumber(r.price_nok ?? r.price)
      const note = typeof r.note === 'string' && r.note.trim() ? r.note.trim() : null
      if (size == null && price == null && !note) return []
      return [{ size_m2: size, price_nok: price, note }]
    })
  }
  if (prices && typeof prices === 'object') {
    return Object.entries(prices as Record<string, unknown>).flatMap(([k, v]): ManualPriceEntry[] => {
      const size = toNumber(k)
      const price = toNumber(v)
      return size != null && price != null ? [{ size_m2: size, price_nok: price, note: null }] : []
    })
  }
  return []
}

/** "4,5 м² — 1 290 kr (с 1 окт)" */
export function formatManualPrice(entry: ManualPriceEntry): string {
  const parts: string[] = []
  if (entry.size_m2 != null) parts.push(formatM2(entry.size_m2))
  if (entry.price_nok != null) parts.push(formatNok(entry.price_nok))
  let text = parts.join(' — ')
  if (entry.note) text = text ? `${text} (${entry.note})` : entry.note
  return text
}
