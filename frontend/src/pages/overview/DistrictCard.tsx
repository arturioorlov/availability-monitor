/**
 * District card (spec §4.2): demand pressure, free units now, share of taken listings, an
 * availability sparkline, and the district's facilities with availability bars and sold-out badges.
 * Hovering or focusing a facility row highlights its marker on the map (onHighlight).
 */
import { CircleCheck, CircleHelp, History, RefreshCw } from 'lucide-react'
import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'

import { Sparkline } from '@/components/charts/Sparkline'
import { Badge } from '@/components/ui/badge'
import { AvailabilityBar } from '@/components/ui/layout'
import { Skeleton } from '@/components/ui/skeleton'
import { StatusBadge } from '@/components/ui/status-badge'
import { Tooltip } from '@/components/ui/tooltip'
import { cn } from '@/lib/cn'
import { DEMAND_LABELS, type DemandLevel } from '@/lib/facility-state'
import { EMPTY, formatCount, formatDate, formatDelta, formatInt, formatPercent, pluralRu } from '@/lib/format'
import type { StatusTone } from '@/lib/i18n'

import {
  BOX_FORMS,
  FACILITY_FORMS,
  LISTING_GENITIVE_FORMS,
  districtFreeSummary,
  facilityDataNote,
  trendWindowLabel,
  type DistrictModel,
  type FacilityRow,
  type TrendModel,
} from './overview-model'

export type TrendStatus = 'loading' | 'error' | 'ready'

export interface DistrictCardProps {
  district: DistrictModel
  trend?: TrendModel
  trendStatus: TrendStatus
  onRetryTrend?: () => void
  retryingTrend?: boolean
  highlightKey?: string | null
  onHighlight?: (key: string | null) => void
  now?: Date
}

export function DistrictCard({
  district: d,
  trend,
  trendStatus,
  onRetryTrend,
  retryingTrend,
  highlightKey,
  onHighlight,
  now = new Date(),
}: DistrictCardProps) {
  const headingId = `district-${d.key}`
  const known = d.knownFacilities > 0
  const free = districtFreeSummary(d)
  const taken = d.listingsPresent - d.listingsAvailable
  const soldOutFacilities = d.counts.soldout

  return (
    <article aria-labelledby={headingId} className="overflow-hidden rounded-xl border border-line bg-surface">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2 px-4 pt-4 sm:px-5 sm:pt-5">
        <div className="min-w-0">
          <h3 id={headingId} className="text-[15px] font-semibold leading-6 tracking-[-0.01em] text-fg">
            {d.name}
          </h3>
          <p className="text-[13px] leading-5 text-fg-3">
            {formatCount(d.facilities.length, FACILITY_FORMS)}
            {soldOutFacilities > 0 &&
              ` · ${soldOutFacilities} ${pluralRu(soldOutFacilities, ['заполнена', 'заполнены', 'заполнены'])} полностью`}
          </p>
        </div>
        <DemandGauge district={d} />
      </div>

      {/* Same three-column rhythm in every card, even with nothing published: the dashes keep the grid
          and the callout below explains them, instead of the card looking half-built. */}
      <dl className={METRIC_ROW}>
        {known ? (
          <>
            <Stat label="Свободно сейчас" value={free.value} hint={free.hint} />
            <Stat
              label="Занято позиций"
              value={d.soldOutShare != null ? formatPercent(d.soldOutShare, { ratio: true, maxFractionDigits: 0 }) : EMPTY}
              hint={d.listingsPresent > 0 ? `${formatInt(taken)} из ${formatInt(d.listingsPresent)}` : null}
            />
            <div className="col-span-2 min-w-0 sm:col-span-1 sm:text-right">
              <TrendStat trend={trend} status={trendStatus} onRetry={onRetryTrend} retrying={retryingTrend} now={now} />
            </div>
          </>
        ) : (
          <>
            <Stat label="Свободно сейчас" value={EMPTY} hint="нет данных" muted />
            <Stat label="Занято позиций" value={EMPTY} hint="нет данных" muted />
            <div className="col-span-2 min-w-0 sm:col-span-1 sm:text-right">
              <dt className="text-xs leading-4 text-fg-3">Свободные боксы</dt>
              <dd className="mt-1 text-lg font-semibold leading-6 tracking-[-0.01em] text-fg-3">{EMPTY}</dd>
              <dd className="text-xs leading-4 text-fg-3">нет данных</dd>
            </div>
          </>
        )}
      </dl>

      {!known && (
        <p className="flex items-start gap-2 px-4 pb-4 text-[13px] leading-5 text-fg-3 sm:px-5">
          <CircleHelp className="mt-0.5 size-4 shrink-0" aria-hidden />
          Источники этого района не публикуют наличие мест — смотрите ручные наблюдения на страницах площадок.
        </p>
      )}

      <ul className="border-t border-line" aria-label={`Площадки: ${d.name}`}>
        {d.facilities.map((row) => (
          <FacilityRowItem
            key={row.key}
            row={row}
            highlighted={row.key === highlightKey}
            onHighlight={onHighlight}
            now={now}
          />
        ))}
      </ul>
    </article>
  )
}

