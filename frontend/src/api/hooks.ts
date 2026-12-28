/**
 * TanStack Query hooks for every API endpoint.
 *
 * Refresh policy: dashboard data refetches every 5 minutes (REFETCH_MS) and on window focus;
 * health and collection status every minute. Queries whose params change keep the previous data
 * while loading (placeholderData: keepPreviousData) so charts/tables do not flash; check
 * `isPlaceholderData` to dim them.
 */
import {
  keepPreviousData,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
  type UseQueryOptions,
} from '@tanstack/react-query'

import { ApiError, apiFetch, buildUrl, type QueryParams } from './client'
import {
  qk,
  type DistrictsTimeseriesParams,
  type EventsParams,
  type FacilitiesParams,
  type ManualObservationsParams,
  type PriceBucketsParams,
  type PricesParams,
  type RunsParams,
  type TimeRangeParams,
} from './keys'
import type {
  AnalyticsSummary,
  AuthUser,
  District,
  DistrictsTimeseries,
  Facility,
  FacilityTimeseries,
  Health,
  ListingHistory,
  LoginRequest,
  LogoutResult,
  ManualObservation,
  ManualObservationInput,
  Overview,
  Page,
  PriceBuckets,
  PriceRow,
  Run,
  RunRequestResult,
  Source,
  StorageEvent,
} from './types'

export const REFETCH_MS = 5 * 60_000
export const FAST_REFETCH_MS = 60_000

type QueryOpts<T> = Omit<UseQueryOptions<T, ApiError>, 'queryKey' | 'queryFn'>

const asParams = (p: object): QueryParams => p as QueryParams

// ---------------------------------------------------------------------------------------------
// Auth
// ---------------------------------------------------------------------------------------------

/** Current user; `null` when not logged in (401). Errors other than 401 are thrown. */
export function useMe(options?: QueryOpts<AuthUser | null>) {
  return useQuery<AuthUser | null, ApiError>({
    queryKey: qk.me(),
    queryFn: async ({ signal }) => {
      try {
        return await apiFetch<AuthUser>('/api/auth/me', { signal })
      } catch (error) {
        if (error instanceof ApiError && error.status === 401) return null
        throw error
      }
    },
    staleTime: REFETCH_MS,
    refetchInterval: false,
    retry: (count, error) => error.isNetwork && count < 2,
    ...options,
  })
}

export function useLogin() {
  const queryClient = useQueryClient()
  return useMutation<AuthUser, ApiError, LoginRequest>({
    mutationFn: (body) => apiFetch<AuthUser>('/api/auth/login', { method: 'POST', body }),
    onSuccess: (user) => {
      queryClient.removeQueries({ predicate: (q) => q.queryKey[1] !== 'auth' })
      queryClient.setQueryData(qk.me(), user)
    },
  })
}

export function useLogout() {
  const queryClient = useQueryClient()
  return useMutation<void, ApiError, void>({
    mutationFn: async () => {
      try {
        await apiFetch<LogoutResult>('/api/auth/logout', { method: 'POST' })
      } catch {
        // Logging out locally is what matters; the cookie expires anyway.
      }
    },
    onSettled: () => {
      queryClient.clear()
      queryClient.setQueryData(qk.me(), null)
    },
  })
}

// ---------------------------------------------------------------------------------------------
// Health / districts / overview
// ---------------------------------------------------------------------------------------------

/** Public health: scheduler heartbeat + last run per source. A 503 body is still a Health object. */
export function useHealth(options?: QueryOpts<Health>) {
  return useQuery<Health, ApiError>({
    queryKey: qk.health(),
    queryFn: async ({ signal }) => {
      try {
        return await apiFetch<Health>('/api/health', { signal })
      } catch (error) {
        if (error instanceof ApiError && error.status === 503) {
          const body = error.body as Partial<Health> | null
          if (body && typeof body === 'object' && typeof body.status === 'string') return body as Health
          return {
            status: 'error',
            db_ok: false,
            checked_at: new Date().toISOString(),
            scheduler_alive: false,
            scheduler_heartbeat_at: null,
            scheduler_heartbeat_age_s: null,
            scheduler_progress_at: null,
            sources: [],
          }
        }
        throw error
      }
    },
    staleTime: 30_000,
    refetchInterval: FAST_REFETCH_MS,
    ...options,
  })
}

