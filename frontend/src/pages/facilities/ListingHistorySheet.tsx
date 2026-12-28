/**
 * Listing history drawer (right panel on desktop, bottom sheet on phones): current facts, a step chart
 * of list/promo price with a status strip, and the observation log collapsed into runs of unchanged state.
 */
import { useState } from 'react'

import { useListingHistory } from '@/api/hooks'
import type { Listing } from '@/api/types'
import { StepHistory } from '@/components/charts/StepHistory'
import { observationStepPoints } from '@/components/charts/step-gaps'
import { PromoBadge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Sheet, SheetContent } from '@/components/ui/dialog'
import { QueryState } from '@/components/ui/query-state'
import { ChartSkeleton, SkeletonText } from '@/components/ui/skeleton'
import { EmptyState } from '@/components/ui/states'
import { StatusDot } from '@/components/ui/status-badge'
import { cn } from '@/lib/cn'
import { displayListingName } from '@/lib/event-text'
import { EMPTY, formatCount, formatDateTime, formatInt, formatM2, formatM3, formatNok, formatNokPerM2 } from '@/lib/format'
import { categoryLabel, listingStatusLabel, listingStatusTone } from '@/lib/i18n'

import { collapseObservations, type ObservationRun } from './history'
import { isListingPresent, pricePerM2 } from './listings'
import { ListingStatusBadge, useReturnFocus } from './parts'

const RUNS_INITIAL = 12

export interface ListingHistorySheetProps {
  /** Selected listing id; null closes the drawer. */
  listingId: number | null
  /** Listings of the facility payload by id (instant header while the history loads). */
  listingsById: ReadonlyMap<number, Listing>
  facilityName: string
  since: string | null | undefined
  onClose: () => void
}

export function ListingHistorySheet({ listingId, listingsById, facilityName, since, onClose }: ListingHistorySheetProps) {
  // Keep showing the last listing while the close animation runs.
  const [shownId, setShownId] = useState(listingId)
  if (listingId != null && listingId !== shownId) setShownId(listingId)

  const activeId = listingId ?? shownId
  const returnFocus = useReturnFocus()
  const history = useListingHistory(activeId)
  const current = history.data?.listing ?? (activeId != null ? listingsById.get(activeId) : undefined)

  const description = current
    ? [formatM2(current.size_m2), categoryLabel(current.category), facilityName].filter((p) => p !== EMPTY).join(' · ')
    : facilityName

  return (
    <Sheet open={listingId != null} onOpenChange={(open) => !open && onClose()}>
      <SheetContent
        title={displayListingName(current?.name) || 'Позиция'}
        description={description}
        width="36rem"
        {...returnFocus}
        headerExtra={
          current ? (
            <>
              <ListingStatusBadge listing={current} size="md" />
              {current.state?.promo_text && (
                <PromoBadge
                  text={current.state.promo_text}
                  promoPrice={current.state.promo_price_nok != null ? `по акции ${formatNok(current.state.promo_price_nok)}` : null}
                  size="md"
                  maxChars={36}
                />
              )}
            </>
          ) : undefined
        }
      >
        {activeId == null ? null : (
          <div className="space-y-7">
            {current && <ListingFacts listing={current} />}

            <section aria-labelledby="listing-history-chart" className="space-y-3">
              <h3 id="listing-history-chart" className="text-sm font-semibold text-fg">
                Цена и статус
              </h3>
              <QueryState query={history} skeleton={<ChartSkeleton height={180} />} compact errorTitle="Не удалось загрузить историю">
                {(data) => (
                  <StepHistory
                    ariaLabel={`История цены и статуса: ${data.listing.name}`}
                    data={observationStepPoints(data.observations)}
                    unit="kr/мес"
                    valueLabel="Цена"
                    secondaryLabel="По акции"
                    secondaryColor="accent"
                    since={since}
                    sparseMessage="Наблюдений пока нет — история появится после следующих сборов."
                  />
                )}
              </QueryState>
            </section>

            <section aria-labelledby="listing-history-log" className="space-y-2">
              <h3 id="listing-history-log" className="text-sm font-semibold text-fg">
                Наблюдения
              </h3>
              <QueryState
                query={history}
                skeleton={<SkeletonText lines={5} />}
                compact
                errorTitle="Не удалось загрузить наблюдения"
                isEmpty={(d) => d.observations.length === 0}
                empty={<EmptyState compact title="Наблюдений нет" description="Позиция ещё не попадала в снимки сбора." />}
              >
                {(data) => <ObservationLog key={data.listing.id} runs={collapseObservations(data.observations)} total={data.observations.length} />}
              </QueryState>
            </section>

            {current && <SourceDetails listing={current} />}
          </div>
        )}
      </SheetContent>
    </Sheet>
  )
}

