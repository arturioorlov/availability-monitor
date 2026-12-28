/**
 * KPI row of the overview (spec §4.2), on the product's shared <KpiPanel> so «/», /prices and
 * /facilities/:key all present KPIs the same way.
 *
 * Two numbers the design critique caught are fixed here:
 *  - tile 2 counted «3 из 9» while the bar under it totalled 13. The headline denominator is now the
 *    monitored total, which is what the bar and the page subline both show.
 *  - «без точных чисел» (publishes availability, not unit counts) and «не публикуют наличие» (no
 *    availability at all) are two different facts and now use two different words.
 *  - tile 4 says «среднее» next to the number, because /prices shows a median under a similar label.
 */
import { BadgePercent, CircleCheck, CircleSlash2 } from 'lucide-react'
import type { ReactNode } from 'react'

import type { AnalyticsSummary, Category, FacilityState } from '@/api/types'
import { Sparkline } from '@/components/charts/Sparkline'
import { KpiCell, KpiHint, KpiPanel, KpiPanelSkeleton, KpiValue } from '@/components/ui/kpi-panel'
import { cn } from '@/lib/cn'
import { formatCount, formatDate, formatDelta, formatInt, formatNokPerM2, pluralRu } from '@/lib/format'

import {
  FACILITY_FORMS,
  LISTING_DATIVE_FORMS,
  eventsBalance,
  priceHeadline,
  trendWindowLabel,
  type TrendModel,
} from './overview-model'

/** Plural nouns for the price hint ("отапливаемые боксы · 70 позиций"). */
const CATEGORY_PLURAL: Record<Category, string> = {
  indoor_heated: 'отапливаемые боксы',
  indoor_unheated: 'неотапливаемые боксы',
  container: 'контейнеры',
  drive_in: 'боксы с заездом',
  parking: 'парковка',
  other: 'прочие',
}

/** "у 1 площадки", "у 7 площадок". */
const FACILITY_GENITIVE_FORMS = ['площадки', 'площадок', 'площадок'] as const

export interface KpiStripProps {
  summary: AnalyticsSummary
  /** Market-wide free units over time (optional sparkline in the first cell). */
  totalTrend?: TrendModel | null
  districtNames?: Record<string, string>
  now?: Date
}

export function KpiStrip({ summary: s, totalTrend, districtNames, now }: KpiStripProps) {
  const known = s.facilities_with_availability + s.facilities_sold_out
  const price = priceHeadline(s, districtNames)
  const { freed, rented } = s.events_7d
  const net = freed - rented

  const unitsHint =
    s.facilities_available_uncounted > 0
      ? `и ещё ${formatCount(s.facilities_available_uncounted, FACILITY_FORMS)} без точных чисел`
      : 'у площадок, публикующих количество'

  return (
    <KpiPanel>
      <KpiCell
        label="Свободно боксов сейчас"
        info="Бокс — физическая ячейка, позиция — объявление на сайте (одна позиция может означать несколько боксов). Здесь — сумма свободных боксов у площадок, которые публикуют их количество; у остальных известно только, что свободные позиции есть."
        value={<KpiValue value={s.units_available_known} />}
        support={
          // One support-row order for the whole band: graphic first, caption under it. Cell 1 used
          // to be text-then-graphic while cell 2 was graphic-then-text, so the two halves of the row
          // mirrored each other.
          <div className="space-y-1.5">
            {totalTrend?.enough && (
              <div className="flex items-center gap-2.5">
                <Sparkline
                  values={totalTrend.values}
                  tone="available"
                  width={116}
                  height={26}
                  className="shrink-0"
                  ariaLabel={`Динамика свободных боксов с ${formatDate(totalTrend.since, now)}`}
                />
                <span className="num min-w-0 truncate text-xs text-fg-3">
                  {/* «0 за 7 дн» was ambiguous between "no change" and "zero boxes", while the sibling
                      district cards show «+4» / «−3». A zero delta now says what it means. */}
                  {totalTrend.delta === 0 ? (
                    <>
                      <span className="text-fg-2">±0 </span>
                      {trendWindowLabel(totalTrend, now)}
                    </>
                  ) : (
                    <>
                      {totalTrend.delta != null && <span className="text-fg-2">{formatDelta(totalTrend.delta)} </span>}
                      {trendWindowLabel(totalTrend, now)}
                    </>
                  )}
                </span>
              </div>
            )}
            <KpiHint>{unitsHint}</KpiHint>
          </div>
        }
      />

      <KpiCell
        label="Площадок заполнено полностью"
        info={`Площадки, у которых сейчас нет ни одной свободной позиции. Знаменатель — все площадки под наблюдением; ${formatInt(known)} из них публикуют наличие мест, ${formatInt(s.facilities_unknown)} — нет.`}
        value={
          <KpiValue value={s.facilities_sold_out} suffix={`из ${formatInt(s.facilities_total_monitored)}`} />
        }
        support={
          <FacilityStateBar
            counts={{ soldout: s.facilities_sold_out, available: s.facilities_with_availability, unknown: s.facilities_unknown }}
          />
        }
      />

      <KpiCell
        // The headline is a signed BALANCE, not a count of events — «События за 7 дней» over «+6»
        // read as "six events this week". The label now names the number it labels, and the number
        // is tinted by its own direction (the support row already uses the same two colours, so the
        // colour reinforces an icon rather than carrying the meaning alone).
        label="Баланс за 7 дней"
        info="Освободилось минус сдано. Освободилось — боксы и типы боксов, которые стали доступны. Сдано — занятые за это время, включая исчезнувшие с сайтов, которые показывают только свободные боксы."
        value={
          <KpiValue
            value={net}
            format={formatDelta}
            animate={false}
            tone={net > 0 ? 'available' : net < 0 ? 'soldout' : 'fg'}
            suffix={net === 0 ? 'без изменений' : net > 0 ? 'к свободным' : 'к занятым'}
          />
        }
        support={
          <div className="space-y-1">
            <p className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[13px] leading-5 text-fg-2">
              <span className="num inline-flex items-center gap-1 whitespace-nowrap">
                <CircleCheck className="size-3.5 shrink-0 text-available" aria-hidden />
                {formatInt(freed)} освободилось
              </span>
              <span className="num inline-flex items-center gap-1 whitespace-nowrap">
                <CircleSlash2 className="size-3.5 shrink-0 text-soldout" aria-hidden />
                {formatInt(rented)} сдано
              </span>
            </p>
            <KpiHint>{eventsBalance(freed, rented)}</KpiHint>
          </div>
        }
      />

      <KpiCell
        label="Средняя цена за м²"
        info={price ? <PriceBreakdown price={price} /> : 'Цены пока не собраны.'}
        value={
          price ? (
            <KpiValue value={Math.round(price.value)} suffix="kr/м² в мес." />
          ) : (
            <KpiValue value={null} />
          )
        }
        support={
          <div className="space-y-1">
            <KpiHint>
              {price ? (
                <>
                  {/* «по» governs the dative: «по 70 позициям», not «по 70 позиций» — /prices two
                      cards away already said it correctly. Each fact keeps its own separator so a
                      wrap can never leave a dangling «·» at the end of a line. */}
                  <span className="whitespace-nowrap">среднее по {formatCount(price.listings, LISTING_DATIVE_FORMS)}</span>{' '}
                  <span className="whitespace-nowrap">· {CATEGORY_PLURAL[price.category]}</span>
                </>
              ) : (
                'цены появятся после первых сборов'
              )}
            </KpiHint>
            {s.promos_active > 0 && (
              <p className="flex items-center gap-1.5 text-[13px] leading-5 text-fg-3">
                <BadgePercent className="size-3.5 shrink-0 text-accent" aria-hidden />
                <span>
                  акции у {formatInt(s.promos_active_facilities)} {pluralRu(s.promos_active_facilities, FACILITY_GENITIVE_FORMS)}
                </span>
              </p>
            )}
          </div>
        }
      />
    </KpiPanel>
  )
}