export function useDistricts(options?: QueryOpts<District[]>) {
  return useQuery<District[], ApiError>({
    queryKey: qk.districts(),
    queryFn: ({ signal }) => apiFetch<District[]>('/api/districts', { signal }),
    staleTime: 60 * 60_000,
    refetchInterval: false,
    ...options,
  })
}

export function useOverview(options?: QueryOpts<Overview>) {
  return useQuery<Overview, ApiError>({
    queryKey: qk.overview(),
    queryFn: ({ signal }) => apiFetch<Overview>('/api/overview', { signal }),
    ...options,
  })
}

// ---------------------------------------------------------------------------------------------
// Facilities / listings / prices
// ---------------------------------------------------------------------------------------------

export function useFacilities(params: FacilitiesParams = {}, options?: QueryOpts<Facility[]>) {
  return useQuery<Facility[], ApiError>({
    queryKey: qk.facilities.list(params),
    queryFn: ({ signal }) => apiFetch<Facility[]>('/api/facilities', { params: asParams(params), signal }),
    placeholderData: keepPreviousData,
    ...options,
  })
}

export function useFacility(key: string | undefined, options?: QueryOpts<Facility>) {
  return useQuery<Facility, ApiError>({
    queryKey: qk.facilities.detail(key ?? ''),
    queryFn: ({ signal }) => apiFetch<Facility>(`/api/facilities/${encodeURIComponent(key ?? '')}`, { signal }),
    enabled: Boolean(key),
    ...options,
  })
}

export function useFacilityTimeseries(
  key: string | undefined,
  params: TimeRangeParams = {},
  options?: QueryOpts<FacilityTimeseries>,
) {
  return useQuery<FacilityTimeseries, ApiError>({
    queryKey: qk.facilities.timeseries(key ?? '', params),
    queryFn: ({ signal }) =>
      apiFetch<FacilityTimeseries>(`/api/facilities/${encodeURIComponent(key ?? '')}/timeseries`, {
        params: asParams(params),
        signal,
      }),
    enabled: Boolean(key),
    placeholderData: keepPreviousData,
    ...options,
  })
}

/** Observation history of one listing; pass null to disable (e.g. drawer closed). */
export function useListingHistory(
  listingId: number | null | undefined,
  params: TimeRangeParams = {},
  options?: QueryOpts<ListingHistory>,
) {
  return useQuery<ListingHistory, ApiError>({
    queryKey: qk.listings.history(listingId ?? -1, params),
    queryFn: ({ signal }) =>
      apiFetch<ListingHistory>(`/api/listings/${listingId}/history`, { params: asParams(params), signal }),
    enabled: listingId != null,
    ...options,
  })
}

export function usePrices(params: PricesParams = {}, options?: QueryOpts<PriceRow[]>) {
  return useQuery<PriceRow[], ApiError>({
    queryKey: qk.prices(params),
    queryFn: ({ signal }) => apiFetch<PriceRow[]>('/api/prices', { params: asParams(params), signal }),
    placeholderData: keepPreviousData,
    ...options,
  })
}

// ---------------------------------------------------------------------------------------------
// Events
// ---------------------------------------------------------------------------------------------

/** One page of events (offset pagination). */
export function useEvents(params: EventsParams = {}, options?: QueryOpts<Page<StorageEvent>>) {
  return useQuery<Page<StorageEvent>, ApiError>({
    queryKey: qk.events.list(params),
    queryFn: ({ signal }) => apiFetch<Page<StorageEvent>>('/api/events', { params: asParams(params), signal }),
    placeholderData: keepPreviousData,
    ...options,
  })
}

/**
 * Infinite list of events for "load more" / infinite scroll.
 * `data.pages.flatMap(p => p.items)`; `fetchNextPage()` while `hasNextPage`.
 *
 * No auto-refresh: TanStack refetches an infinite query by re-fetching *every* loaded page, so
 * the 5-minute interval and window focus would replay one request per loaded page after the
 * feed has been scrolled. It is not a live ticker -- the header refresh button
 * (invalidateQueries) and re-entering the route already cover it.
 */
export function useInfiniteEvents(params: Omit<EventsParams, 'offset' | 'limit'> = {}, pageSize = 50) {
  return useInfiniteQuery<Page<StorageEvent>, ApiError>({
    queryKey: [...qk.events.infinite(params), pageSize],
    initialPageParam: 0,
    queryFn: ({ pageParam, signal }) =>
      apiFetch<Page<StorageEvent>>('/api/events', {
        params: asParams({ ...params, limit: pageSize, offset: pageParam as number }),
        signal,
      }),
    getNextPageParam: (last) => {
      const next = last.offset + last.items.length
      return next < last.total && last.items.length > 0 ? next : undefined
    },
    placeholderData: keepPreviousData,
    refetchInterval: false,
    refetchOnWindowFocus: false,
  })
}

