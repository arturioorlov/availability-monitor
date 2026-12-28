/**
 * KPI row of the facility page, on the product's shared <KpiPanel> — the same joined band as «/» and
 * /prices (it used to be four separate bordered cards with leading icons, a third KPI presentation
 * for one idea).
 *
 * The tile set adapts to what the source publishes:
 *  - availability published: Свободно сейчас · Занято позиций (or Позиции с акцией when taken listings
 *    vanish from the site, so a share would be meaningless) · Цена за м² · События за 7 дней;
 *  - catalogue-only sources: Позиций на сайте · Позиции с акцией · Цена за м² · События за 7 дней.
 * Service events (baseline) are not counted, matching the timeline below.
 * Labels have a short form below `sm` so they never truncate in the two-column phone grid.
 */
import { useMemo, type ReactNode } from 'react'

import { useEvents } from '@/api/hooks'
import type { Facility } from '@/api/types'
import { KpiCell, KpiHint, KpiPanel, KpiValue } from '@/components/ui/kpi-panel'
import { Skeleton } from '@/components/ui/skeleton'
import { DEMAND_LABELS, demandLevel, soldOutShare } from '@/lib/facility-state'
import { formatCount, formatInt, formatNok, formatPercent, osloDateKey, pluralRu } from '@/lib/format'

import type { ListingsSummary } from './listings'
import { demandCounts, NON_SERVICE_EVENT_TYPES } from './timeline'

const DAY = 86_400_000
const EVENTS_LIMIT = 1000
const POSITIONS_GEN = ['позиции', 'позиций', 'позиций'] as const

export interface FacilityKpisProps {
  facility: Facility
  listings: ListingsSummary
  /** Oslo "YYYY-MM-DD" today (stable within a day). */
  today: string
}

interface Tile {
  key: string
  label: ReactNode
  info: ReactNode
  infoLabel: string
  value: ReactNode
  support: ReactNode
}

/** Full label on sm+, short label on phones. */
function label(full: string, short: string): ReactNode {
  if (full === short) return full
  return (
    <>
      <span className="sm:hidden">{short}</span>
      <span className="hidden sm:inline">{full}</span>
    </>
  )
}

