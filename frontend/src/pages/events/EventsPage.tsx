/**
 * /events — лента событий (spec §4.4).
 *
 * Day-grouped timeline of human Russian sentences, filters (район, площадка, тип, важность) kept in
 * the URL so links can be shared, baseline events collapsed, infinite scroll with a "Показать ещё"
 * button as the keyboard / no-IntersectionObserver fallback. Every event links to its facility.
 */
import { CalendarClock, FilterX, History, RadioTower } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef } from 'react'
import { Link, useSearchParams } from 'react-router-dom'

import { isApiError } from '@/api/client'
import { useAnalyticsSummary, useInfiniteEvents, useOverview } from '@/api/hooks'
import type { EventGroup } from '@/api/types'
import { BackToTop } from '@/components/ui/back-to-top'
import { Button } from '@/components/ui/button'
import { FilterBar, FilterField } from '@/components/ui/layout'
import { MultiSelect } from '@/components/ui/multi-select'
import { QueryState, type QueryLike } from '@/components/ui/query-state'
import { Select } from '@/components/ui/select'
import { Callout, EmptyState } from '@/components/ui/states'
import { daysSince, formatCount, formatDayMonth, formatInt } from '@/lib/format'
import { useNow } from '@/lib/hooks'
import { EVENT_GROUP_LABELS, EVENT_GROUPS } from '@/lib/i18n'

import {
  buildEventsParams,
  buildFacilityCatalog,
  buildTimeline,
  countActiveFilters,
  effectiveDistricts,
  effectiveFacilities,
  EMPTY_EVENT_FILTERS,
  FALLBACK_DISTRICTS,
  onlyBaselineEvents,
  parseEventFilters,
  pruneFacilitiesForDistricts,
  SEVERITY_FILTER_OPTIONS,
  writeEventFilters,
  type EventFilters,
  type SeverityFilter,
} from './events-model'
import { EventsPulse } from './EventsPulse'
import { EventTimeline, TimelineSkeleton } from './EventTimeline'

const PAGE_SIZE = 50
/** History younger than this shows the "данных пока мало" callout. */
const SPARSE_HISTORY_DAYS = 3

const GROUP_HINTS: Record<EventGroup, string> = {
  availability: 'освободилось, сдано, даты',
  prices: 'изменения цен',
  promos: 'начало и конец акций',
  catalog: 'новые и пропавшие позиции',
  service: 'начало наблюдения',
}

function useEventFilters() {
  const [params, setParams] = useSearchParams()
  const filters = useMemo(() => parseEventFilters(params), [params])
  const update = useCallback(
    (patch: Partial<EventFilters>) => setParams((prev) => writeEventFilters(prev, patch), { replace: true }),
    [setParams],
  )
  return { filters, update }
}

