/**
 * Query key factory. Every key starts with 'api' so `queryClient.invalidateQueries({ queryKey: qk.all })`
 * refreshes the whole dashboard (the header refresh button does exactly that).
 */
import type { Category, EventType, PriceBucketGroupBy, RunStatus, Severity, TimeBucket } from './types'

export interface FacilitiesParams {
  district?: string[]
  include_inactive?: boolean
}

export interface TimeRangeParams {
  /** ISO date or datetime; no offset = UTC. */
  from?: string
  to?: string
}

export interface EventsParams extends TimeRangeParams {
  facility?: string[]
  district?: string[]
  type?: EventType[]
  severity?: Severity[]
  limit?: number
  offset?: number
}

export interface PricesParams {
  facility?: string[]
  district?: string[]
  category?: Category[]
  include_absent?: boolean
}

export interface RunsParams {
  source?: string[]
  status?: RunStatus[]
  limit?: number
  offset?: number
}

export interface ManualObservationsParams {
  facility?: string[]
  district?: string[]
  from?: string
  to?: string
  limit?: number
  offset?: number
}

export interface DistrictsTimeseriesParams extends TimeRangeParams {
  bucket?: TimeBucket
}

export interface PriceBucketsParams {
  group: PriceBucketGroupBy
  /** Repeatable; omit for all categories. */
  category?: Category[]
  available_only?: boolean
}

export const qk = {
  all: ['api'] as const,
  me: () => ['api', 'auth', 'me'] as const,
  health: () => ['api', 'health'] as const,
  districts: () => ['api', 'districts'] as const,
  overview: () => ['api', 'overview'] as const,
  facilities: {
    all: () => ['api', 'facilities'] as const,
    list: (params: FacilitiesParams = {}) => ['api', 'facilities', 'list', params] as const,
    detail: (key: string) => ['api', 'facilities', 'detail', key] as const,
    timeseries: (key: string, params: TimeRangeParams = {}) => ['api', 'facilities', 'timeseries', key, params] as const,
  },
  listings: {
    history: (id: number, params: TimeRangeParams = {}) => ['api', 'listings', 'history', id, params] as const,
  },
  events: {
    all: () => ['api', 'events'] as const,
    list: (params: EventsParams = {}) => ['api', 'events', 'list', params] as const,
    infinite: (params: Omit<EventsParams, 'offset'> = {}) => ['api', 'events', 'infinite', params] as const,
  },
  prices: (params: PricesParams = {}) => ['api', 'prices', params] as const,
  sources: () => ['api', 'sources'] as const,
  runs: (params: RunsParams = {}) => ['api', 'runs', params] as const,
  manual: {
    all: () => ['api', 'manual-observations'] as const,
    list: (params: ManualObservationsParams = {}) => ['api', 'manual-observations', 'list', params] as const,
  },
  analytics: {
    summary: () => ['api', 'analytics', 'summary'] as const,
    districtsTimeseries: (params: DistrictsTimeseriesParams = {}) =>
      ['api', 'analytics', 'districts-timeseries', params] as const,
    priceBuckets: (params: PriceBucketsParams) => ['api', 'analytics', 'price-buckets', params] as const,
  },
} as const
