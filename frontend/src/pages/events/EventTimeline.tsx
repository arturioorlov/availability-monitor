/**
 * Day-grouped event timeline for /events. Each day is a sticky heading with the day's demand
 * signal (freed / taken) above a hairline list. Rows read as plain Russian sentences; the
 * facility name links to its page. Baseline events of a day collapse into one disclosure row.
 */
import { ArrowDownRight, ArrowUpRight, ChevronDown } from 'lucide-react'
import { useId, useState } from 'react'
import { Link } from 'react-router-dom'

import type { StorageEvent } from '@/api/types'
import { EventIcon } from '@/components/ui/event-icon'
import { Skeleton } from '@/components/ui/skeleton'
import { cn } from '@/lib/cn'
import { describeEvent } from '@/lib/event-text'
import { formatCount, formatDayHeading, formatDayMonth, formatInt, formatTime, pluralRu } from '@/lib/format'
import { districtLabel, EVENT_GROUP_LABELS, EVENT_TYPE_GROUP } from '@/lib/i18n'

import type { TimelineBaselineItem, TimelineDay, TimelineEventItem } from './events-model'

export interface EventTimelineProps {
  days: readonly TimelineDay[]
  /** Previous results are shown while new filters load. */
  stale?: boolean
  /** district key → name_ru from the API (falls back to registry labels). */
  districtNames?: ReadonlyMap<string, string>
  now: Date
  /** Expand collapsed baseline groups from the start. */
  baselineExpanded?: boolean
}

export function EventTimeline({ days, stale, districtNames, now, baselineExpanded = false }: EventTimelineProps) {
  const districtName = (key: string) => districtNames?.get(key) ?? districtLabel(key)
  return (
    <div
      className={cn('space-y-6 transition-opacity duration-200', stale && 'opacity-60')}
      aria-busy={stale || undefined}
    >
      {days.map((day) => (
        <DaySection
          key={day.key}
          day={day}
          now={now}
          districtName={districtName}
          baselineExpanded={baselineExpanded}
        />
      ))}
    </div>
  )
}

function DaySection({
  day,
  now,
  districtName,
  baselineExpanded,
}: {
  day: TimelineDay
  now: Date
  districtName: (key: string) => string
  baselineExpanded: boolean
}) {
  const headingId = useId()
  const heading = formatDayHeading(day.at, now)
  const relative = heading === 'Сегодня' || heading === 'Вчера'
  return (
    <section aria-labelledby={headingId} className="space-y-2">
      <div
        className={cn(
          'sticky top-[var(--header-h)] z-10 -mx-4 flex flex-wrap items-baseline gap-x-3 gap-y-1 px-4 py-2 sm:-mx-6 sm:px-6 lg:-mx-8 lg:px-8',
          'bg-[color-mix(in_oklab,var(--canvas)_92%,transparent)] backdrop-blur-md',
        )}
      >
        <h2 id={headingId} className="text-sm font-semibold tracking-[-0.01em] text-fg">
          {heading}
          {relative && (
            <span className="ml-2 font-normal text-fg-3">
              <span className="sr-only">, </span>
              {formatDayMonth(day.at)}
            </span>
          )}
        </h2>
        <DayStats day={day} />
      </div>
      <ol className="overflow-hidden rounded-xl border border-line bg-surface">
        {day.items.map((item, index) => (
          <li key={item.key} className={cn(index > 0 && 'border-t border-line')}>
            {item.kind === 'event' ? (
              <EventRow item={item} districtName={districtName} />
            ) : (
              <BaselineRow item={item} districtName={districtName} defaultOpen={baselineExpanded} />
            )}
          </li>
        ))}
      </ol>
    </section>
  )
}

/** "↗ освободилось 3 · ↘ сдано 5 · 14 событий" — the day's demand signal, text first, colour second. */
function DayStats({ day }: { day: TimelineDay }) {
  return (
    <p className="num ml-auto flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-fg-3">
      {day.freed > 0 && (
        <span className="inline-flex items-center gap-1">
          <ArrowUpRight className="size-3.5 text-available" aria-hidden />
          освободилось <span className="font-medium text-fg-2">{formatInt(day.freed)}</span>
        </span>
      )}
      {day.taken > 0 && (
        <span className="inline-flex items-center gap-1">
          <ArrowDownRight className="size-3.5 text-soldout" aria-hidden />
          сдано <span className="font-medium text-fg-2">{formatInt(day.taken)}</span>
        </span>
      )}
      <span>{formatCount(day.total, ['событие', 'события', 'событий'])}</span>
    </p>
  )
}

