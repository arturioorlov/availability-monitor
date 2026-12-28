/**
 * Listing helpers for the facility page: status groups for filters, price per m², facets with
 * counts, and the summary behind the KPI tiles. Pure functions (unit-tested in listings.test.ts).
 */
import { CATEGORIES, type Category, type Listing, type ListingStatus } from '@/api/types'
import { median } from '@/lib/size-buckets'

// ---------------------------------------------------------------------------------------------
// Status groups
// ---------------------------------------------------------------------------------------------

/** Filter buckets for listing statuses (six API statuses fold into four questions the owner asks). */
export type StatusGroup = 'available' | 'reserve' | 'taken' | 'nodata'
export type StatusFilter = 'all' | StatusGroup

export const STATUS_GROUP_ORDER: readonly StatusGroup[] = ['available', 'reserve', 'taken', 'nodata']

export const STATUS_GROUP_LABELS: Record<StatusGroup, string> = {
  available: 'Свободно',
  reserve: 'Освобождается',
  taken: 'Занято',
  nodata: 'Без статуса',
}

export function statusGroup(status: ListingStatus | string | null | undefined): StatusGroup {
  switch (status) {
    case 'available':
      return 'available'
    case 'reserve_from':
      return 'reserve'
    case 'rented':
    case 'waitlist':
      return 'taken'
    default:
      return 'nodata'
  }
}

/** Sort rank: free first, then "frees up", taken, unknown. */
export function statusRank(listing: Listing): number {
  if (!isListingPresent(listing)) return STATUS_GROUP_ORDER.length
  return STATUS_GROUP_ORDER.indexOf(statusGroup(listing.state?.status))
}

/** A listing is on the source site unless its state says it is absent. */
export function isListingPresent(listing: Listing): boolean {
  return listing.state?.present !== false
}

// ---------------------------------------------------------------------------------------------
// Prices
// ---------------------------------------------------------------------------------------------

/** List price per m² per month; null when price or size is unknown. */
export function pricePerM2(listing: Pick<Listing, 'size_m2' | 'state'>): number | null {
  const price = listing.state?.price_nok
  const size = listing.size_m2
  if (price == null || size == null || !(size > 0) || !(price > 0)) return null
  return price / size
}

export function hasPromo(listing: Listing): boolean {
  return Boolean(listing.state?.promo_text?.trim()) || listing.state?.promo_price_nok != null
}

// ---------------------------------------------------------------------------------------------
// Filters and facets
// ---------------------------------------------------------------------------------------------

export interface ListingFilters {
  category: Category | 'all'
  status: StatusFilter
  /** Include listings that disappeared from the source. */
  showAbsent: boolean
}

export const DEFAULT_LISTING_FILTERS: ListingFilters = { category: 'all', status: 'all', showAbsent: false }

export function filterListings(listings: readonly Listing[], filters: ListingFilters): Listing[] {
  return listings.filter((l) => {
    const present = isListingPresent(l)
    if (!present && !filters.showAbsent) return false
    if (filters.category !== 'all' && l.category !== filters.category) return false
    // An absent listing's status is stale: it never matches a status filter.
    if (filters.status !== 'all' && (!present || statusGroup(l.state?.status) !== filters.status)) return false
    return true
  })
}

export interface Facet<V extends string> {
  value: V
  count: number
}

export interface ListingFacets {
  /** Categories in the visible pool (present, or all when showAbsent), in API order. */
  categories: Facet<Category>[]
  /** Status groups among present listings of the selected category. */
  statuses: Facet<StatusGroup>[]
  present: number
  absent: number
}

export function listingFacets(listings: readonly Listing[], filters: Pick<ListingFilters, 'category' | 'showAbsent'>): ListingFacets {
  const pool = listings.filter((l) => filters.showAbsent || isListingPresent(l))
  const categoryCounts = new Map<Category, number>()
  for (const l of pool) categoryCounts.set(l.category, (categoryCounts.get(l.category) ?? 0) + 1)

  const statusCounts = new Map<StatusGroup, number>()
  for (const l of listings) {
    if (!isListingPresent(l)) continue
    if (filters.category !== 'all' && l.category !== filters.category) continue
    const g = statusGroup(l.state?.status)
    statusCounts.set(g, (statusCounts.get(g) ?? 0) + 1)
  }

  const present = listings.filter(isListingPresent).length
  return {
    categories: CATEGORIES.filter((c) => categoryCounts.has(c)).map((c) => ({ value: c, count: categoryCounts.get(c) ?? 0 })),
    statuses: STATUS_GROUP_ORDER.filter((g) => statusCounts.has(g)).map((g) => ({ value: g, count: statusCounts.get(g) ?? 0 })),
    present,
    absent: listings.length - present,
  }
}

/** Number of non-default listing filters (for FilterBar "Сбросить"). */
export function activeListingFilters(filters: ListingFilters): number {
  return (filters.category !== 'all' ? 1 : 0) + (filters.status !== 'all' ? 1 : 0) + (filters.showAbsent ? 1 : 0)
}

// ---------------------------------------------------------------------------------------------
// Summary (KPI tiles, facility cards)
// ---------------------------------------------------------------------------------------------

export interface ListingsSummary {
  present: number
  absent: number
  /** Present listings with status "available". */
  available: number
  /** The source publishes availability (some listing has a known available flag). */
  exposesAvailability: boolean
  /** Present listings with a list price. */
  priced: number
  minPrice: number | null
  medianPricePerM2: number | null
  /** Present listings with a promo. */
  promos: number
  /** Cheapest promo price among present listings (the promo tile's own caption). */
  minPromoPrice: number | null
  /** Distinct promo texts among present listings, most frequent first. */
  promoTexts: { text: string; count: number }[]
  /** Earliest first_seen_at over all listings. */
  firstSeenAt: string | null
}

export function summarizeListings(listings: readonly Listing[]): ListingsSummary {
  const present = listings.filter(isListingPresent)
  const prices = present.map((l) => l.state?.price_nok).filter((p): p is number => typeof p === 'number' && p > 0)
  let firstSeenAt: string | null = null
  let firstMs = Infinity
  for (const l of listings) {
    const ms = Date.parse(l.first_seen_at)
    if (Number.isFinite(ms) && ms < firstMs) {
      firstMs = ms
      firstSeenAt = l.first_seen_at
    }
  }
  return {
    present: present.length,
    absent: listings.length - present.length,
    available: present.filter((l) => l.state?.status === 'available').length,
    exposesAvailability: listings.some((l) => l.state != null && l.state.available != null),
    priced: prices.length,
    minPrice: prices.length ? Math.min(...prices) : null,
    medianPricePerM2: median(present.map(pricePerM2)),
    promos: present.filter(hasPromo).length,
    minPromoPrice: (() => {
      const promoPrices = present
        .map((l) => l.state?.promo_price_nok)
        .filter((p): p is number => typeof p === 'number' && p > 0)
      return promoPrices.length ? Math.min(...promoPrices) : null
    })(),
    // The KPI support row is the most valuable line in a cell; «у 8 из 9 позиций активна акция»
    // spent it restating «8 из 9» right above. WHICH promo is the fact that had no home.
    promoTexts: (() => {
      const counts = new Map<string, number>()
      for (const l of present) {
        const t = l.state?.promo_text?.trim()
        if (t) counts.set(t, (counts.get(t) ?? 0) + 1)
      }
      return [...counts.entries()].map(([text, count]) => ({ text, count })).sort((a, b) => b.count - a.count)
    })(),
    firstSeenAt,
  }
}
