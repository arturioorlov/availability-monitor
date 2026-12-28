/**
 * Facility events timeline: human Russian sentences grouped by day, newest first, "Показать ещё".
 * Service events (baseline) are hidden by default. Events about a known listing open its history drawer.
 */
import { CalendarClock } from 'lucide-react'
import { useMemo, useState } from 'react'

import { useInfiniteEvents } from '@/api/hooks'
import type { Listing, StorageEvent } from '@/api/types'
import { Button } from '@/components/ui/button'
import { EventIcon } from '@/components/ui/event-icon'
import { QueryState } from '@/components/ui/query-state'
import { Switch } from '@/components/ui/separator'
import { Skeleton } from '@/components/ui/skeleton'
import { EmptyState } from '@/components/ui/states'
import { cn } from '@/lib/cn'
import { collapseEventPairs, describeEvent } from '@/lib/event-text'
import { formatCount, formatTime } from '@/lib/format'

import { PanelHeader } from './parts'
import { groupByOsloDay, NON_SERVICE_EVENT_TYPES } from './timeline'

const PAGE_SIZE = 25

export interface FacilityEventsProps {
  facilityKey: string
  listingsById: ReadonlyMap<number, Listing>
  onOpenListing: (listingId: number) => void
  now: Date
  className?: string
}

export function FacilityEvents({ facilityKey, listingsById, onOpenListing, now, className }: FacilityEventsProps) {
  const [showService, setShowService] = useState(false)
  const params = useMemo(
    () => (showService ? { facility: [facilityKey] } : { facility: [facilityKey], type: NON_SERVICE_EVENT_TYPES }),
    [facilityKey, showService],
  )
  const events = useInfiniteEvents(params, PAGE_SIZE)
  const items = useMemo(() => events.data?.pages.flatMap((p) => p.items) ?? [], [events.data])
  const total = events.data?.pages[0]?.total ?? 0
  const groups = useMemo(() => groupByOsloDay(collapseEventPairs(items), (e) => e.detected_at, now), [items, now])

  return (
    <section className={cn('flex min-w-0 flex-col rounded-xl border border-line bg-surface', className)} aria-labelledby="facility-events-title">
      <PanelHeader
        id="facility-events-title"
        title="События"
        description={events.data && total > 0 ? `${formatCount(total, ['событие', 'события', 'событий'])} за всё время` : 'Что менялось на сайте площадки'}
        actions={
          <div className="flex h-8 items-center gap-2">
            <Switch id="facility-events-service" checked={showService} onCheckedChange={setShowService} />
            <label htmlFor="facility-events-service" className="cursor-pointer text-[13px] text-fg-2">
              Служебные
            </label>
          </div>
        }
      />
      <div className="px-4 pb-4 pt-2 sm:px-5 sm:pb-5">
        <QueryState
          query={events}
          compact
          errorTitle="Не удалось загрузить события"
          skeleton={<EventsSkeleton />}
          isEmpty={(d) => (d.pages[0]?.items.length ?? 0) === 0}
          empty={
            <EmptyState
              compact
              icon={CalendarClock}
              title="Событий пока нет"
              description={
                showService
                  ? 'Сбор ещё не фиксировал изменений по этой площадке.'
                  : 'Освобождения, сдачи, цены и акции появятся здесь, когда что-то изменится на сайте.'
              }
              action={
                !showService ? (
                  <Button variant="ghost" size="sm" onClick={() => setShowService(true)}>
                    Показать служебные
                  </Button>
                ) : undefined
              }
            />
          }
        >
          {(_, { stale }) => (
            <div className={cn('space-y-4 transition-opacity', stale && 'opacity-60')}>
              {groups.map((g) => (
                <section key={g.key} aria-labelledby={`events-day-${g.key}`}>
                  <h3 id={`events-day-${g.key}`} className="mb-1 text-xs font-medium text-fg-3">
                    {g.heading}
                  </h3>
                  <ol className="-mx-2">
                    {g.items.map((e) => (
                      <EventRow key={e.id} event={e} listing={e.listing_id != null ? listingsById.get(e.listing_id) : undefined} onOpenListing={onOpenListing} />
                    ))}
                  </ol>
                </section>
              ))}
              {events.hasNextPage && (
                <Button variant="ghost" size="sm" onClick={() => void events.fetchNextPage()} loading={events.isFetchingNextPage}>
                  Показать ещё ({total - items.length})
                </Button>
              )}
            </div>
          )}
        </QueryState>
      </div>
    </section>
  )
}

function EventRow({
  event,
  listing,
  onOpenListing,
}: {
  event: StorageEvent
  listing: Listing | undefined
  onOpenListing: (id: number) => void
}) {
  const d = describeEvent(event, listing ? { name: listing.name, size_m2: listing.size_m2 } : undefined)
  // Emphasis inverted like /events: majors at full ink, everything else quieter — a marker on two
  // thirds of the rows carried no information.
  const major = event.severity === 'major'
  const body = (
    <>
      <EventIcon type={event.type} tone={d.tone} direction={d.direction} size="sm" className={cn('mt-0.5', !major && 'opacity-60')} />
      <span className="min-w-0 flex-1">
        <span className={cn('num block text-[13px] leading-5', major ? 'font-medium text-fg' : 'text-fg-2')}>{d.text}</span>
        <span className="num block text-xs text-fg-3">
          <time dateTime={event.detected_at}>{formatTime(event.detected_at)}</time>
          <span className="sm:hidden">
            {' · '}
            {d.typeLabel}
          </span>
        </span>
      </span>
      {/* the panel is full-width now: the type group fills the row instead of a 600px void */}
      <span className="hidden shrink-0 pt-0.5 text-[13px] leading-5 text-fg-3 sm:block">{d.typeLabel}</span>
    </>
  )
  const rowClass = 'flex w-full items-start gap-3 rounded-lg px-2 py-2 text-left'
  return (
    <li>
      {listing ? (
        <button
          type="button"
          onClick={() => onOpenListing(listing.id)}
          className={cn(rowClass, 'focus-ring transition-colors hover:bg-surface-2')}
        >
          {body}
          <span className="sr-only">Открыть историю позиции</span>
        </button>
      ) : (
        <div className={rowClass}>{body}</div>
      )}
    </li>
  )
}

function EventsSkeleton() {
  return (
    <div className="space-y-3" aria-hidden>
      <Skeleton className="h-3 w-20" />
      {Array.from({ length: 5 }, (_, i) => (
        <div key={i} className="flex gap-3">
          <Skeleton className="size-6 rounded-lg" />
          <div className="flex-1 space-y-1.5">
            <Skeleton className="h-3.5" style={{ width: `${80 - i * 8}%` }} />
            <Skeleton className="h-3 w-24" />
          </div>
        </div>
      ))}
    </div>
  )
}