// The trailing track carries real metadata (type group + district) instead of a badge that appeared
// on two thirds of the rows; it is what stops the row content at ~45% of the container.
const ROW_GRID =
  'grid grid-cols-[2rem_minmax(0,1fr)] gap-x-3 px-4 py-3 sm:grid-cols-[2.75rem_2rem_minmax(0,1fr)_minmax(0,16rem)] sm:px-5'

function facilityHref(key: string): string {
  return `/facilities/${encodeURIComponent(key)}`
}

/** Underline on hover/focus only: eleven underlined names per screen read as a dotted texture. */
function FacilityLink({ event, className }: { event: Pick<StorageEvent, 'facility_key' | 'facility_name'>; className?: string }) {
  return (
    <Link
      to={facilityHref(event.facility_key)}
      className={cn(
        'focus-ring rounded-sm text-fg-2 underline-offset-[3px] transition-colors hover:text-fg hover:underline focus-visible:underline',
        className,
      )}
    >
      {event.facility_name}
    </Link>
  )
}

/**
 * Groups worth spotting in a 100-row scan. «каталог» and «доступность» are what the row's own icon
 * and sentence already say, and «каталог» alone sat on nearly every visible row — a chip repeating
 * one value is noise, and it was noise that moved: a wrapping flex let the district's length push
 * the chip's left edge around (1418 / 1550 / 1385 / 1548 px on four consecutive rows).
 */
const NOTABLE_GROUPS = new Set(['prices', 'promos', 'service'])

/** Right-hand metadata: what kind of change it was, and where. Two fixed slots, two clean edges. */
function EventMeta({ event, districtName }: { event: StorageEvent; districtName: (key: string) => string }) {
  const group = EVENT_TYPE_GROUP[event.type as keyof typeof EVENT_TYPE_GROUP]
  const chip = group && NOTABLE_GROUPS.has(group) ? EVENT_GROUP_LABELS[group].toLowerCase() : null
  return (
    <span className="grid grid-cols-[5rem_11rem] items-center justify-items-end gap-x-2 text-[13px] leading-5 text-fg-3">
      <span className="min-w-0 truncate">
        {chip && <span className="inline-block max-w-full truncate rounded-md border border-line px-1.5 py-0.5 text-[11px] leading-4">{chip}</span>}
      </span>
      <span className="min-w-0 truncate">{districtName(event.district_key)}</span>
    </span>
  )
}

export function EventRow({ item, districtName }: { item: TimelineEventItem; districtName: (key: string) => string }) {
  const { event, description } = item
  const time = formatTime(event.detected_at)
  // Emphasis is inverted: «Важное» sat on 63 of 96 rows and carried nothing. The minority — everything
  // that is not major — is de-emphasised instead, and the icon fades with it.
  const major = event.severity === 'major'
  return (
    <div className={ROW_GRID}>
      <time dateTime={event.detected_at} className="num hidden pt-1.5 text-[13px] text-fg-3 sm:block">
        {time}
      </time>
      <EventIcon
        type={event.type}
        tone={description.tone}
        direction={description.direction}
        className={cn('mt-0.5', !major && 'opacity-60')}
      />
      <div className="min-w-0">
        <p className={cn('break-words text-sm leading-6', major ? 'font-medium text-fg' : 'text-fg-2')}>
          {description.text}
        </p>
        <p className="mt-0.5 text-[13px] leading-5 text-fg-3">
          <time dateTime={event.detected_at} className="num mr-1.5 sm:hidden">
            {time}
          </time>
          <span aria-hidden className="mr-1.5 sm:hidden">
            ·
          </span>
          <FacilityLink event={event} />
        </p>
        {/* Its own line on mobile. An inline « · » separator that is free to wrap put the middot at
            the START of the next line («· districts_3»), an orphan with nothing before it. */}
        <p className="text-[13px] leading-5 text-fg-3 sm:hidden">{districtName(event.district_key)}</p>
      </div>
      <div className="hidden pt-1 sm:block">
        <EventMeta event={event} districtName={districtName} />
      </div>
    </div>
  )
}

