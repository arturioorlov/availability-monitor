import { ArrowRight } from 'lucide-react'
import { useMemo, useState, type ReactNode, type RefObject } from 'react'
import { Link } from 'react-router-dom'

import { useListingHistory } from '@/api/hooks'
import type { PriceRow } from '@/api/types'
import { observationStepPoints, StepHistory } from '@/components/charts'
import { PromoBadge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Sheet, SheetContent } from '@/components/ui/dialog'
import { QueryState } from '@/components/ui/query-state'
import { RelativeTime } from '@/components/ui/relative-time'
import { ChartSkeleton, SkeletonText } from '@/components/ui/skeleton'
import { StatusBadge } from '@/components/ui/status-badge'
import { displayListingName } from '@/lib/event-text'
import { EMPTY, formatDateTime, formatM2, formatM3, formatNok, formatNokPerM2 } from '@/lib/format'
import { categoryLabel } from '@/lib/i18n'

import { collapseObservations } from './price-model'

const CHANGES_PREVIEW = 12

export interface ListingHistorySheetProps {
  /** The last selected row (kept while the sheet animates closed). */
  row: PriceRow | null
  open: boolean
  onOpenChange: (open: boolean) => void
  districtName: (key: string) => string
  /** Element to focus after closing (the row or card that opened the sheet; Radix has no trigger here). */
  returnFocusRef?: RefObject<HTMLElement | null>
}

/** Price and status history of one listing (right panel on desktop, bottom sheet on phones). */
export function ListingHistorySheet({ row, open, onOpenChange, districtName, returnFocusRef }: ListingHistorySheetProps) {
  return (
    <Sheet open={open && row != null} onOpenChange={onOpenChange}>
      {row && (
        <SheetContent
          title={displayListingName(row.name)}
          description={`${row.facility_name} · ${districtName(row.district_key)}`}
          onCloseAutoFocus={(event) => {
            const target = returnFocusRef?.current
            if (target?.isConnected) {
              event.preventDefault()
              target.focus()
            }
          }}
          headerExtra={
            <>
              <StatusBadge status={row.status} count={row.available_count} size="sm" />
              {row.promo_text && <PromoBadge text={row.promo_text} maxChars={200} className="max-w-full" />}
            </>
          }
        >
          <ListingHistoryBody key={row.listing_id} row={row} />
        </SheetContent>
      )}
    </Sheet>
  )
}

function ListingHistoryBody({ row }: { row: PriceRow }) {
  const history = useListingHistory(row.listing_id)
  const [showAll, setShowAll] = useState(false)
  const changes = useMemo(() => collapseObservations(history.data?.observations ?? []), [history.data])

  return (
    <div className="space-y-6">
      <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-[13px]">
        <Fact label="Цена в месяц">
          <span className="text-base font-semibold text-fg">{formatNok(row.price_nok)}</span>
          {row.promo_price_nok != null && <span className="block text-xs text-accent">по акции {formatNok(row.promo_price_nok)}</span>}
        </Fact>
        <Fact label="За м²">{formatNokPerM2(row.price_per_m2_nok)}</Fact>
        <Fact label="Размер">
          {formatM2(row.size_m2)}
          {row.volume_m3 != null && <span className="text-fg-3"> · {formatM3(row.volume_m3)}</span>}
        </Fact>
        <Fact label="Категория">{categoryLabel(row.category)}</Fact>
        <Fact label="Последний раз на сайте">
          <RelativeTime value={row.last_seen_at} />
        </Fact>
        <Fact label="В наблюдении с">
          {history.data ? formatDateTime(history.data.listing.first_seen_at) : history.isError ? EMPTY : '…'}
        </Fact>
      </dl>

      <section className="space-y-3" aria-labelledby="listing-history-title">
        <h3 id="listing-history-title" className="text-sm font-semibold text-fg">
          История цены и статуса
        </h3>
        <QueryState
          query={history}
          compact
          skeleton={
            <div className="space-y-4">
              <ChartSkeleton height={180} />
              <SkeletonText lines={4} />
            </div>
          }
        >
          {(data) => (
            <div className="space-y-5">
              <StepHistory
                ariaLabel={`История цены и статуса: ${displayListingName(row.name)}`}
                unit="kr/мес"
                valueLabel="Цена"
                secondaryLabel="По акции"
                since={data.listing.first_seen_at}
                sparseMessage="Пока одно наблюдение — линия появится после следующих сборов."
                data={observationStepPoints(data.observations)}
              />
              {changes.length > 0 && (
                <div className="space-y-2">
                  <h4 className="text-xs font-medium text-fg-3">
                    {changes.length === 1 ? 'Первое наблюдение' : 'Изменения, новые сверху'}
                  </h4>
                  <ol className="divide-y divide-line rounded-lg border border-line">
                    {(showAll ? changes : changes.slice(0, CHANGES_PREVIEW)).map((o) => (
                      <li key={o.id} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-3 py-2">
                        <span className="num text-xs text-fg-3">{formatDateTime(o.observed_at)}</span>
                        <span className="flex flex-wrap items-center gap-2">
                          <span className="num text-[13px] text-fg">
                            {formatNok(o.price_nok)}
                            {o.promo_price_nok != null && <span className="text-accent"> · {formatNok(o.promo_price_nok)}</span>}
                          </span>
                          <StatusBadge status={o.status} count={o.available_count} availableFrom={o.available_from} size="sm" />
                        </span>
                      </li>
                    ))}
                  </ol>
                  {changes.length > CHANGES_PREVIEW && (
                    <Button variant="ghost" size="xs" onClick={() => setShowAll((v) => !v)}>
                      {showAll ? 'Свернуть' : `Показать все (${changes.length})`}
                    </Button>
                  )}
                </div>
              )}
            </div>
          )}
        </QueryState>
      </section>

      <Button asChild variant="secondary" className="w-full sm:w-auto">
        <Link to={`/facilities/${encodeURIComponent(row.facility_key)}`}>
          Открыть площадку
          <ArrowRight aria-hidden />
        </Link>
      </Button>
    </div>
  )
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-fg-3">{label}</dt>
      <dd className="num mt-0.5 text-fg">{children}</dd>
    </div>
  )
}
