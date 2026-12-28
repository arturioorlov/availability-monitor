import { CircleAlert, CloudOff, History, Inbox, Info, RefreshCw, TriangleAlert, type LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'

import { describeApiError, isApiError } from '@/api/client'
import { cn } from '@/lib/cn'
import { formatDayMonth } from '@/lib/format'

import { Button } from './button'

// ---------------------------------------------------------------------------------------------
// Empty
// ---------------------------------------------------------------------------------------------

export interface EmptyStateProps {
  icon?: LucideIcon
  title: ReactNode
  description?: ReactNode
  /** e.g. <Button onClick={resetFilters}>Сбросить фильтры</Button> */
  action?: ReactNode
  /** Smaller padding for use inside cards/charts. */
  compact?: boolean
  className?: string
}

/** Nothing to show. Say why and what to do next ("Сбросьте фильтры", "Добавьте наблюдение"). */
export function EmptyState({ icon: Icon = Inbox, title, description, action, compact, className }: EmptyStateProps) {
  return (
    <div
      className={cn(
        'flex flex-col items-center justify-center text-center',
        compact ? 'gap-2 px-4 py-8' : 'gap-3 px-6 py-14',
        className,
      )}
    >
      <span className="grid size-10 place-items-center rounded-xl border border-line bg-surface-2 text-fg-3">
        <Icon className="size-5" aria-hidden />
      </span>
      <div className="max-w-sm space-y-1">
        <p className="text-[15px] font-medium text-fg">{title}</p>
        {description && <p className="text-[13px] leading-5 text-fg-3">{description}</p>}
      </div>
      {action && <div className="mt-1">{action}</div>}
    </div>
  )
}

// ---------------------------------------------------------------------------------------------
// Error
// ---------------------------------------------------------------------------------------------

export interface ErrorStateProps {
  /** Error from a query/mutation; described in Russian via describeApiError(). */
  error?: unknown
  title?: ReactNode
  description?: ReactNode
  onRetry?: () => void
  retrying?: boolean
  compact?: boolean
  className?: string
}

/**
 * Failed to load. Always offer retry:
 *   if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} retrying={q.isFetching} />
 */
export function ErrorState({ error, title, description, onRetry, retrying, compact, className }: ErrorStateProps) {
  const network = isApiError(error) && error.isNetwork
  const notFound = isApiError(error) && error.isNotFound
  const Icon = network ? CloudOff : TriangleAlert
  return (
    <div
      role="alert"
      className={cn(
        'flex flex-col items-center justify-center text-center',
        compact ? 'gap-2 px-4 py-8' : 'gap-3 px-6 py-14',
        className,
      )}
    >
      <span className="grid size-10 place-items-center rounded-xl border border-danger-line bg-danger-soft text-danger">
        <Icon className="size-5" aria-hidden />
      </span>
      <div className="max-w-sm space-y-1">
        <p className="text-[15px] font-medium text-fg">
          {title ?? (notFound ? 'Не найдено' : 'Не удалось загрузить данные')}
        </p>
        <p className="text-[13px] leading-5 text-fg-3">{description ?? describeApiError(error)}</p>
      </div>
      {onRetry && !notFound && (
        <Button variant="secondary" size="sm" onClick={onRetry} loading={retrying} className="mt-1">
          <RefreshCw aria-hidden />
          Повторить
        </Button>
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------------------------
// Sparse data
// ---------------------------------------------------------------------------------------------

/** Collection start (spec: data collection started 17.09.2026). Prefer AnalyticsSummary.data_since. */
export const COLLECTION_STARTED_AT = '2026-09-17T14:28:00+02:00'

export interface DataSparseNoticeProps {
  /** Start of history (AnalyticsSummary.data_since); defaults to COLLECTION_STARTED_AT. */
  since?: string | null
  /** Override the default sentence. */
  children?: ReactNode
  /** 'block' fills a chart area (pass height); 'inline' is a one-line note above content. */
  variant?: 'block' | 'inline'
  height?: number
  className?: string
}

/**
 * "Данных пока мало" state. Use instead of a broken/empty chart:
 *   if (!hasEnoughHistory(points)) return <DataSparseNotice since={summary?.data_since} height={240} />
 */
export function DataSparseNotice({ since, children, variant = 'block', height, className }: DataSparseNoticeProps) {
  const text = children ?? (
    <>
      История копится с {formatDayMonth(since ?? COLLECTION_STARTED_AT)} — графики наполнятся через несколько дней.
    </>
  )
  if (variant === 'inline') {
    return (
      <p className={cn('flex items-start gap-2 text-[13px] leading-5 text-fg-3', className)}>
        <History className="mt-0.5 size-4 shrink-0 text-accent" aria-hidden />
        <span>{text}</span>
      </p>
    )
  }
  return (
    <div
      className={cn(
        'flex flex-col items-center justify-center gap-3 rounded-lg border border-dashed border-line-strong bg-inset px-6 py-8 text-center',
        className,
      )}
      style={height ? { minHeight: height } : undefined}
    >
      <span className="grid size-9 place-items-center rounded-full bg-accent-soft text-accent">
        <History className="size-[18px]" aria-hidden />
      </span>
      <div className="max-w-xs space-y-1">
        <p className="text-sm font-medium text-fg">Данных пока мало</p>
        <p className="text-[13px] leading-5 text-fg-3">{text}</p>
      </div>
    </div>
  )
}

/**
 * True when a time series can make a meaningful chart: at least `minPoints` points spanning at
 * least `minSpanHours`.
 */
export function hasEnoughHistory(
  timestamps: readonly (string | number | Date | null | undefined)[],
  { minPoints = 3, minSpanHours = 12 }: { minPoints?: number; minSpanHours?: number } = {},
): boolean {
  const ms = timestamps
    .map((t) => (t == null ? NaN : new Date(t).getTime()))
    .filter((n) => Number.isFinite(n))
  if (ms.length < minPoints) return false
  return (Math.max(...ms) - Math.min(...ms)) / 3_600_000 >= minSpanHours
}

// ---------------------------------------------------------------------------------------------
// Callout
// ---------------------------------------------------------------------------------------------

export interface CalloutProps {
  tone?: 'info' | 'warning' | 'danger'
  title?: ReactNode
  children?: ReactNode
  icon?: LucideIcon
  className?: string
}

const calloutTone = {
  info: { box: 'border-accent-line bg-accent-soft', icon: 'text-accent', Icon: Info },
  warning: { box: 'border-reserve-line bg-reserve-soft', icon: 'text-reserve', Icon: CircleAlert },
  danger: { box: 'border-danger-line bg-danger-soft', icon: 'text-danger', Icon: TriangleAlert },
}

/** Tinted note for data caveats ("статус ставит владелец вручную"), fully bordered. */
export function Callout({ tone = 'info', title, children, icon, className }: CalloutProps) {
  const t = calloutTone[tone]
  const Icon = icon ?? t.Icon
  return (
    <div className={cn('flex gap-3 rounded-xl border px-4 py-3', t.box, className)} role="note">
      <Icon className={cn('mt-0.5 size-4 shrink-0', t.icon)} aria-hidden />
      <div className="min-w-0 space-y-0.5 text-[13px] leading-5">
        {title && <p className="font-medium text-fg">{title}</p>}
        {children && <div className="text-fg-2">{children}</div>}
      </div>
    </div>
  )
}