// ---------------------------------------------------------------------------------------------

/** Fixed track widths so «Занято позиций» starts at the same x in every district card. */
const METRIC_ROW =
  'grid grid-cols-2 gap-x-6 gap-y-4 px-4 py-4 sm:grid-cols-[11rem_11rem_minmax(0,1fr)] sm:items-start sm:gap-x-8 sm:px-5'

function Stat({ label, value, hint, muted }: { label: string; value: ReactNode; hint?: ReactNode; muted?: boolean }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs leading-4 text-fg-3">{label}</dt>
      <dd className={cn('mt-1 text-lg font-semibold leading-6 tracking-[-0.01em]', muted ? 'text-fg-3' : 'text-fg')}>{value}</dd>
      {hint && <dd className="text-xs leading-4 text-fg-3">{hint}</dd>}
    </div>
  )
}

const SPARK_W = 148
const SPARK_H = 32

function TrendStat({
  trend,
  status,
  onRetry,
  retrying,
  now,
}: {
  trend?: TrendModel
  status: TrendStatus
  onRetry?: () => void
  retrying?: boolean
  now: Date
}) {
  const metricLabel = trend?.metric === 'listings' ? 'Свободные позиции' : 'Свободные боксы'
  let body: ReactNode
  if (status === 'loading') {
    body = <Skeleton className="h-8 w-40" />
  } else if (status === 'error') {
    body = (
      <button
        type="button"
        onClick={onRetry}
        disabled={retrying}
        className="focus-ring inline-flex h-8 items-center gap-1.5 rounded-md text-[13px] text-fg-3 hover:text-fg disabled:opacity-60"
      >
        <RefreshCw className={cn('size-3.5', retrying && 'animate-spin-fast')} aria-hidden />
        Не загрузилось — повторить
      </button>
    )
  } else if (!trend || trend.metric === null) {
    body = <span className="inline-flex h-8 items-center text-[13px] text-fg-3">нет данных</span>
  } else if (!trend.enough) {
    body = (
      <span className="inline-flex h-8 items-center gap-1.5 text-[13px] text-fg-3">
        <History className="size-3.5 shrink-0 text-accent" aria-hidden />
        история копится{trend.since ? ` с ${formatDate(trend.since, now)}` : ''}
      </span>
    )
  } else {
    const window = trendWindowLabel(trend, now)
    body = (
      <span className="flex items-center gap-3 sm:justify-end">
        <Sparkline
          values={trend.values}
          tone="available"
          width={SPARK_W}
          height={SPARK_H}
          ariaLabel={`${metricLabel} с ${formatDate(trend.since, now)}: сейчас ${formatInt(trend.latest)}${
            trend.delta != null ? `, ${formatDelta(trend.delta)} ${window}` : ''
          }`}
        />
        {trend.delta != null && (
          <span className="num whitespace-nowrap text-xs text-fg-2" aria-hidden>
            {formatDelta(trend.delta)} <span className="text-fg-3">{window}</span>
          </span>
        )}
      </span>
    )
  }
  return (
    <>
      <dt className="text-xs leading-4 text-fg-3">
        {metricLabel}
        {status === 'ready' && trend?.enough && trend.since ? `, с ${formatDate(trend.since, now)}` : ''}
      </dt>
      <dd className="mt-1">{body}</dd>
    </>
  )
}

