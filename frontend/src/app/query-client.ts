/**
 * The single QueryClient. Defaults: data is fresh for 1 min, every active query refetches every
 * 5 minutes (spec: auto-refresh) and on window focus; 4xx errors are not retried.
 */
import { QueryClient } from '@tanstack/react-query'

import { ApiError } from '@/api/client'
import { REFETCH_MS } from '@/api/hooks'

export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 60_000,
        gcTime: 30 * 60_000,
        refetchInterval: REFETCH_MS,
        refetchIntervalInBackground: false,
        refetchOnWindowFocus: true,
        retry: (failureCount, error) => {
          if (error instanceof ApiError && error.status >= 400 && error.status < 500) return false
          return failureCount < 2
        },
        retryDelay: (attempt) => Math.min(1000 * 2 ** attempt, 8000),
      },
      mutations: {
        retry: false,
      },
    },
  })
}
