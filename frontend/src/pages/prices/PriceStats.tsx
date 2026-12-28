/**
 * Figures for the filtered price slice, on the product's shared <KpiPanel>.
 *
 * The headline used to read «Медиана цены за м² 297 kr/м²» here while «/» showed «Средняя цена за м²
 * 297 kr/м²» — the same number under two different words, over two different denominators. The mean
 * now sits next to the median in the support row, so the two statistics can never be mistaken for
 * one another.
 */
import { KpiCell, KpiHint, KpiPanel, KpiPanelSkeleton, KpiValue } from '@/components/ui/kpi-panel'
import { EMPTY, formatCount, formatInt, formatNok, formatNokPerM2 } from '@/lib/format'

import type { PriceSummary } from './price-model'

const POSITIONS: [string, string, string] = ['позиция', 'позиции', 'позиций']
const OPERATORS: [string, string, string] = ['оператора', 'операторов', 'операторов']

export function PriceStats({ summary, stale }: { summary: PriceSummary; stale?: boolean }) {
  const range =
    summary.minPrice == null || summary.maxPrice == null
      ? EMPTY
      : summary.minPrice === summary.maxPrice
        ? formatNok(summary.minPrice)
        : `${formatInt(summary.minPrice)}–${formatNok(summary.maxPrice)}`

  return (
    <KpiPanel stale={stale}>
      <KpiCell
        label="Медиана цены за м²"
        info="Медиана месячной цены, делённой на площадь, по отфильтрованным позициям, у которых известны и цена, и площадь. Среднее арифметическое той же выборки — в подписи."
        value={<KpiValue value={summary.medianPerM2} format={(n) => formatNokPerM2(n)} animate={false} />}
        support={
          <KpiHint>
            {summary.pricedWithSize ? (
              <>
                {summary.meanPerM2 != null && (
                  <>
                    среднее <span className="num whitespace-nowrap text-fg-2">{formatNokPerM2(summary.meanPerM2)}</span> ·{' '}
                  </>
                )}
                по {formatCount(summary.pricedWithSize, ['позиции', 'позициям', 'позициям'])} с площадью
              </>
            ) : (
              'нет позиций с ценой и площадью'
            )}
          </KpiHint>
        }
      />

      <KpiCell
        label="Цены в месяц"
        info="Самая дешёвая и самая дорогая позиция в выбранном срезе (цена без акций)."
        value={<p className="num truncate text-kpi text-fg">{range}</p>}
        // Three denominators used to sit within 200px with nothing tying them together. The filter
        // summary states the population once («94 позиции»); these are subsets of it and say so.
        support={<KpiHint>{`с ценой — ${formatCount(summary.withPrice, POSITIONS)} из ${formatInt(summary.listings)}`}</KpiHint>}
      />

      <KpiCell
        // «Свободно сейчас 27» here vs «Свободно боксов сейчас 20» on «/» were two different units
        // behind almost the same label, on the two pages an owner compares most. Name the unit.
        label="Свободно позиций"
        info="Позиция — объявление на сайте (размер или конкретный бокс), бокс — физическая ячейка; одна позиция может означать несколько боксов. Здесь — позиции, отмеченные как свободные, среди тех, у которых источник публикует статус."
        value={
          <KpiValue
            value={summary.available}
            tone={summary.availabilityKnown > 0 && summary.available === 0 ? 'soldout' : 'fg'}
            suffix={`из ${formatInt(summary.availabilityKnown)}`}
          />
        }
        support={
          <KpiHint>
            {summary.availabilityKnown < summary.listings
              ? `со статусом — ${formatInt(summary.availabilityKnown)} из ${formatInt(summary.listings)}`
              : 'статус известен у всех'}
          </KpiHint>
        }
      />

      <KpiCell
        label="С акцией"
        info="Позиции, у которых на сайте указана акция или цена со скидкой."
        value={<KpiValue value={summary.promoListings} suffix={summary.promoListings ? 'поз.' : undefined} />}
        support={<KpiHint>{summary.promoListings ? `у ${formatCount(summary.promoOperators, OPERATORS)}` : 'акций нет'}</KpiHint>}
      />
    </KpiPanel>
  )
}

export function PriceStatsSkeleton() {
  return <KpiPanelSkeleton label="Загрузка показателей цен" />
}