// ---------------------------------------------------------------------------------------------
// Sources / runs
// ---------------------------------------------------------------------------------------------

export function useSources(options?: QueryOpts<Source[]>) {
  return useQuery<Source[], ApiError>({
    queryKey: qk.sources(),
    queryFn: ({ signal }) => apiFetch<Source[]>('/api/sources', { signal }),
    staleTime: 30_000,
    refetchInterval: FAST_REFETCH_MS,
    ...options,
  })
}

export function useRuns(params: RunsParams = {}, options?: QueryOpts<Page<Run>>) {
  return useQuery<Page<Run>, ApiError>({
    queryKey: qk.runs(params),
    queryFn: ({ signal }) => apiFetch<Page<Run>>('/api/runs', { params: asParams(params), signal }),
    staleTime: 30_000,
    refetchInterval: FAST_REFETCH_MS,
    placeholderData: keepPreviousData,
    ...options,
  })
}

/** POST /api/sources/{key}/run (202). 409 = source disabled. Refreshes sources + runs. */
export function useRequestRun() {
  const queryClient = useQueryClient()
  return useMutation<RunRequestResult, ApiError, string>({
    mutationFn: (sourceKey) =>
      apiFetch<RunRequestResult>(`/api/sources/${encodeURIComponent(sourceKey)}/run`, { method: 'POST' }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: qk.sources() })
      void queryClient.invalidateQueries({ queryKey: ['api', 'runs'] })
    },
  })
}

// ---------------------------------------------------------------------------------------------
// Manual observations
// ---------------------------------------------------------------------------------------------

export function useManualObservations(
  params: ManualObservationsParams = {},
  options?: QueryOpts<Page<ManualObservation>>,
) {
  return useQuery<Page<ManualObservation>, ApiError>({
    queryKey: qk.manual.list(params),
    queryFn: ({ signal }) =>
      apiFetch<Page<ManualObservation>>('/api/manual-observations', { params: asParams(params), signal }),
    placeholderData: keepPreviousData,
    ...options,
  })
}

/** POST /api/manual-observations (201). 422 → ApiError.fieldErrors(). Refreshes manual lists. */
export function useCreateManualObservation() {
  const queryClient = useQueryClient()
  return useMutation<ManualObservation, ApiError, ManualObservationInput>({
    mutationFn: (body) => apiFetch<ManualObservation>('/api/manual-observations', { method: 'POST', body }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: qk.manual.all() })
    },
  })
}

// ---------------------------------------------------------------------------------------------
// Analytics
// ---------------------------------------------------------------------------------------------

export function useAnalyticsSummary(options?: QueryOpts<AnalyticsSummary>) {
  return useQuery<AnalyticsSummary, ApiError>({
    queryKey: qk.analytics.summary(),
    queryFn: ({ signal }) => apiFetch<AnalyticsSummary>('/api/analytics/summary', { signal }),
    ...options,
  })
}

/** Default on the backend: bucket=day, last 30 days. */
export function useDistrictsTimeseries(
  params: DistrictsTimeseriesParams = {},
  options?: QueryOpts<DistrictsTimeseries>,
) {
  return useQuery<DistrictsTimeseries, ApiError>({
    queryKey: qk.analytics.districtsTimeseries(params),
    queryFn: ({ signal }) =>
      apiFetch<DistrictsTimeseries>('/api/analytics/districts/timeseries', { params: asParams(params), signal }),
    placeholderData: keepPreviousData,
    ...options,
  })
}

export function usePriceBuckets(params: PriceBucketsParams, options?: QueryOpts<PriceBuckets>) {
  return useQuery<PriceBuckets, ApiError>({
    queryKey: qk.analytics.priceBuckets(params),
    queryFn: ({ signal }) =>
      apiFetch<PriceBuckets>('/api/analytics/price-buckets', { params: asParams(params), signal }),
    placeholderData: keepPreviousData,
    ...options,
  })
}

// ---------------------------------------------------------------------------------------------
// Export
// ---------------------------------------------------------------------------------------------

/** URL for <a href download> — the browser sends the session cookie itself. */
export function exportObservationsUrl(params: TimeRangeParams & { facility?: string[] } = {}): string {
  return buildUrl('/api/export/observations.csv', asParams(params))
}
