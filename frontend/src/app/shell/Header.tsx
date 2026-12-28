import { RefreshCw } from 'lucide-react'
import { Link } from 'react-router-dom'

import { useHealth } from '@/api/hooks'
import { Button } from '@/components/ui/button'
import { Tooltip } from '@/components/ui/tooltip'
import { cn } from '@/lib/cn'
import { formatDateTime, formatRelative } from '@/lib/format'
import { useNow } from '@/lib/hooks'

import { BrandMark } from './Brand'
import { HealthIndicator, summarizeHealth } from './HealthIndicator'
import { useLastUpdatedAt, useLatestSnapshotAt, useRefreshAll } from './use-last-updated'

/**
 * Amber above this age even when every source reports success: the fastest sources run every 2–3 h,
 * so twice that is the point where "the page is showing you yesterday" becomes the more likely story.
 */
const STALE_SNAPSHOT_MS = 6 * 60 * 60 * 1000

/** Sticky page header: title, DATA freshness, manual refresh. */
export function Header({ title }: { title: string }) {
  const lastUpdated = useLastUpdatedAt()
  const snapshotAt = useLatestSnapshotAt()
  const { refresh, refreshing } = useRefreshAll()
  const now = useNow(20_000)
  const health = useHealth()
  const { tone: healthTone, label: healthLabel } = summarizeHealth(health.data, health.isError, now)

  // The header goes amber exactly when the sidebar dot does, and red when the pipeline is down —
  // the freshness label and the health dot must never tell two different stories.
  const stale = snapshotAt != null && now.getTime() - snapshotAt > STALE_SNAPSHOT_MS
  const tone = healthTone === 'bad' ? 'text-danger' : healthTone === 'warn' || stale ? 'text-reserve' : 'text-fg-3'

  return (
    <header
      className={cn(
        'sticky top-0 z-20 flex h-[var(--header-h)] items-center gap-3 border-b border-line px-4 sm:px-6 lg:px-8',
        'bg-[color-mix(in_oklab,var(--canvas)_86%,transparent)] backdrop-blur-md',
      )}
    >
      <Link to="/" className="focus-ring -ml-1 rounded-lg p-1 md:hidden" aria-label="На обзор">
        <BrandMark className="size-7" />
      </Link>

      <h1 className="min-w-0 flex-1 truncate text-base font-semibold tracking-[-0.015em] text-fg md:text-lg">{title}</h1>

      <div className="flex shrink-0 items-center gap-1 sm:gap-2">
        {snapshotAt != null && (
          <Tooltip
            content={
              <div className="space-y-0.5">
                <p className="font-medium">Последний снимок: {formatDateTime(snapshotAt, now)}</p>
                <p className="text-fg-3">{healthLabel}</p>
                {lastUpdated != null && (
                  <p className="text-fg-3">данные загружены {formatRelative(Math.min(lastUpdated, now.getTime()), now)}</p>
                )}
                <p className="text-fg-3">Автообновление каждые 5 минут.</p>
              </div>
            }
          >
            <span tabIndex={0} className={cn('focus-ring num hidden rounded-md px-1 text-[13px] sm:inline', tone)}>
              Снимок {formatRelative(Math.min(snapshotAt, now.getTime()), now)}
            </span>
          </Tooltip>
        )}
        <HealthIndicator variant="dot" className="md:hidden" />
        <Tooltip content="Обновить данные">
          <Button
            variant="ghost"
            size="icon"
            onClick={() => void refresh()}
            aria-label="Обновить данные"
            aria-busy={refreshing || undefined}
          >
            <RefreshCw className={cn(refreshing && 'animate-spin-fast')} aria-hidden />
          </Button>
        </Tooltip>
      </div>
    </header>
  )
}
