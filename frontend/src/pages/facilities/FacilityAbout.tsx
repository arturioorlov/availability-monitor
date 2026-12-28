/**
 * "О площадке": registry facts (capacity, opening date, catalogue behaviour, source) and the original
 * registry note (technical English, shown verbatim behind a disclosure).
 */
import { ChevronRight } from 'lucide-react'

import { useManualObservations } from '@/api/hooks'
import type { Facility, Source } from '@/api/types'
import { EMPTY, formatCount, formatDate, formatDateLong, formatInt, formatM2 } from '@/lib/format'
import { ADAPTER_LABELS } from '@/lib/i18n'
import { cn } from '@/lib/cn'

import type { ListingsSummary } from './listings'
import { manualParams } from './ManualObservationsPanel'
import { Fact, PanelHeader } from './parts'

export interface FacilityAboutProps {
  facility: Facility
  districtName: string
  listings: ListingsSummary
  source: Source | undefined
  className?: string
}

export function FacilityAbout({ facility, districtName, listings, source, className }: FacilityAboutProps) {
  // Latest manual observation with capacity numbers (same cached query as the manual panel).
  const manual = useManualObservations(manualParams(facility.key))
  const observed = manual.data?.items.find((o) => o.capacity_units != null || o.capacity_m2 != null)
  const observedCapacity = observed
    ? [
        observed.capacity_units != null ? formatCount(observed.capacity_units, ['бокс', 'бокса', 'боксов']) : null,
        observed.capacity_m2 != null ? formatM2(observed.capacity_m2, 0) : null,
      ]
        .filter(Boolean)
        .join(' · ')
    : null

  const capacity = [
    facility.capacity_units_known != null ? formatCount(facility.capacity_units_known, ['бокс', 'бокса', 'боксов']) : null,
    facility.capacity_m2_est != null ? `≈${formatM2(facility.capacity_m2_est, 0)}` : null,
  ]
    .filter(Boolean)
    .join(' · ')

  // Short value only: the full caveat («Занятые размеры исчезают с сайта») lives in the callout at the
  // top of the page, and repeating it here made the same sentence appear three times on one screen.
  const catalogue =
    facility.complete_catalog_hint === true
      ? { value: 'Полный', title: 'Сайт показывает и занятые позиции' }
      : facility.complete_catalog_hint === false
        ? { value: 'Неполный', title: 'Занятые позиции исчезают с сайта — см. предупреждение вверху страницы' }
        : null

  const sourceText = !facility.source_key
    ? 'Нет — только ручные наблюдения'
    : source
      ? `${ADAPTER_LABELS[source.adapter] ?? source.adapter}${source.enabled ? '' : ' (выключен)'}`
      : facility.source_key

  return (
    <section className={cn('flex min-w-0 flex-col rounded-xl border border-line bg-surface', className)} aria-labelledby="about-title">
      <PanelHeader id="about-title" title="О площадке" />
      <div className="px-4 pb-4 pt-1 sm:px-5 sm:pb-5">
        <dl className="divide-y divide-line">
          <Fact label="Адрес">{facility.address ?? EMPTY}</Fact>
          <Fact label="Район">{districtName}</Fact>
          <Fact label="Оператор">
            {facility.operator.name}
            {facility.operator.org_nr && <span className="num block text-xs text-fg-3">орг. № {facility.operator.org_nr}</span>}
          </Fact>
          <Fact label="Вместимость">
            {capacity || (!observedCapacity && <span className="text-fg-3">неизвестна</span>)}
            {observed && observedCapacity && (
              <span className={capacity ? 'num block text-xs text-fg-3' : 'num'}>
                {capacity ? `по наблюдению ${formatDate(observed.observed_on)}: ${observedCapacity}` : observedCapacity}
                {!capacity && <span className="block text-xs text-fg-3">по наблюдению {formatDate(observed.observed_on)}</span>}
              </span>
            )}
          </Fact>
          {facility.min_listings_expected != null && (
            <Fact label="Обычно на сайте">не меньше {formatCount(facility.min_listings_expected, ['позиции', 'позиций', 'позиций'])}</Fact>
          )}
          {facility.opened_on && <Fact label="Открылась">{formatDateLong(facility.opened_on)}</Fact>}
          {catalogue && (
            <Fact label="Каталог">
              <span title={catalogue.title}>{catalogue.value}</span>
            </Fact>
          )}
          <Fact label="Источник">{sourceText}</Fact>
          {listings.firstSeenAt && <Fact label="Наблюдаем с">{formatDateLong(listings.firstSeenAt)}</Fact>}
          {listings.absent > 0 && <Fact label="Пропали с сайта">{formatInt(listings.absent)} поз.</Fact>}
        </dl>

        {facility.notes && (
          <details className="group mt-3 rounded-lg border border-line bg-inset">
            <summary className="focus-ring flex cursor-pointer list-none items-center gap-1.5 rounded-lg px-3 py-2 text-[13px] text-fg-2 hover:text-fg [&::-webkit-details-marker]:hidden">
              <ChevronRight className="size-3.5 transition-transform duration-150 group-open:rotate-90" aria-hidden />
              Заметка из реестра
              <span className="text-fg-3">(англ.)</span>
            </summary>
            <p lang="en" className="px-3 pb-3 text-[13px] leading-5 text-fg-2 [overflow-wrap:anywhere]">
              {facility.notes}
            </p>
          </details>
        )}
      </div>
    </section>
  )
}