export default function EventsPage() {
  const { filters, update } = useEventFilters()
  const now = useNow(60_000)

  const overview = useOverview()
  const summary = useAnalyticsSummary()
  const catalog = useMemo(() => buildFacilityCatalog(overview.data), [overview.data])

  const params = useMemo(() => buildEventsParams(filters, catalog), [filters, catalog])
  const events = useInfiniteEvents(params, PAGE_SIZE)

  const items = useMemo(() => events.data?.pages.flatMap((p) => p.items) ?? [], [events.data])
  const pages = events.data?.pages
  const total = pages && pages.length > 0 ? pages[pages.length - 1].total : null
  const serviceOnly = filters.groups.length === 1 && filters.groups[0] === 'service'
  const days = useMemo(() => buildTimeline(items, { collapseBaseline: !serviceOnly }), [items, serviceOnly])

  // stale keys from old links (unknown facility, facility outside the district) are not sent, so not counted
  const activeCount = countActiveFilters({
    ...filters,
    districts: effectiveDistricts(filters, catalog),
    facilities: effectiveFacilities(filters, catalog),
  })
  const reset = () => update(EMPTY_EVENT_FILTERS)

  // ---- filter options ----------------------------------------------------------------------
  const districtOptions = (catalog?.districts ?? FALLBACK_DISTRICTS).map((d) => ({ value: d.key, label: d.name }))
  const facilityOptions = (catalog?.facilities ?? [])
    .filter((f) => filters.districts.length === 0 || filters.districts.includes(f.districtKey))
    .filter((f) => f.active || filters.facilities.includes(f.key))
    .map((f) => ({
      value: f.key,
      label: (
        <span className="flex min-w-0 flex-col">
          <span className="truncate">{f.name}</span>
          {filters.districts.length !== 1 && <span className="truncate text-xs text-fg-3">{f.districtName}</span>}
        </span>
      ),
      text: f.name,
    }))
  const groupOptions = EVENT_GROUPS.map((g) => ({
    value: g,
    label: (
      <span className="flex min-w-0 flex-col">
        <span>{EVENT_GROUP_LABELS[g]}</span>
        <span className="truncate text-xs text-fg-3">{GROUP_HINTS[g]}</span>
      </span>
    ),
    text: EVENT_GROUP_LABELS[g],
  }))

  // ---- sparse history ------------------------------------------------------------------------
  const historyDays = daysSince(summary.data?.data_since ?? null, now)
  const baselineOnly = activeCount === 0 && onlyBaselineEvents(items)
  const youngHistory = historyDays != null && historyDays < SPARSE_HISTORY_DAYS
  const showSparse = events.data !== undefined && items.length > 0 && (baselineOnly || (activeCount === 0 && youngHistory))
  const since = summary.data?.data_since ?? items[items.length - 1]?.detected_at ?? null

  const unknownFilterKey = events.isError && isApiError(events.error) && events.error.isNotFound && activeCount > 0
  const { fetchNextPage } = events
  const loadMore = useCallback(() => void fetchNextPage(), [fetchNextPage])
  // A failed "next page" keeps the loaded events; the footer reports it, not a second banner on top.
  const eventsQuery: QueryLike<NonNullable<typeof events.data>> = {
    data: events.data,
    isPending: events.isPending,
    isError: events.isError && !events.isFetchNextPageError,
    error: events.error,
    isFetching: events.isFetching && !events.isFetchingNextPage,
    isPlaceholderData: events.isPlaceholderData,
    refetch: events.refetch,
  }

  return (
    <div className="space-y-5">
      <EventsPulse summary={summary} />

      <FilterBar
        activeCount={activeCount}
        onReset={reset}
        summary={
          total
            ? activeCount > 0
              ? `найдено ${formatCount(total, ['событие', 'события', 'событий'])}`
              : `всего ${formatCount(total, ['событие', 'события', 'событий'])}`
            : null
        }
      >
        <FilterField label="Район">
          <MultiSelect
            aria-label="Район"
            allLabel="Все районы"
            size="sm"
            value={filters.districts}
            options={districtOptions}
            onValueChange={(districts) =>
              update({ districts, facilities: pruneFacilitiesForDistricts(filters.facilities, districts, catalog) })
            }
          />
        </FilterField>
        <FilterField label="Площадка">
          <MultiSelect
            aria-label="Площадка"
            allLabel={overview.isPending ? 'Загрузка…' : 'Все площадки'}
            size="sm"
            value={filters.facilities}
            options={facilityOptions}
            onValueChange={(facilities) => update({ facilities })}
          />
        </FilterField>
        <FilterField label="Тип события">
          <MultiSelect<EventGroup>
            aria-label="Тип события"
            allLabel="Все типы"
            size="sm"
            value={filters.groups}
            options={groupOptions}
            onValueChange={(groups) => update({ groups })}
          />
        </FilterField>
        <FilterField label="Важность">
          <Select<SeverityFilter>
            aria-label="Важность"
            size="sm"
            value={filters.severity}
            options={SEVERITY_FILTER_OPTIONS}
            onValueChange={(severity) => update({ severity })}
          />
        </FilterField>
      </FilterBar>

      {showSparse && (
        <Callout tone="info" icon={History} title="Данных пока мало">
          {baselineOnly ? (
            <>
              История копится с {formatDayMonth(since)}: пока зафиксировано только начало наблюдения. Освобождения, сдачи и
              изменения цен появятся здесь после следующих обходов сайтов.
            </>
          ) : (
            <>События копятся с {formatDayMonth(since)} — картина спроса станет яснее через несколько дней.</>
          )}
        </Callout>
      )}

      {unknownFilterKey ? (
        <EmptyState
          icon={FilterX}
          title="Площадка или район из ссылки не найдены"
          description="Возможно, ссылка устарела. Сбросьте фильтры, чтобы увидеть все события."
          action={
            <Button variant="secondary" size="sm" onClick={reset}>
              Сбросить фильтры
            </Button>
          }
        />
      ) : (
        <QueryState
          query={eventsQuery}
          skeleton={<TimelineSkeleton />}
          isEmpty={(d) => d.pages.every((p) => p.items.length === 0)}
          empty={
            activeCount > 0 ? (
              <EmptyState
                icon={FilterX}
                title="Нет событий по выбранным фильтрам"
                description="Попробуйте другой район, тип события или важность."
                action={
                  <Button variant="secondary" size="sm" onClick={reset}>
                    Сбросить фильтры
                  </Button>
                }
              />
            ) : (
              <EmptyState
                icon={CalendarClock}
                title="Событий пока нет"
                description="События появляются, когда при обходе сайтов меняется наличие, цены или акции. Первый обход каждой площадки отмечается как «Начало наблюдения»."
                action={
                  <Button asChild variant="secondary" size="sm">
                    <Link to="/collection">
                      <RadioTower aria-hidden />
                      Сбор данных
                    </Link>
                  </Button>
                }
              />
            )
          }
        >
          {(_, { stale }) => (
            <div className="space-y-4">
              <EventTimeline
                days={days}
                stale={stale}
                now={now}
                districtNames={catalog?.districtNames}
                baselineExpanded={serviceOnly}
              />
              <TimelineFooter
                loaded={items.length}
                total={total}
                hasNextPage={events.hasNextPage}
                loading={events.isFetchingNextPage}
                failed={events.isFetchNextPageError}
                onLoadMore={loadMore}
              />
              <BackToTop />
            </div>
          )}
        </QueryState>
      )}
    </div>
  )
}

