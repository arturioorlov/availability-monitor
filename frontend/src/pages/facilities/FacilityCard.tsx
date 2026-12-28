/**
 * Facility card for /facilities: operator, name, address, state badge, free units/listings with an
 * availability meter, a 7-day trend of the same number, starting price/promos and last update.
 * The whole card is clickable through a stretched link on the name (one concise link per card).
 */
import { useMemo } from 'react'
import { Link } from 'react-router-dom'

import { useFacilityTimeseries } from '@/api/hooks'
import { Sparkline } from '@/components/charts/Sparkline'
import { AvailabilityBar } from '@/components/ui/layout'
import { RelativeTime } from '@/components/ui/relative-time'
import { Skeleton } from '@/components/ui/skeleton'
import { StatusBadge } from '@/components/ui/status-badge'
import { cn } from '@/lib/cn'
import { formatCount, formatInt, formatNok, pluralRu } from '@/lib/format'

import type { FacilityCardModel } from './facility-cards'
import { bucketSeries, type AvailabilityMetric } from './history'

const DAY = 86_400_000
export const SPARK_DAYS = 7
const SPARK_BUCKETS = 28

export interface FacilityCardProps {
  card: FacilityCardModel
  /** Oslo date "YYYY-MM-DD" the sparkline query starts at (stable within a day). */
  sparkFrom: string
  nowMs: number
  className?: string
}

export function FacilityCard({ card, sparkFrom, nowMs, className }: FacilityCardProps) {
  const soldOut = card.exposesAvailability && (card.unitsAvailable ?? card.listingsAvailable) === 0

  return (
    <article
      className={cn(
        'relative flex h-full flex-col rounded-xl border border-line bg-surface p-4 transition-colors duration-150 hover:border-line-strong hover:bg-surface-2 sm:p-5',
        className,
      )}
    >
      {/* Fixed height: a one-line name and a two-line name used to start the big number 20px apart,
          so the figures in a grid row could not be scanned across. The address gets the same
          two-line reserve as the title — it is the card's only geographic identifier, and one line
          cut «Example Street, Sample City…» exactly at the town, on a page whose job is "where". */}
      <div className="flex min-h-[6.25rem] items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="truncate text-xs text-fg-3">{card.operatorName}</p>
          <h3 className="mt-0.5 line-clamp-2 min-h-[2.6rem] text-balance text-[15px] font-semibold leading-snug tracking-[-0.01em] text-fg">
            <Link
              to={`/facilities/${encodeURIComponent(card.key)}`}
              className="outline-none after:absolute after:inset-0 after:rounded-xl focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:outline-offset-2 focus-visible:after:outline-ring"
            >
              {card.name}
            </Link>
          </h3>
          <p className="mt-0.5 line-clamp-2 min-h-10 text-[13px] leading-5 text-fg-3">{card.address}</p>
        </div>
        <StatusBadge facilityState={card.state} size="sm" className="mt-0.5" />
      </div>

      <div className="mt-5 flex items-end justify-between gap-4">
        <Headline card={card} soldOut={soldOut} />
        {card.exposesAvailability ? (
          <CardTrend card={card} sparkFrom={sparkFrom} nowMs={nowMs} />
        ) : (
          // The sparkline half of a «нет точных данных» card used to be blank, so those cards read
          // as half-built. Show the fact that DOES exist and make it the way in to the manual log.
          <LastCheck card={card} />
        )}
      </div>

      <AvailabilityBar
        available={card.exposesAvailability ? card.listingsAvailable : null}
        total={card.exposesAvailability ? card.listingsPresent : null}
        showLabel={false}
        label="Доля свободных позиций"
        className="mt-3"
      />

      <div className="mt-auto pt-4">
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-t border-line pt-3 text-[13px] text-fg-3">
          <span className="num min-w-0">
            {card.minPrice != null ? (
              <span className="whitespace-nowrap">
                от <span className="text-fg-2">{formatNok(card.minPrice)}</span>/мес
              </span>
            ) : card.manualOnly ? (
              'цены из наблюдений'
            ) : (
              'цены не публикуются'
            )}
            {card.promos > 0 && <span className="text-accent"> · {formatCount(card.promos, ['акция', 'акции', 'акций'])}</span>}
          </span>
          {card.updatedAt ? <RelativeTime value={card.updatedAt} prefix="обновлено" /> : <span>нет снимков</span>}
        </div>
      </div>
    </article>
  )
}

