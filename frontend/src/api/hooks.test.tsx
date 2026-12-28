/**
 * Refresh policy of the query hooks (the part that is easy to regress).
 *
 * The QueryClient defaults refetch every REFETCH_MS and on window focus. That is right for a single
 * response, but TanStack refetches an *infinite* query by re-fetching every page it has loaded, so
 * the events feed must opt out: after scrolling ten pages an interval tick would fire ten requests.
 */
import { QueryClientProvider, type QueryClient } from '@tanstack/react-query'
import { renderHook, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { REFETCH_MS, useEvents, useInfiniteEvents } from '@/api/hooks'
import { createQueryClient } from '@/app/query-client'
import type { Page, StorageEvent } from '@/api/types'

const emptyPage: Page<StorageEvent> = { items: [], total: 0, limit: 50, offset: 0 }

let client: QueryClient
let fetchMock: ReturnType<typeof vi.fn>

function wrapper({ children }: { children: ReactNode }) {
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>
}

beforeEach(() => {
  client = createQueryClient()
  fetchMock = vi.fn(async () => new Response(JSON.stringify(emptyPage), { headers: { 'content-type': 'application/json' } }))
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  vi.unstubAllGlobals()
  client.clear()
})

/** Options TanStack actually resolved for the only query in the cache. */
async function optionsOf(hook: () => { isSuccess: boolean }) {
  const { result } = renderHook(hook, { wrapper })
  await waitFor(() => expect(result.current.isSuccess).toBe(true))
  const queries = client.getQueryCache().getAll()
  expect(queries).toHaveLength(1)
  return queries[0].options as { refetchInterval?: unknown; refetchOnWindowFocus?: unknown }
}

describe('events refresh policy', () => {
  it('never re-fetches the loaded pages of the infinite feed on its own', async () => {
    const options = await optionsOf(() => useInfiniteEvents({}, 50))
    expect(options.refetchInterval).toBe(false)
    expect(options.refetchOnWindowFocus).toBe(false)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('keeps the auto-refresh defaults for the single-page events query', async () => {
    const options = await optionsOf(() => useEvents({ limit: 50 }))
    expect(options.refetchInterval).toBe(REFETCH_MS)
    expect(options.refetchOnWindowFocus).toBe(true)
  })
})