export function FacilityKpis({ facility, listings, today }: FacilityKpisProps) {
  const snap = facility.latest_snapshot
  const from = useMemo(() => osloDateKey(Date.parse(`${today}T12:00:00Z`) - 6 * DAY), [today])
  const events = useEvents({ facility: [facility.key], from, type: NON_SERVICE_EVENT_TYPES, limit: EVENTS_LIMIT })
  const demand = useMemo(() => (events.data ? demandCounts(events.data.items) : null), [events.data])

  const units = snap?.units_available_sum ?? null
  const present = snap?.listings_present ?? listings.present
  const availableListings = snap?.listings_available ?? listings.available
  const exposes = listings.exposesAvailability || units != null
  const complete = snap?.complete_catalog ?? facility.complete_catalog_hint
  const share = exposes && complete !== false ? soldOutShare(present, availableListings) : null

  const tiles: Tile[] = []

  // 1. Free now / catalogue size
  if (exposes) {
    tiles.push(
      units != null
        ? {
            key: 'free',
            label: label('Свободно сейчас', 'Свободно'),
            infoLabel: 'Свободно сейчас',
            info: 'По последнему снимку сайта оператора: сумма свободных боксов.',
            // A zero here is rose on the /facilities card for the same facility; it must not be
            // neutral white one click away. Non-zero stays neutral in both places.
            value: (
              <KpiValue
                value={units}
                tone={units === 0 ? 'soldout' : 'fg'}
                suffix={pluralRu(units, ['бокс', 'бокса', 'боксов'])}
              />
            ),
            // «в 9 из 9 позиций» under «9 боксов» was an echo. When the value is uniform, say so
            // once instead of repeating the same two numbers a line lower.
            support: (
              <KpiHint>
                {availableListings === present && present > 0
                  ? `все ${formatCount(present, POSITIONS_GEN)} свободны`
                  : availableListings === 0
                    ? `ни одной свободной из ${formatCount(present, POSITIONS_GEN)}`
                    : `в ${formatInt(availableListings)} из ${formatCount(present, POSITIONS_GEN)}`}
              </KpiHint>
            ),
          }
        : {
            key: 'free',
            label: label('Свободно сейчас', 'Свободно'),
            infoLabel: 'Свободно сейчас',
            info: 'По последнему снимку сайта оператора: сколько позиций (размеров или боксов) отмечены как свободные.',
            value: (
              <KpiValue
                value={availableListings}
                tone={availableListings === 0 ? 'soldout' : 'fg'}
                suffix={`из ${formatInt(present)}`}
              />
            ),
            support: <KpiHint>позиций; число боксов не публикуется</KpiHint>,
          },
    )
  } else {
    tiles.push({
      key: 'present',
      label: label('Позиций на сайте', 'На сайте'),
      infoLabel: 'Позиций на сайте',
      info: 'Сколько размеров или типов боксов перечислено на сайте. Занятость источник не публикует.',
      value: <KpiValue value={present} />,
      support: <KpiHint>сайт не показывает доступность</KpiHint>,
    })
  }

  // 2. Taken share (demand) or promos
  if (share != null) {
    tiles.push({
      key: 'share',
      label: label('Занято позиций', 'Занято'),
      infoLabel: 'Занято позиций',
      info: 'Доля позиций на сайте, которые сейчас не свободны. Считается там, где источник показывает и занятые позиции.',
      value: <KpiValue value={share} format={(n) => formatPercent(n, { ratio: true, maxFractionDigits: 0 })} />,
      support: (
        <KpiHint>{`${DEMAND_LABELS[demandLevel(share)]} · ${formatCount(present, ['позиция', 'позиции', 'позиций'])}`}</KpiHint>
      ),
    })
  } else {
    // The caption is about promos — it used to repeat the catalogue caveat, which belongs (once) to
    // the callout above the KPIs.
    // Support = WHICH promo, not how many — «у 8 из 9 позиций активна акция» restated «8 из 9» above it,
    // while the promo text itself («1 kr første måned», repeated on 8 rows of the table below) had
    // nowhere to live.
    const [topPromo, ...otherPromos] = listings.promoTexts
    tiles.push({
      key: 'promos',
      label: label('Позиции с акцией', 'С акцией'),
      infoLabel: 'Позиции с акцией',
      info: 'Позиции, у которых на сайте указана акция или цена со скидкой.',
      value: <KpiValue value={present > 0 ? listings.promos : null} suffix={present > 0 ? `из ${formatInt(present)}` : undefined} />,
      support: (
        <KpiHint>
          {topPromo ? (
            <>
              <span className="text-fg-2">{topPromo.text}</span>
              {otherPromos.length > 0 && ` · ещё ${formatCount(otherPromos.length, ['вариант', 'варианта', 'вариантов'])}`}
            </>
          ) : listings.minPromoPrice != null ? (
            <>
              мин. цена по акции — <span className="num whitespace-nowrap">{formatNok(listings.minPromoPrice)}/мес</span>
            </>
          ) : (
            'акций сейчас нет'
          )}
        </KpiHint>
      ),
    })
  }

  // 3. Price per m²
  tiles.push({
    key: 'price',
    label: 'Цена за м²',
    infoLabel: 'Цена за м²',
    info: 'Медиана месячной цены, делённой на площадь, по позициям на сайте (цена без акций).',
    value: (
      <KpiValue
        value={listings.medianPricePerM2}
        format={(n) => formatInt(n)}
        suffix={listings.medianPricePerM2 != null ? 'kr/м²' : undefined}
      />
    ),
    support: (
      <KpiHint>
        {listings.minPrice != null ? (
          <>
            медиана · от <span className="num whitespace-nowrap">{formatNok(listings.minPrice)}/мес</span>
          </>
        ) : (
          'цены не публикуются'
        )}
      </KpiHint>
    ),
  })

  // 4. Events
  tiles.push({
    key: 'events',
    label: label('События за 7 дней', 'За 7 дней'),
    infoLabel: 'События за 7 дней',
    info: 'Изменения на сайте площадки за 7 календарных дней, включая сегодня (без служебных событий).',
    value: events.isPending ? (
      <Skeleton className="h-9 w-16" />
    ) : (
      <KpiValue
        value={events.data?.total ?? null}
        suffix={events.data ? pluralRu(events.data.total, ['событие', 'события', 'событий']) : undefined}
      />
    ),
    support: (
      <KpiHint>
        {events.isError
          ? 'не удалось загрузить'
          : demand
            ? `освободилось ${formatInt(demand.freed)} · сдано ${formatInt(demand.taken)}`
            : ''}
      </KpiHint>
    ),
  })

  return (
    <KpiPanel>
      {tiles.map((t) => (
        <KpiCell key={t.key} label={t.label} info={t.info} infoLabel={t.infoLabel} value={t.value} support={t.support} />
      ))}
    </KpiPanel>
  )
}