// ---------------------------------------------------------------------------------------------

const DEMAND_BARS: Record<DemandLevel, number> = { unknown: 0, low: 1, moderate: 2, elevated: 3, high: 4 }

/**
 * Pressure → the product's semantic status colours, so the district cards read at a glance.
 * The filled-bar count stays the non-colour carrier of the same information.
 */
const DEMAND_TONE: Record<DemandLevel, StatusTone> = {
  high: 'soldout',
  elevated: 'reserve',
  moderate: 'reserve',
  low: 'available',
  unknown: 'unknown',
}

const DEMAND_CLASS: Record<StatusTone, string> = {
  soldout: 'border-soldout-line bg-soldout-soft text-soldout',
  reserve: 'border-reserve-line bg-reserve-soft text-reserve',
  available: 'border-available-line bg-available-soft text-available',
  unknown: 'border-unknown-line bg-unknown-soft text-fg-2',
  waitlist: 'border-waitlist-line bg-waitlist-soft text-waitlist',
}

/** Demand pressure: 4-step signal glyph + text label; the tooltip explains the basis. */
export function DemandGauge({ district: d }: { district: DistrictModel }) {
  const filled = DEMAND_BARS[d.demand]
  const tone = DEMAND_TONE[d.demand]
  const taken = d.listingsPresent - d.listingsAvailable
  const tip =
    d.demand === 'unknown'
      ? 'Ни одна площадка района не публикует наличие мест, поэтому оценить спрос нельзя.'
      : `Занято ${formatInt(taken)} из ${formatInt(d.listingsPresent)} ${pluralRu(d.listingsPresent, LISTING_GENITIVE_FORMS)} (${formatPercent(
          d.soldOutShare,
          { ratio: true, maxFractionDigits: 0 },
        )}) у площадок, которые публикуют наличие. Операторы, показывающие только свободные боксы, занижают эту долю.`
  return (
    <Tooltip content={tip} align="end">
      <button
        type="button"
        className={cn(
          'focus-ring inline-flex h-6 shrink-0 items-center gap-1.5 rounded-md border px-2 text-xs font-medium',
          DEMAND_CLASS[tone],
        )}
      >
        {d.demand === 'unknown' ? (
          <CircleHelp className="size-3.5 shrink-0" aria-hidden />
        ) : (
          <span className="flex h-3 items-end gap-[2px]" aria-hidden>
            {[1, 2, 3, 4].map((i) => (
              <span
                key={i}
                className={cn('w-[3px] rounded-[1px]', i <= filled ? 'bg-current' : 'bg-current opacity-25')}
                style={{ height: `${i * 25}%` }}
              />
            ))}
          </span>
        )}
        {DEMAND_LABELS[d.demand]}
      </button>
    </Tooltip>
  )
}

// ---------------------------------------------------------------------------------------------

