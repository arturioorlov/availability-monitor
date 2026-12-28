import { cn } from '@/lib/cn'
import { formatDateTime, formatRelative, toDate } from '@/lib/format'
import { useNow } from '@/lib/hooks'

export interface RelativeTimeProps {
  /** ISO timestamp from the API. */
  value: string | number | Date | null | undefined
  /** Text before the relative part: "обновлено" → "обновлено 12 мин назад". */
  prefix?: string
  /** Shown when value is missing. Default "—". */
  fallback?: string
  className?: string
}

/**
 * <time> that re-renders every 30 s: "12 мин назад", with the absolute Oslo time in `title`.
 *   <RelativeTime value={f.last_snapshot_at} prefix="обновлено" />
 */
export function RelativeTime({ value, prefix, fallback = '—', className }: RelativeTimeProps) {
  const now = useNow(30_000)
  const d = toDate(value ?? null)
  if (!d) return <span className={cn('text-fg-3', className)}>{fallback}</span>
  return (
    <time dateTime={d.toISOString()} title={formatDateTime(d, now)} className={cn('num', className)}>
      {prefix ? `${prefix} ` : ''}
      {formatRelative(d, now)}
    </time>
  )
}
