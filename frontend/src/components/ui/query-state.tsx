import { RefreshCw } from 'lucide-react'
import type { ReactNode } from 'react'

import { describeApiError } from '@/api/client'
import { cn } from '@/lib/cn'

import { Button } from './button'
import { ErrorState } from './states'

/** The subset of a TanStack Query result QueryState needs (works for useQuery and useInfiniteQuery). */
export interface QueryLike<T> {
  data: T | undefined
  isPending: boolean
  isError: boolean
  error: unknown
  isFetching: boolean
  isPlaceholderData?: boolean
  refetch: () => unknown
}

export interface QueryStateProps<T> {
  query: QueryLike<T>
  /** Shown on first load (match the final layout's size). */
  skeleton: ReactNode
  /** Decide emptiness, e.g. (d) => d.items.length === 0. */
  isEmpty?: (data: T) => boolean
  /** Shown when isEmpty(data) — usually <EmptyState …/>. */
  empty?: ReactNode
  /** Compact error block (inside cards). */
  compact?: boolean
  errorTitle?: ReactNode
  /** Render the data; `stale` is true while new params load over previous data (dim, don't flash). */
  children: (data: T, meta: { stale: boolean; refreshing: boolean }) => ReactNode
}

/**
 * The four states every block needs: skeleton → error (retry) → empty → content.
 * A failed *background* refetch keeps the last data and shows a one-line notice with retry.
 *
 *   <QueryState query={prices} skeleton={<TableSkeleton />} isEmpty={(d) => d.length === 0}
 *     empty={<EmptyState title="Цен пока нет" />}>
 *     {(rows, { stale }) => <ResponsiveTable data={rows} stale={stale} … />}
 *   </QueryState>
 * The "данных пока мало" state is content-specific: charts render DataSparseNotice themselves.
 */
export function QueryState<T>({ query, skeleton, isEmpty, empty, compact, errorTitle, children }: QueryStateProps<T>) {
  const { data } = query
  if (data === undefined) {
    if (query.isError) {
      return (
        <ErrorState
          error={query.error}
          title={errorTitle}
          onRetry={() => void query.refetch()}
          retrying={query.isFetching}
          compact={compact}
        />
      )
    }
    return <>{skeleton}</>
  }
  if (isEmpty?.(data) && empty !== undefined) return <>{empty}</>
  return (
    <>
      {query.isError && <StaleDataNotice error={query.error} onRetry={() => void query.refetch()} retrying={query.isFetching} />}
      {children(data, { stale: Boolean(query.isPlaceholderData), refreshing: query.isFetching })}
    </>
  )
}

/** One-line notice: refresh failed, previous data is shown. */
export function StaleDataNotice({
  error,
  onRetry,
  retrying,
  className,
}: {
  error: unknown
  onRetry?: () => void
  retrying?: boolean
  className?: string
}) {
  return (
    <div
      role="status"
      className={cn(
        'mb-3 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-reserve-line bg-reserve-soft px-3 py-2 text-[13px] text-fg-2',
        className,
      )}
    >
      <span className="min-w-0 flex-1">Не удалось обновить — показаны прежние данные. {describeApiError(error)}</span>
      {onRetry && (
        <Button variant="ghost" size="xs" onClick={onRetry} loading={retrying}>
          <RefreshCw aria-hidden />
          Повторить
        </Button>
      )}
    </div>
  )
}