const STATE_SEGMENTS: { state: FacilityState; bar: string; label: (n: number) => string }[] = [
  { state: 'soldout', bar: 'bg-soldout', label: (n) => `${pluralRu(n, ['заполнена', 'заполнены', 'заполнены'])}` },
  { state: 'available', bar: 'bg-available', label: () => 'со свободными' },
  // deliberately different wording from «без точных чисел» in tile 1: that is a missing unit count,
  // this is a facility whose source never says whether anything is free
  { state: 'unknown', bar: 'bg-unknown/45', label: () => 'не публикуют наличие' },
]

/** Part-to-whole of facility states: thin stacked bar with 2px gaps + a text legend (never colour-only). */
function FacilityStateBar({ counts }: { counts: Record<FacilityState, number> }) {
  const segments = STATE_SEGMENTS.filter((s) => counts[s.state] > 0)
  if (segments.length === 0) return null
  return (
    <div className="space-y-2">
      <div className="flex h-1.5 gap-0.5" aria-hidden>
        {segments.map((s) => (
          <span key={s.state} className={cn('h-full min-w-1.5 rounded-full', s.bar)} style={{ flexGrow: counts[s.state] }} />
        ))}
      </div>
      <ul className="flex flex-wrap gap-x-3 gap-y-1 text-xs leading-4 text-fg-3" aria-label="Площадки по состоянию">
        {segments.map((s) => (
          <li key={s.state} className="inline-flex items-center gap-1.5">
            <span className={cn('size-2 shrink-0 rounded-full', s.bar)} aria-hidden />
            <span>
              <span className="num text-fg-2">{counts[s.state]}</span> {s.label(counts[s.state])}
            </span>
          </li>
        ))}
      </ul>
    </div>
  )
}

function PriceBreakdown({ price }: { price: NonNullable<ReturnType<typeof priceHeadline>> }) {
  return (
    <span className="block space-y-1.5 py-0.5">
      <span className="block text-fg-2">
        {CATEGORY_PLURAL[price.category][0].toUpperCase() + CATEGORY_PLURAL[price.category].slice(1)}: среднее
        арифметическое цены за м² в месяц по текущим объявлениям. Медиана — на странице «Цены».
      </span>
      {price.byDistrict.length > 0 && (
        <span className="block space-y-0.5">
          {price.byDistrict.map((d) => (
            <span key={d.key} className="flex items-baseline justify-between gap-4">
              <span className="truncate text-fg-3">{d.name}</span>
              <span className="num shrink-0 text-fg">
                {formatNokPerM2(d.value)} <span className="text-fg-3">· {d.listings}</span>
              </span>
            </span>
          ))}
        </span>
      )}
    </span>
  )
}

export function KpiStripSkeleton(): ReactNode {
  return <KpiPanelSkeleton />
}
