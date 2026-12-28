/**
 * "обновлено N мин назад" + manual refresh for the shell header.
 * Looks at every *active* dashboard query (key starts with 'api', excluding auth/health).
 */
import { useIsFetching, useQueryClient, type Query } from '@tanstack/react-query'
import { useCallback, useSyncExternalStore } from 'react'

import { qk } from '@/api/keys'
import type { AnalyticsSummary, Facility, Health, Overview } from '@/api/types'

const isDashboardQuery = (q: Query) =>
  q.queryKey[0] === 'api' && q.queryKey[1] !== 'auth' && q.queryKey[1] !== 'health'

/** Latest successful fetch time (ms) among active dashboard queries; null before the first load. */
export function useLastUpdatedAt(): number | null {
  const queryClient = useQueryClient()
  const cache = queryClient.getQueryCache()
  const subscribe = useCallback((onChange: () => void) => cache.subscribe(onChange), [cache])
  const getSnapshot = useCallback(() => {
    let latest = 0
    for (const q of cache.getAll()) {
      if (!isDashboardQuery(q) || q.getObserversCount() === 0) continue
      if (q.state.dataUpdatedAt > latest) latest = q.state.dataUpdatedAt
    }
    return latest || null
  }, [cache])
  return useSyncExternalStore(subscribe, getSnapshot, () => null)
}

/** Refetch everything on screen; `refreshing` is true while any dashboard query fetches. */
export function useRefreshAll(): { refresh: () => Promise<void>; refreshing: boolean } {
  const queryClient = useQueryClient()
  const fetching = useIsFetching({ predicate: isDashboardQuery })
  const refresh = useCallback(
    () => queryClient.invalidateQueries({ queryKey: qk.all, refetchType: 'active' }),
    [queryClient],
  )
  return { refresh, refreshing: fetching > 0 }
}

/**
 * Age of the DATA, not of the fetch.
 *
 * «Обновлено только что» used to be `dataUpdatedAt` — the TanStack Query fetch time — so the largest,
 * most-read freshness label in a monitoring product was always green and always meaningless: it said
 * «только что» while the sidebar said «сбор 3 ч назад» and /collection said «Планировщик не отвечает».
 * This walks the payloads already in the cache for the newest observation instant, in decreasing order
 * of precision, and falls back to the newest successful source run so /prices, /events and /collection
 * get a real figure too.
 */
export function useLatestSnapshotAt(): number | null {
  const queryClient = useQueryClient()
  const cache = queryClient.getQueryCache()
  const subscribe = useCallback((onChange: () => void) => cache.subscribe(onChange), [cache])
  const getSnapshot = useCallback(() => {
    let latest = 0
    const bump = (iso: string | null | undefined) => {
      if (!iso) return
      const t = Date.parse(iso)
      if (Number.isFinite(t) && t > latest) latest = t
    }
    bump(queryClient.getQueryData<AnalyticsSummary>(qk.analytics.summary())?.last_snapshot_at)
    for (const d of queryClient.getQueryData<Overview>(qk.overview())?.districts ?? []) {
      for (const f of d.facilities) bump(f.last_snapshot_at)
    }
    for (const q of cache.getAll()) {
      if (q.queryKey[1] !== 'facilities' || q.queryKey[2] !== 'detail') continue
      bump((q.state.data as Facility | undefined)?.latest_snapshot?.observed_at)
    }
    for (const s of queryClient.getQueryData<Health>(qk.health())?.sources ?? []) {
      if (s.enabled && s.last_run_status === 'ok') bump(s.last_run_at)
    }
    return latest || null
  }, [cache, queryClient])
  return useSyncExternalStore(subscribe, getSnapshot, () => null)
}