function FacilityRowItem({
  row,
  highlighted,
  onHighlight,
  now,
}: {
  row: FacilityRow
  highlighted: boolean
  onHighlight?: (key: string | null) => void
  now: Date
}) {
  const known = row.state !== 'unknown'
  const note = facilityDataNote(row, now)
  const barLabel = known
    ? `${formatInt(row.listingsAvailable ?? 0)} из ${formatInt(row.listingsPresent ?? 0)}`
    : row.listingsPresent != null
      ? `${formatInt(row.listingsPresent)} поз.`
      : '—'

  return (
    <li
      className={cn(
        'relative grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-2 border-b border-line px-4 py-3 transition-colors duration-150 last:border-b-0',
        'sm:grid-cols-[minmax(0,1fr)_minmax(7rem,14rem)_9rem] sm:px-5 sm:py-2.5',
        // the card is full-width now: an operator column keeps the row from stopping mid-container
        'lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_minmax(9rem,20rem)_9rem]',
        'hover:bg-surface-2 has-[a:focus-visible]:bg-surface-2',
        highlighted && 'bg-surface-2',
      )}
      onMouseEnter={onHighlight ? () => onHighlight(row.key) : undefined}
      onMouseLeave={onHighlight ? () => onHighlight(null) : undefined}
    >
      <div className="min-w-0">
        {/* Two lines, not an ellipsis. The operator column is hidden below lg, so on a phone the
            street name is the ONLY thing telling two facilities of one operator apart — and that is
            exactly the part «operators_3 Nedregårdsv…» used to cut. The availability bar sits
            on its own row here, so the vertical room is already there. */}
        <Link
          to={`/facilities/${row.key}`}
          className={cn(
            'block text-balance text-sm font-medium leading-5 text-fg outline-none',
            'line-clamp-2 lg:truncate',
            "after:absolute after:inset-0 after:content-[''] focus-visible:after:shadow-[inset_0_0_0_2px_var(--ring)]",
          )}
          onFocus={onHighlight ? () => onHighlight(row.key) : undefined}
          onBlur={onHighlight ? () => onHighlight(null) : undefined}
        >
          {row.name}
        </Link>
        {note && <p className="truncate text-xs leading-4 text-fg-3">{note}</p>}
      </div>

      <p className="hidden min-w-0 truncate text-xs leading-4 text-fg-3 lg:col-start-2 lg:row-start-1 lg:block">
        {row.operatorName}
      </p>

      <div className="col-span-2 row-start-2 flex min-w-0 items-center gap-3 sm:col-span-1 sm:col-start-2 sm:row-start-1 lg:col-start-3">
        <AvailabilityBar
          available={known ? row.listingsAvailable : null}
          total={known ? row.listingsPresent : null}
          showLabel={false}
          label="Свободно позиций"
          className="min-w-0 flex-1"
        />
        <span className={cn('num w-16 shrink-0 text-right text-xs', known ? 'text-fg-2' : 'text-fg-3')}>{barLabel}</span>
      </div>

      <div className="col-start-2 row-start-1 flex justify-end sm:col-start-3 lg:col-start-4">
        <FacilityStateCell row={row} />
      </div>
    </li>
  )
}

/**
 * One treatment for all four availability states (soft background + 1px semantic border + icon +
 * label). Mixing a bare green icon with bordered rose/grey pills in the same column made the states
 * read as different levels of importance.
 */
function FacilityStateCell({ row }: { row: FacilityRow }) {
  if (row.state === 'soldout') return <StatusBadge facilityState="soldout" size="sm" />
  if (row.state === 'unknown') return <StatusBadge facilityState="unknown" size="sm" />
  return (
    <Badge variant="available" size="sm" icon={<CircleCheck aria-hidden />} className="num">
      <span className="sr-only">Свободно: </span>
      {row.units != null ? formatCount(row.units, BOX_FORMS) : 'есть места'}
    </Badge>
  )
}

// ---------------------------------------------------------------------------------------------

export function DistrictCardSkeleton({ rows = 3 }: { rows?: number }) {
  return (
    <div className="overflow-hidden rounded-xl border border-line bg-surface" aria-hidden>
      <div className="flex items-start justify-between gap-4 px-4 pt-4 sm:px-5 sm:pt-5">
        <div className="space-y-2">
          <Skeleton className="h-4 w-36" />
          <Skeleton className="h-3 w-24" />
        </div>
        <Skeleton className="h-7 w-32 rounded-full" />
      </div>
      <div className="flex gap-10 px-4 py-4 sm:px-5">
        <Skeleton className="h-10 w-20" />
        <Skeleton className="h-10 w-20" />
        <Skeleton className="ml-auto hidden h-10 w-44 sm:block" />
      </div>
      <div className="divide-y divide-line border-t border-line">
        {Array.from({ length: rows }, (_, i) => (
          <div key={i} className="flex items-center gap-4 px-4 py-3 sm:px-5">
            <Skeleton className="h-3.5 flex-1" style={{ maxWidth: `${60 - i * 8}%` }} />
            <Skeleton className="hidden h-1.5 w-40 sm:block" />
            <Skeleton className="h-3.5 w-16" />
          </div>
        ))}
      </div>
    </div>
  )
}