function Headline({ card, soldOut }: { card: FacilityCardModel; soldOut: boolean }) {
  const numberClass = cn('num text-[28px] font-semibold leading-none tracking-[-0.03em]', soldOut ? 'text-soldout' : 'text-fg')

  if (card.manualOnly) {
    return (
      <div className="min-w-0">
        <p className="text-sm font-medium text-fg-2">Только ручные наблюдения</p>
        <p className="mt-1 text-[13px] text-fg-3">автоматического сбора нет</p>
      </div>
    )
  }
  if (!card.exposesAvailability) {
    return (
      <div className="min-w-0">
        <p className="text-sm font-medium text-fg-2">Сайт не показывает доступность</p>
        <p className="num mt-1 text-[13px] text-fg-3">
          {card.listingsPresent != null ? `${formatCount(card.listingsPresent, ['позиция', 'позиции', 'позиций'])} в каталоге` : 'каталог пуст'}
        </p>
      </div>
    )
  }
  if (card.unitsAvailable != null) {
    return (
      <div className="min-w-0">
        <p className="flex items-baseline gap-1.5">
          <span className={numberClass}>{formatInt(card.unitsAvailable)}</span>
          <span className="text-[13px] text-fg-2">
            {pluralRu(card.unitsAvailable, ['бокс свободен', 'бокса свободно', 'боксов свободно'])}
          </span>
        </p>
        <p className="num mt-1.5 text-[13px] text-fg-3">
          {card.listingsAvailable ?? 0} из {card.listingsPresent ?? 0}{' '}
          {pluralRu(card.listingsPresent ?? 0, ['позиции', 'позиций', 'позиций'])} на сайте
          {card.anomaly && <span className="text-reserve"> · аномалия снимка</span>}
        </p>
      </div>
    )
  }
  return (
    <div className="min-w-0">
      <p className="flex items-baseline gap-1.5">
        <span className={numberClass}>{formatInt(card.listingsAvailable ?? 0)}</span>
        <span className="num text-[13px] text-fg-2">
          из {card.listingsPresent ?? 0} {pluralRu(card.listingsPresent ?? 0, ['позиции', 'позиций', 'позиций'])} свободно
        </span>
      </p>
      <p className="mt-1.5 text-[13px] text-fg-3">
        число боксов не публикуется
        {card.anomaly && <span className="text-reserve"> · аномалия снимка</span>}
      </p>
    </div>
  )
}

/** Right half of a card with no availability series: when we last looked, linked to the manual log. */
function LastCheck({ card }: { card: FacilityCardModel }) {
  return (
    <div className="w-28 shrink-0 text-right">
      <p className="text-2xs leading-4 text-fg-3">последняя проверка</p>
      {card.updatedAt ? (
        <RelativeTime value={card.updatedAt} className="num block text-[13px] leading-5 text-fg-2" />
      ) : (
        <p className="text-[13px] leading-5 text-fg-3">не было</p>
      )}
      {/* relative + z: the card-wide stretched link would otherwise swallow this one */}
      <Link
        to={`/manual?facility=${encodeURIComponent(card.key)}`}
        className="focus-ring relative z-10 mt-0.5 inline-block rounded text-2xs leading-4 text-accent hover:underline"
      >
        Наблюдения
      </Link>
    </div>
  )
}

/** 7-day trend of the headline number (units when published, else free listings). */
function CardTrend({ card, sparkFrom, nowMs }: { card: FacilityCardModel; sparkFrom: string; nowMs: number }) {
  const metric: AvailabilityMetric = card.unitsAvailable != null ? 'units' : 'listings'
  const ts = useFacilityTimeseries(card.key, { from: sparkFrom })
  const values = useMemo(
    () =>
      ts.data ? bucketSeries(ts.data.points, { metric, endMs: nowMs, spanMs: SPARK_DAYS * DAY, buckets: SPARK_BUCKETS }) : [],
    [ts.data, metric, nowMs],
  )
  const present = values.filter((v): v is number => v != null)
  const what = metric === 'units' ? 'Свободные боксы' : 'Свободные позиции'

  if (ts.isPending) return <Skeleton className="h-8 w-24 shrink-0" />
  if (ts.isError || present.length < 2) {
    return (
      <p className="w-24 shrink-0 text-right text-2xs text-fg-3">
        {ts.isError ? 'тренд недоступен' : 'история копится'}
      </p>
    )
  }
  const min = Math.min(...present)
  const max = Math.max(...present)
  const last = present[present.length - 1]
  return (
    <figure className="flex shrink-0 flex-col items-end gap-0.5">
      <Sparkline
        values={values}
        tone="available"
        width={96}
        height={32}
        ariaLabel={`${what} за ${SPARK_DAYS} дней: от ${formatInt(min)} до ${formatInt(max)}, сейчас ${formatInt(last)}`}
      />
      <figcaption className="text-2xs text-fg-3">{SPARK_DAYS} дней</figcaption>
    </figure>
  )
}

/** Matches FacilityCard's layout for the loading state. */
export function FacilityCardSkeleton() {
  return (
    <div className="flex h-[252px] flex-col rounded-xl border border-line bg-surface p-4 sm:p-5" aria-hidden>
      <div className="flex min-h-[6.25rem] justify-between gap-3">
        <div className="flex-1 space-y-2">
          <Skeleton className="h-3 w-24" />
          <Skeleton className="h-4 w-3/4" />
          <Skeleton className="h-3 w-1/2" />
        </div>
        <Skeleton className="h-5 w-24 rounded-full" />
      </div>
      <div className="mt-5 flex items-end justify-between">
        <Skeleton className="h-7 w-28" />
        <Skeleton className="h-8 w-24" />
      </div>
      <Skeleton className="mt-3 h-1.5 w-full rounded-full" />
      <div className="mt-auto flex justify-between border-t border-line pt-3">
        <Skeleton className="h-3 w-28" />
        <Skeleton className="h-3 w-24" />
      </div>
    </div>
  )
}