function ListingFacts({ listing }: { listing: Listing }) {
  const s = listing.state
  const ppm2 = pricePerM2(listing)
  const facts: { label: string; value: string }[] = [
    { label: 'Цена в месяц', value: formatNok(s?.price_nok) },
    { label: 'За м²', value: formatNokPerM2(ppm2) },
  ]
  if (s?.promo_price_nok != null) facts.push({ label: 'По акции', value: formatNok(s.promo_price_nok) })
  if (listing.volume_m3 != null) facts.push({ label: 'Объём', value: formatM3(listing.volume_m3) })
  if (listing.granularity === 'type') {
    facts.push({
      label: 'Свободно',
      value: s?.available_count != null ? `${formatInt(s.available_count)}${s.total_count != null ? ` из ${formatInt(s.total_count)}` : ''}` : EMPTY,
    })
    if (s?.capacity_lower_bound != null) facts.push({ label: 'Вместимость', value: `не меньше ${formatInt(s.capacity_lower_bound)}` })
  }
  facts.push({ label: 'Впервые на сайте', value: formatDateTime(listing.first_seen_at) })
  facts.push({
    label: isListingPresent(listing) ? 'Последний снимок' : 'Пропала с сайта',
    value: formatDateTime(isListingPresent(listing) ? (s?.last_seen_at ?? listing.last_seen_at) : (s?.absent_since ?? listing.last_seen_at)),
  })

  return (
    <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-line bg-line">
      {facts.map((f, i) => (
        // an odd count used to leave a visibly bordered empty cell; the last fact spans instead
        <div
          key={f.label}
          className={cn('bg-surface px-3.5 py-2.5', i === facts.length - 1 && facts.length % 2 === 1 && 'col-span-2')}
        >
          <dt className="text-xs text-fg-3">{f.label}</dt>
          <dd className="num mt-0.5 text-sm font-medium text-fg">{f.value}</dd>
        </div>
      ))}
    </dl>
  )
}

function ObservationLog({ runs, total }: { runs: ObservationRun[]; total: number }) {
  const [expanded, setExpanded] = useState(false)
  const visible = expanded ? runs : runs.slice(0, RUNS_INITIAL)
  return (
    <div>
      <p className="num mb-2 text-xs text-fg-3">
        {formatCount(total, ['снимок', 'снимка', 'снимков'])} ·{' '}
        {runs.length > 1 ? formatCount(runs.length - 1, ['изменение', 'изменения', 'изменений']) : 'без изменений'}
      </p>
      <ol className="divide-y divide-line">
        {visible.map((run) => (
          <RunItem key={run.key} run={run} />
        ))}
      </ol>
      {runs.length > RUNS_INITIAL && (
        <Button variant="ghost" size="sm" className="mt-2" onClick={() => setExpanded((v) => !v)}>
          {expanded ? 'Свернуть' : `Показать все (${runs.length})`}
        </Button>
      )}
    </div>
  )
}

function RunItem({ run }: { run: ObservationRun }) {
  const o = run.last
  const state = [
    listingStatusLabel(o.status),
    o.price_nok != null ? formatNok(o.price_nok) : null,
    o.promo_price_nok != null ? `по акции ${formatNok(o.promo_price_nok)}` : null,
    o.available_count != null ? `свободно ${formatInt(o.available_count)}` : null,
  ]
    .filter(Boolean)
    .join(' · ')
  const period =
    run.count > 1 ? `${formatDateTime(run.first.observed_at)} — ${formatDateTime(run.last.observed_at)}` : formatDateTime(run.first.observed_at)

  return (
    <li className="flex gap-3 py-2.5">
      <StatusDot tone={listingStatusTone(o.status)} className="mt-1.5" />
      <div className="min-w-0 flex-1 space-y-0.5">
        {run.initial ? (
          <p className="text-[13px] font-medium text-fg">Первое наблюдение</p>
        ) : (
          <ul className="space-y-0.5">
            {(run.changes.length ? run.changes : ['Без заметных изменений']).map((c) => (
              <li key={c} className="num text-[13px] font-medium text-fg">
                {c}
              </li>
            ))}
          </ul>
        )}
        <p className="num text-xs text-fg-2">{state}</p>
        <p className="num text-xs text-fg-3">
          {period}
          {run.count > 1 && ` · ${formatCount(run.count, ['снимок', 'снимка', 'снимков'])}`}
        </p>
      </div>
    </li>
  )
}

/** A few human-readable fields the source publishes about the unit (Norwegian, as is). */
function SourceDetails({ listing }: { listing: Listing }) {
  const extra = listing.state?.extra ?? {}
  const texts: string[] = []
  for (const key of ['access', 'dimensions', 'description']) {
    const v = extra[key]
    if (typeof v === 'string' && v.trim()) texts.push(v.trim())
  }
  const props = extra.properties
  if (Array.isArray(props)) {
    const list = props.filter((p): p is string => typeof p === 'string' && p.trim() !== '')
    if (list.length) texts.push(list.join(', '))
  }
  if (!texts.length) return null
  return (
    <section aria-labelledby="listing-source-details" className="space-y-1.5">
      <h3 id="listing-source-details" className="text-sm font-semibold text-fg">
        Описание на сайте
      </h3>
      <ul className="space-y-1 text-[13px] leading-5 text-fg-2" lang="nb">
        {[...new Set(texts)].map((t) => (
          <li key={t}>{t}</li>
        ))}
      </ul>
    </section>
  )
}