export function BaselineRow({
  item,
  districtName,
  defaultOpen = false,
}: {
  item: TimelineBaselineItem
  districtName: (key: string) => string
  defaultOpen?: boolean
}) {
  const [open, setOpen] = useState(defaultOpen)
  const listId = useId()
  const time = formatTime(item.latestAt)
  const facilities = `${formatInt(item.facilities)} ${pluralRu(item.facilities, ['площадке', 'площадках', 'площадках'])}`
  const totals =
    item.listings != null
      ? `${formatCount(item.listings, ['позиция', 'позиции', 'позиций'])} в каталогах, свободно ${formatInt(item.available ?? 0)}`
      : null

  return (
    <div>
      <div className={ROW_GRID}>
        <time dateTime={item.latestAt} className="num hidden pt-1.5 text-[13px] text-fg-3 sm:block">
          {time}
        </time>
        <EventIcon type="baseline" tone="neutral" className="mt-0.5" />
        <div className="min-w-0">
          <button
            type="button"
            aria-expanded={open}
            aria-controls={listId}
            onClick={() => setOpen((v) => !v)}
            className="focus-ring -mx-1 inline-flex items-center gap-1.5 rounded-md px-1 text-left text-sm leading-6 text-fg-2 transition-colors hover:text-fg"
          >
            <span>Начало наблюдения на {facilities}</span>
            <ChevronDown
              className={cn('size-4 shrink-0 text-fg-3 transition-transform duration-200 ease-out', open && 'rotate-180')}
              aria-hidden
            />
          </button>
          <p className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-[13px] leading-5 text-fg-3">
            <time dateTime={item.latestAt} className="num sm:hidden">
              {time}
            </time>
            <span aria-hidden className="sm:hidden">
              ·
            </span>
            <span>{totals ?? 'Первый обход сайтов'}</span>
          </p>
        </div>
        <span className="hidden sm:block" />
      </div>
      <ul
        id={listId}
        hidden={!open}
        className="animate-fade-in border-t border-dashed border-line bg-inset py-2 pl-[3.75rem] pr-4 sm:pl-[calc(1.25rem+2.75rem+0.75rem+2rem+0.75rem)] sm:pr-5"
      >
        {item.events.map((event) => (
          <BaselineEntry key={event.id} event={event} districtName={districtName} />
        ))}
      </ul>
    </div>
  )
}

function BaselineEntry({ event, districtName }: { event: StorageEvent; districtName: (key: string) => string }) {
  const listings = typeof event.new_value?.listings === 'number' ? event.new_value.listings : null
  const available = typeof event.new_value?.available === 'number' ? event.new_value.available : null
  const stats =
    listings != null
      ? `${formatCount(listings, ['позиция', 'позиции', 'позиций'])}, свободно ${formatInt(available ?? 0)}`
      : describeEvent(event).text
  return (
    <li className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 py-1.5 text-[13px] leading-5">
      <FacilityLink event={event} className="font-medium" />
      <span className="text-fg-3">{districtName(event.district_key)}</span>
      <span className="num ml-auto text-fg-2">{stats}</span>
    </li>
  )
}

/** Placeholder matching the timeline layout (two days). */
export function TimelineSkeleton() {
  return (
    <div role="status" aria-label="Загрузка событий" className="space-y-6">
      {[5, 3].map((rows, d) => (
        <div key={d} className="space-y-2" aria-hidden>
          <div className="flex items-center justify-between py-2">
            <Skeleton className="h-4 w-36" />
            <Skeleton className="h-3 w-40" />
          </div>
          <div className="overflow-hidden rounded-xl border border-line bg-surface">
            {Array.from({ length: rows }, (_, r) => (
              <div key={r} className={cn('flex items-start gap-3 px-4 py-3 sm:px-5', r > 0 && 'border-t border-line')}>
                <Skeleton className="mt-1.5 hidden h-3 w-9 sm:block" />
                <Skeleton className="size-8 shrink-0 rounded-lg" />
                <div className="min-w-0 flex-1 space-y-2 pt-1">
                  <Skeleton className="h-3.5" style={{ width: `${62 - ((r * 13) % 25)}%` }} />
                  <Skeleton className="h-3" style={{ width: `${34 + ((r * 7) % 15)}%` }} />
                </div>
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  )
}
