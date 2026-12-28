/**
 * "Последние важные события" (spec §4.2): major-severity events as human Russian sentences.
 *
 * Layout: a full-width strip of four equal chips (one hairline-divided panel, like the KPI row above
 * it) instead of a tall right rail — the rail left ~880 px of empty column next to the districts.
 * Each chip links to its facility and carries the day + time, so dropping the per-day headings of the
 * old vertical feed loses nothing.
 */
import { CalendarClock } from 'lucide-react'
import { useMemo } from 'react'
import { Link } from 'react-router-dom'

import type { Page, StorageEvent } from '@/api/types'
import { EventIcon } from '@/components/ui/event-icon'
import { QueryState, type QueryLike } from '@/components/ui/query-state'
import { Skeleton } from '@/components/ui/skeleton'
import { EmptyState } from '@/components/ui/states'
import { cn } from '@/lib/cn'
import { describeEvent } from '@/lib/event-text'
import { formatDateTime, formatDayHeading, formatDayMonth, formatTime } from '@/lib/format'

import { collapseEventPairs } from './overview-model'

/** Chips shown after collapsing duplicate pairs (the query fetches a few more). */
export const FEED_LIMIT = 4

/** Same hairline panel as <KpiStrip>: 1px dividers, equal cells, one border around the band. */
const PANEL = 'grid gap-px overflow-hidden rounded-xl border border-line bg-line sm:grid-cols-2 xl:grid-cols-4'

export interface MajorEventsFeedProps {
  query: QueryLike<Page<StorageEvent>>
  /** Start of collected history, for the empty state. */
  dataSince?: string | null
  /** History is only a few days old. */
  sparse?: boolean
  now?: Date
  className?: string
}

export function MajorEventsFeed({ query, dataSince, sparse, now = new Date(), className }: MajorEventsFeedProps) {
  return (
    <QueryState
      query={query}
      compact
      errorTitle="Не удалось загрузить события"
      skeleton={<FeedSkeleton className={className} />}
      isEmpty={(page) => page.items.length === 0}
      empty={
        <EmptyState
          compact
          icon={CalendarClock}
          title="Важных событий пока нет"
          description={
            sparse && dataSince
              ? `Сбор идёт с ${formatDayMonth(dataSince)}. Здесь появятся освободившиеся и сданные боксы, заметные изменения цен и новые акции.`
              : 'Здесь появляются освободившиеся и сданные боксы, заметные изменения цен и новые акции.'
          }
          className={cn('rounded-xl border border-line bg-surface', className)}
        />
      }
    >
      {(page, { stale }) => <FeedStrip events={page.items} now={now} stale={stale} className={className} />}
    </QueryState>
  )
}

function FeedStrip({
  events,
  now,
  stale,
  className,
}: {
  events: StorageEvent[]
  now: Date
  stale: boolean
  className?: string
}) {
  const items = useMemo(() => collapseEventPairs(events).slice(0, FEED_LIMIT), [events])
  return (
    <ul className={cn(PANEL, 'transition-opacity', stale && 'opacity-60', className)}>
      {items.map((event) => (
        <FeedChip key={event.id} event={event} now={now} />
      ))}
    </ul>
  )
}

function FeedChip({ event, now }: { event: StorageEvent; now: Date }) {
  const d = describeEvent(event)
  return (
    <li className="min-w-0 bg-surface">
      <Link
        to={`/facilities/${encodeURIComponent(event.facility_key)}`}
        className="focus-ring flex h-full min-h-[6.25rem] items-start gap-2.5 p-4 transition-colors duration-150 hover:bg-surface-2"
      >
        <EventIcon type={event.type} tone={d.tone} direction={d.direction} size="sm" className="mt-px" />
        <span className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="line-clamp-2 text-[13px] leading-5 text-fg">{d.text}</span>
          <span className="truncate text-xs leading-4 text-fg-3">{event.facility_name}</span>
          <time
            dateTime={event.detected_at}
            title={formatDateTime(event.detected_at, now)}
            className="num mt-auto text-xs leading-4 text-fg-3"
          >
            {formatDayHeading(event.detected_at, now)}, {formatTime(event.detected_at)}
          </time>
        </span>
      </Link>
    </li>
  )
}

function FeedSkeleton({ className }: { className?: string }) {
  return (
    <div className={cn(PANEL, className)} role="status" aria-label="Загрузка событий">
      {Array.from({ length: FEED_LIMIT }, (_, i) => (
        <div key={i} className="flex min-h-[6.25rem] items-start gap-2.5 bg-surface p-4" aria-hidden>
          <Skeleton className="size-6 shrink-0 rounded-lg" />
          <div className="flex-1 space-y-1.5">
            <Skeleton className="h-3.5" style={{ width: `${88 - i * 7}%` }} />
            <Skeleton className="h-3 w-3/5" />
            <Skeleton className="h-3 w-2/5" />
          </div>
        </div>
      ))}
    </div>
  )
}
