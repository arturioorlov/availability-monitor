/**
 * "/" Обзор рынка (dashboard spec §4.2).
 *
 *   meta line (coverage, history start, last snapshot) + "данных пока мало" note while history is young
 *   KPI panel ........................ /api/analytics/summary (+ total free-units trend)
 *   map of Example City ................... /api/overview + facility_states from the summary
 *   latest major events (strip) ...... /api/events?severity=major
 *   districts (demand, facilities) ... /api/overview + /api/analytics/districts/timeseries
 *
 * Every block owns its loading skeleton, error-with-retry and empty states, so one failing
 * endpoint never blanks the page. With no facilities at all the page shows a single empty state.
 */
import { ArrowRight, Warehouse } from 'lucide-react'
import { useCallback, useMemo, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'

import { useAnalyticsSummary, useDistrictsTimeseries, useEvents, useOverview } from '@/api/hooks'
import type { DistrictsTimeseriesParams, EventsParams } from '@/api/keys'
import type { AnalyticsSummary, DistrictTimeseries } from '@/api/types'
import { Button } from '@/components/ui/button'
import { Section } from '@/components/ui/layout'
import { QueryState, type QueryLike } from '@/components/ui/query-state'
import { RelativeTime } from '@/components/ui/relative-time'
import { Callout, DataSparseNotice, EmptyState, ErrorState } from '@/components/ui/states'
import { formatCount, formatDayMonth, formatInt, pluralRu } from '@/lib/format'
import { useMediaQuery, useNow } from '@/lib/hooks'

import { DistrictCard, DistrictCardSkeleton, type TrendStatus } from './DistrictCard'
import { KpiStrip, KpiStripSkeleton } from './KpiStrip'
import { FEED_LIMIT, MajorEventsFeed } from './MajorEventsFeed'
import {
  DISTRICT_PREPOSITIONAL_FORMS,
  FACILITY_FORMS,
  buildDistricts,
  districtTrend,
  totalUnitsTrend,
  trendQueryParams,
} from './overview-model'
import { MapSkeleton, MapUnavailable, OverviewMap } from './OverviewMap'

/** A few extra events so that collapsed duplicate pairs still leave a full feed. */
const FEED_PARAMS: EventsParams = { severity: ['major'], limit: FEED_LIMIT + 8 }
const DAY_TREND: DistrictsTimeseriesParams = { bucket: 'day' }
/** Below this much history the page says "данных пока мало". */
const SPARSE_HISTORY_DAYS = 3
const SURFACE = 'rounded-xl border border-line bg-surface'

export default function OverviewPage() {
  const now = useNow(60_000)
  const wide = useMediaQuery('(min-width: 640px)')
  const mapHeight = wide ? 440 : 380

  const summary = useAnalyticsSummary()
  const overview = useOverview()
  const events = useEvents(FEED_PARAMS)

  // The trend resolution depends on how old the history is, so wait for the summary (or fall back
  // to daily buckets if it failed) instead of fetching twice.
  const trendParams = summary.data ? trendQueryParams(summary.data.data_since, now) : summary.isError ? DAY_TREND : null
  const timeseries = useDistrictsTimeseries(trendParams ?? DAY_TREND, { enabled: trendParams !== null })

  const [hoverKey, setHoverKey] = useState<string | null>(null)
  const onHighlight = useCallback((key: string | null) => setHoverKey(key), [])

  const districts = useMemo(
    () => (overview.data ? buildDistricts(overview.data, summary.data) : []),
    [overview.data, summary.data],
  )
  const rows = useMemo(() => districts.flatMap((d) => d.facilities), [districts])
  const districtNames = useMemo(() => Object.fromEntries(districts.map((d) => [d.key, d.name])), [districts])
  const seriesByDistrict = useMemo(() => {
    const map = new Map<string, DistrictTimeseries>()
    for (const s of timeseries.data?.districts ?? []) map.set(s.key, s)
    return map
  }, [timeseries.data])
  const totalTrend = useMemo(() => totalUnitsTrend(timeseries.data), [timeseries.data])

  const trendStatus: TrendStatus = timeseries.data ? 'ready' : timeseries.isError ? 'error' : 'loading'
  const historyDays = summary.data?.data_since ? (now.getTime() - Date.parse(summary.data.data_since)) / 86_400_000 : null
  const sparse = historyDays != null && historyDays < SPARSE_HISTORY_DAYS

  const noFacilities = overview.data ? districts.length === 0 : summary.data?.facilities_total_monitored === 0
  if (noFacilities) {
    return (
      <EmptyState
        icon={Warehouse}
        title="Площадки ещё не добавлены"
        description="Когда в реестре появятся площадки и пройдут первые сборы, здесь будут карта, районы и показатели рынка."
        action={
          <Button asChild variant="secondary" size="sm">
            <Link to="/collection">Сбор данных</Link>
          </Button>
        }
        className={SURFACE}
      />
    )
  }

  return (
    <div className="space-y-8">
      <div className="space-y-4">
        {summary.data && <OverviewMeta summary={summary.data} districtCount={districts.length} sparse={sparse} />}
        <section aria-labelledby="overview-kpi-heading">
          <h2 id="overview-kpi-heading" className="sr-only">
            Ключевые показатели
          </h2>
          <Block query={summary} skeleton={<KpiStripSkeleton />} errorTitle="Не удалось загрузить показатели">
            {(s) => <KpiStrip summary={s} totalTrend={totalTrend} districtNames={districtNames} now={now} />}
          </Block>
        </section>
      </div>

      <section aria-labelledby="overview-map-heading">
        <h2 id="overview-map-heading" className="sr-only">
          Карта площадок
        </h2>
        {overview.data ? (
          <OverviewMap rows={rows} highlightKey={hoverKey} height={mapHeight} />
        ) : overview.isError ? (
          <MapUnavailable height={mapHeight} />
        ) : (
          <MapSkeleton height={mapHeight} />
        )}
      </section>

      <Section title="Последние важные события" actions={<MoreLink to="/events">Все события</MoreLink>}>
        <MajorEventsFeed query={events} dataSince={summary.data?.data_since} sparse={sparse} now={now} />
      </Section>

      <Section title="Районы" actions={<MoreLink to="/facilities">Все площадки</MoreLink>}>
        <Block
          query={overview}
          errorTitle="Не удалось загрузить площадки"
          skeleton={
            <div className="space-y-3" role="status" aria-label="Загрузка районов">
              <DistrictCardSkeleton rows={4} />
              <DistrictCardSkeleton rows={3} />
            </div>
          }
        >
          {() => (
            <div className="space-y-3">
              {districts.map((d) => (
                <DistrictCard
                  key={d.key}
                  district={d}
                  trend={districtTrend(seriesByDistrict.get(d.key), d.knownFacilities > 0)}
                  trendStatus={trendStatus}
                  onRetryTrend={() => void timeseries.refetch()}
                  retryingTrend={timeseries.isFetching}
                  highlightKey={hoverKey}
                  onHighlight={onHighlight}
                  now={now}
                />
              ))}
            </div>
          )}
        </Block>
      </Section>
    </div>
  )
}

/** QueryState whose first-load error sits on a card surface like the content it replaces. */
function Block<T>({
  query,
  skeleton,
  errorTitle,
  children,
}: {
  query: QueryLike<T>
  skeleton: ReactNode
  errorTitle: string
  children: (data: T) => ReactNode
}) {
  if (query.data === undefined && query.isError) {
    return (
      <ErrorState
        compact
        title={errorTitle}
        error={query.error}
        onRetry={() => void query.refetch()}
        retrying={query.isFetching}
        className={SURFACE}
      />
    )
  }
  return (
    <QueryState query={query} skeleton={skeleton}>
      {(data) => children(data)}
    </QueryState>
  )
}

/** Interactive text is one of the two jobs the brand accent keeps (the other is the focus ring). */
function MoreLink({ to, children }: { to: string; children: ReactNode }) {
  return (
    // 28px tall is under the 44px thumb minimum; the padding grows the hit area without moving the
    // text, and the negative margin keeps the section header's baseline where it was.
    <Button asChild variant="ghost" size="xs" className="-my-2.5 h-auto py-2.5 text-accent hover:text-accent-hover">
      <Link to={to}>
        {children}
        <ArrowRight aria-hidden />
      </Link>
    </Button>
  )
}

function OverviewMeta({
  summary: s,
  districtCount,
  sparse,
}: {
  summary: AnalyticsSummary
  districtCount: number
  sparse: boolean
}) {
  if (!s.last_snapshot_at) {
    return (
      <Callout title="Сбор данных ещё не начался">
        Показатели появятся после первого запуска источников. Состояние сборщиков — в разделе{' '}
        <Link to="/collection" className="focus-ring rounded text-accent underline-offset-4 hover:underline">
          «Сбор данных»
        </Link>
        .
      </Callout>
    )
  }
  return (
    <div className="space-y-2">
      {/* Each separator belongs to the item it precedes, so a wrap never leaves a dangling «·». */}
      <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[13px] leading-5 text-fg-3">
        <span>
          {formatCount(s.facilities_total_monitored, FACILITY_FORMS)}
          {districtCount > 0 && ` в ${formatInt(districtCount)} ${pluralRu(districtCount, DISTRICT_PREPOSITIONAL_FORMS)}`}
        </span>
        {s.data_since && (
          <span>
            <span aria-hidden className="mr-2">
              ·
            </span>
            история с {formatDayMonth(s.data_since)}
          </span>
        )}
        <span>
          <span aria-hidden className="mr-2">
            ·
          </span>
          последний снимок <RelativeTime value={s.last_snapshot_at} />
        </span>
      </p>
      {sparse && <DataSparseNotice variant="inline" since={s.data_since} />}
    </div>
  )
}