interface TimelineFooterProps {
  loaded: number
  total: number | null
  hasNextPage: boolean
  loading: boolean
  failed: boolean
  onLoadMore: () => void
}

/** Auto-loads the next page when the sentinel scrolls near; the button covers keyboard users and errors. */
function TimelineFooter({ loaded, total, hasNextPage, loading, failed, onLoadMore }: TimelineFooterProps) {
  const sentinel = useRef<HTMLDivElement>(null)
  const autoLoad = hasNextPage && !loading && !failed

  useEffect(() => {
    const node = sentinel.current
    if (!node || !autoLoad || typeof IntersectionObserver === 'undefined') return
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) onLoadMore()
      },
      { rootMargin: '0px 0px 600px 0px' },
    )
    observer.observe(node)
    return () => observer.disconnect()
    // `loaded` re-arms the observer after each page so a short page keeps loading.
  }, [autoLoad, onLoadMore, loaded])

  if (!hasNextPage) {
    if (total == null || total <= PAGE_SIZE) return null
    return <p className="num px-1 text-[13px] text-fg-3">Показаны все {formatCount(total, ['событие', 'события', 'событий'])}.</p>
  }

  return (
    <div ref={sentinel} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-1">
      <Button variant="secondary" size="sm" onClick={onLoadMore} loading={loading}>
        {failed ? 'Повторить загрузку' : 'Показать ещё'}
      </Button>
      <span className="num text-[13px] text-fg-3" aria-live="polite">
        {failed
          ? 'Не удалось загрузить следующие события.'
          : `Показано ${formatInt(loaded)} из ${formatInt(total ?? loaded)}`}
      </span>
    </div>
  )
}
