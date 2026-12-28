/**
 * Page-local hooks for /collection (kept here instead of src/api so the shared layer stays untouched):
 *  - useRunNow: «Запустить сейчас» with an optimistic `run_requested`, rollback and toasts;
 *  - useLastRuns: the full Run (requests, bytes) behind each source's `last_run`.
 */
import { useQueries, useQueryClient } from '@tanstack/react-query'
import { useCallback, useMemo } from 'react'

import { apiFetch, describeApiError, isApiError } from '@/api/client'
import { FAST_REFETCH_MS, useRequestRun } from '@/api/hooks'
import { qk } from '@/api/keys'
import type { Page, Run, Source } from '@/api/types'
import { toast } from '@/components/ui/toaster'

import { applyRunRequested, lastRunsFromPage } from './collection-model'

export function useRunNow({ schedulerAlive }: { schedulerAlive: boolean }) {
  const queryClient = useQueryClient()
  const { mutateAsync } = useRequestRun()

  return useCallback(
    async (source: Source) => {
      // Optimistic: the row switches to "Запрошено" at once; an in-flight refetch must not undo it.
      await queryClient.cancelQueries({ queryKey: qk.sources() })
      queryClient.setQueryData<Source[]>(qk.sources(), (old) => applyRunRequested(old, source.key, true))
      const waitNote = schedulerAlive
        ? 'Планировщик начнёт на ближайшем такте — обычно в течение минуты.'
        : 'Планировщик сейчас не отвечает: запуск начнётся, когда он снова заработает.'
      try {
        // mutateAsync (not mutate callbacks): each click gets its own toast even if several run at once.
        const result = await mutateAsync(source.key)
        if (result.queued) toast.success(`Запуск ${source.key} запрошен`, { description: waitNote })
        else toast.info(`Запуск ${source.key} уже в очереди`, { description: waitNote })
      } catch (error) {
        queryClient.setQueryData<Source[]>(qk.sources(), (old) => applyRunRequested(old, source.key, false))
        const disabled = isApiError(error) && error.status === 409
        toast.error(`Не удалось запросить запуск ${source.key}`, {
          description: disabled ? 'Источник отключён — планировщик его не запускает.' : describeApiError(error),
        })
        void queryClient.invalidateQueries({ queryKey: qk.sources() })
      }
    },
    [queryClient, mutateAsync, schedulerAlive],
  )
}

/**
 * Last run details per source key. Most are in the recent-runs page the log already loads; weekly
 * sources fall out of it, so those get a one-row /api/runs?source=…&limit=1 query each.
 */
export function useLastRuns(sources: readonly Source[] | undefined, recent: readonly Run[] | undefined): Map<string, Run> {
  const fromPage = useMemo(() => lastRunsFromPage(sources ?? [], recent), [sources, recent])
  const missing = useMemo(
    () => (recent ? (sources ?? []).filter((s) => s.last_run && !fromPage.has(s.key)).map((s) => s.key) : []),
    [sources, recent, fromPage],
  )
  const results = useQueries({
    queries: missing.map((key) => ({
      queryKey: qk.runs({ source: [key], limit: 1 }),
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        apiFetch<Page<Run>>('/api/runs', { params: { source: [key], limit: 1 }, signal }),
      staleTime: 30_000,
      refetchInterval: FAST_REFETCH_MS,
    })),
  })
  const out = new Map(fromPage)
  missing.forEach((key, i) => {
    const run = results[i]?.data?.items[0]
    if (run) out.set(key, run)
  })
  return out
}
