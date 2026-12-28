import { ChartColumn, Info, RotateCcw, Table2 } from 'lucide-react'
import { useMemo, useState } from 'react'

import { usePriceBuckets } from '@/api/hooks'
import { CATEGORIES, type Category, type PriceBucketGroup, type PriceBucketGroupBy, type PriceRow } from '@/api/types'
import { DotPlot, LegendSwatch, ScatterPriceSize, resolveColor, useChartTheme, type BarRow } from '@/components/charts'
import { PromoBadge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader } from '@/components/ui/card'
import { QueryState } from '@/components/ui/query-state'
import { Select } from '@/components/ui/select'
import { SegmentedControl } from '@/components/ui/segmented-control'
import { Tooltip } from '@/components/ui/tooltip'
import { ChartSkeleton } from '@/components/ui/skeleton'
import { DataSparseNotice, EmptyState } from '@/components/ui/states'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { cn } from '@/lib/cn'
import { displayListingName } from '@/lib/event-text'
import { formatCount, formatInt, formatNok, formatNokPerM2 } from '@/lib/format'
import { useIsDesktop } from '@/lib/hooks'
import { categoryLabel } from '@/lib/i18n'
import { SIZE_BUCKETS } from '@/lib/size-buckets'

import {
  bucketChartModel,
  computePriceBuckets,
  countBy,
  countKey,
  isCategory,
  needsClientBuckets,
  type BucketChartModel,
  type BucketSeries,
  type FacilityIndex,
  type PriceFilters,
  type PricePoint,
} from './price-model'

const POSITIONS: [string, string, string] = ['позиция', 'позиции', 'позиций']

// ---------------------------------------------------------------------------------------------
// Scatter: price per month vs size
// ---------------------------------------------------------------------------------------------

export interface ScatterCardProps {
  points: PricePoint[]
  skipped: number
  stale?: boolean
  filtersActive: boolean
  onResetFilters: () => void
  onSelect: (row: PriceRow) => void
  since?: string | null
}

export function ScatterCard({ points, skipped, stale, filtersActive, onResetFilters, onSelect, since }: ScatterCardProps) {
  const isDesktop = useIsDesktop()
  const [emphasis, setEmphasis] = useState<string | null>(null)
  const height = isDesktop ? 340 : 280
  const byId = useMemo(() => new Map(points.map((p) => [p.id, p.row])), [points])
  // Drop an emphasis whose operator was filtered away (otherwise every point would look muted).
  const activeEmphasis = emphasis && points.some((p) => p.group === emphasis) ? emphasis : null

  return (
    <Card className="min-w-0">
      <CardHeader title="Цена и площадь" description="Цена в месяц без скидок, цвет — оператор." />
      <CardContent>
        {points.length === 0 ? (
          filtersActive ? (
            <EmptyState
              compact
              title="Нет позиций с ценой и площадью"
              description="Под выбранные фильтры не попало ни одной позиции, у которой известны и цена, и площадь."
              action={
                <Button size="sm" onClick={onResetFilters}>
                  <RotateCcw aria-hidden />
                  Сбросить фильтры
                </Button>
              }
            />
          ) : (
            <DataSparseNotice since={since} height={height}>
              Пока ни один источник не опубликовал цену вместе с площадью. Точки появятся после следующих сборов.
            </DataSparseNotice>
          )
        ) : points.length < 3 ? (
          <DataSparseNotice since={since} height={height}>
            {`На графике было бы всего ${formatCount(points.length, POSITIONS)} — это не сравнение. Ослабьте фильтры или посмотрите таблицу ниже.`}
          </DataSparseNotice>
        ) : (
          <div className={cn('transition-opacity duration-200', stale && 'opacity-60')}>
            <ScatterPriceSize
              ariaLabel={`Цена в месяц от площади: ${formatCount(points.length, POSITIONS)}, цвет — оператор, заполненные точки — свободные боксы`}
              data={points}
              height={height}
              unit="kr/мес"
              xUnit="площадь, м²"
              highlightLabel="свободно сейчас"
              otherLabel="занято или статус неизвестен"
              emphasis={activeEmphasis}
              onEmphasisChange={setEmphasis}
              onPointClick={(d) => {
                const row = byId.get(Number(d.id))
                if (row) onSelect(row)
              }}
            />
            {skipped > 0 && (
              <p className="mt-3 text-xs leading-5 text-fg-3">
                Не показаны {formatCount(skipped, POSITIONS)} без цены или площади — они есть в таблице.
              </p>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  )
}

/**
 * Tooltip footer for a scatter point: where it is and what it is. The bare operator line is gone —
 * it was the prefix of the facility name right under it («operators_7» / «operators_7 Example City
 * district_two»), and the availability word is now carried by the mark's own shape.
 */
export function scatterDetails(row: PriceRow, districtName: string) {
  return (
    <div className="space-y-1">
      <div>
        {row.facility_name} · {districtName}
      </div>
      <div>{categoryLabel(row.category)}</div>
      {/* Promo used to be --accent, which everywhere else in this app means "link". */}
      {(row.promo_text || row.promo_price_nok != null) && (
        <PromoBadge
          text={row.promo_text}
          promoPrice={row.promo_price_nok != null ? `по акции ${formatNok(row.promo_price_nok)}` : null}
          maxChars={34}
        />
      )}
    </div>
  )
}

export function withScatterDetails(points: PricePoint[], districtName: (key: string) => string) {
  return points.map((p) => ({
    ...p,
    // «1 m² · Locker · 1 м²» — the size was in the header, in the size row and in the raw name.
    title: displayListingName(p.row.name),
    rows:
      p.row.price_per_m2_nok != null
        ? [{ key: 'ppm2', label: 'За м²', value: formatNokPerM2(p.row.price_per_m2_nok) }]
        : undefined,
    details: scatterDetails(p.row, districtName(p.row.district_key)),
  }))
}

// ---------------------------------------------------------------------------------------------
// Price per m² by size bucket
// ---------------------------------------------------------------------------------------------

export interface BucketsCardProps {
  filters: PriceFilters
  /** Rows after all page filters (used when the endpoint cannot express the filters). */
  rows: readonly PriceRow[]
  index: FacilityIndex
  districtName: (key: string) => string
  districtOrder: readonly string[]
  groupBy: PriceBucketGroupBy
  onGroupByChange: (group: PriceBucketGroupBy) => void
}

type BucketView = 'chart' | 'table'

export function BucketsCard({
  filters,
  rows,
  index,
  districtName,
  districtOrder,
  groupBy,
  onGroupByChange,
}: BucketsCardProps) {
  const isDesktop = useIsDesktop()
  const [userView, setUserView] = useState<BucketView | null>(null)
  // Eight operators × six buckets is unreadable as bars on a phone: default to the table there.
  const view: BucketView = userView ?? (isDesktop || groupBy === 'district' ? 'chart' : 'table')

  /*
   * kr/м² is only comparable INSIDE one category — a container is structurally cheaper per m² than a
   * heated box, which is how «districts_4» landed at 55 kr/м² against everyone else's 250–300 and turned
   * the chart into an outlier plot with a permanent apology under it. The card therefore compares
   * heated boxes by default (the dominant category) and says so; the page filter still wins when the
   * reader has chosen categories there.
   */
  const [localCategory, setLocalCategory] = useState<Category | 'all'>('indoor_heated')
  const pageCategories = useMemo(() => filters.categories.filter(isCategory), [filters.categories])
  const categoryLocked = pageCategories.length > 0
  const effectiveCategories = useMemo<Category[]>(
    () => (categoryLocked ? pageCategories : localCategory === 'all' ? [] : [localCategory]),
    [categoryLocked, pageCategories, localCategory],
  )

  const scopedRows = useMemo(
    () => (effectiveCategories.length ? rows.filter((r) => effectiveCategories.includes(r.category)) : rows),
    [rows, effectiveCategories],
  )

  const clientMode = needsClientBuckets(filters, groupBy)
  const query = usePriceBuckets(
    {
      group: groupBy,
      category: effectiveCategories.length ? effectiveCategories : undefined,
      available_only: filters.onlyAvailable || undefined,
    },
    { enabled: !clientMode },
  )

  const clientGroups = useMemo(
    () => (clientMode ? computePriceBuckets(scopedRows, { groupBy, index, districtName, districtOrder }) : null),
    [clientMode, scopedRows, groupBy, index, districtName, districtOrder],
  )

  // Hint only when the compared slice really mixes categories — now the rare case, not the default.
  const mixedCategories = useMemo(
    () => new Set(scopedRows.filter((r) => r.price_nok != null && r.size_m2 != null).map((r) => r.category)).size > 1,
    [scopedRows],
  )

  const categoryOptions = useMemo(() => {
    const present = countBy(rows, (r) => r.category, CATEGORIES)
    return [
      { value: 'all' as const, label: 'Все категории' },
      ...present.map((c) => ({ value: c.value as Category, label: categoryLabel(c.value) })),
    ]
  }, [rows])

  const body = (groups: readonly PriceBucketGroup[], group: PriceBucketGroupBy, stale: boolean) => {
    const model = bucketChartModel(groups, group, group === 'district' ? filters.districts : [])
    if (model.cells === 0) {
      return (
        <EmptyState
          compact
          title="Нет позиций с ценой и площадью"
          description="Для этого среза нечего сравнивать — ослабьте фильтры."
        />
      )
    }
    return (
      <div className="space-y-3">
        {view === 'chart' ? (
          <DotPlot
            ariaLabel={`Медианная цена за м² по размерам боксов, ${group === 'district' ? 'по районам' : 'по операторам'}`}
            unit="медиана, kr/м² в месяц"
            rowUnit="размер, м²"
            data={model.rows}
            series={model.series}
            stale={stale}
            describe={(row: BarRow, key: string) => {
              const n = row[countKey(key)]
              return typeof n === 'number' && n > 0 ? formatCount(n, ['поз.', 'поз.', 'поз.']) : 'нет позиций'
            }}
          />
        ) : (
          <BucketMatrix model={model} stale={stale} groupLabel={group === 'district' ? 'Район' : 'Оператор'} />
        )}
        <BucketNotes model={model} mixedCategories={mixedCategories} />
      </div>
    )
  }

  return (
    <Card className="min-w-0">
      <CardHeader
        title="Цена за м² по размерам"
        // No subtitle: the «Районы | Операторы» control already says what is grouped and the unit
        // caption above the plot already says «медиана». Three statements of one fact in 60px.
        className="flex-wrap"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Select
              aria-label="Категория боксов"
              size="sm"
              className="w-auto"
              value={categoryLocked ? 'locked' : localCategory}
              onValueChange={(v) => setLocalCategory(v as Category | 'all')}
              disabled={categoryLocked}
              options={
                categoryLocked
                  ? [{ value: 'locked', label: pageCategories.map(categoryLabel).join(', ') }]
                  : categoryOptions
              }
            />
            <SegmentedControl
              aria-label="Группировка"
              size="sm"
              value={groupBy}
              onValueChange={onGroupByChange}
              options={[
                { value: 'district', label: 'Районы' },
                { value: 'operator', label: 'Операторы' },
              ]}
            />
            <SegmentedControl
              aria-label="Вид"
              size="sm"
              value={view}
              onValueChange={setUserView}
              options={[
                { value: 'chart', label: <ChartColumn aria-hidden />, ariaLabel: 'График' },
                { value: 'table', label: <Table2 aria-hidden />, ariaLabel: 'Таблица' },
              ]}
            />
          </div>
        }
      />
      <CardContent>
        {clientGroups ? (
          body(clientGroups.groups, clientGroups.group, false)
        ) : (
          <QueryState query={query} compact skeleton={<ChartSkeleton height={isDesktop ? 330 : 290} />}>
            {(data, { stale }) => body(data.groups, data.group, stale)}
          </QueryState>
        )}
      </CardContent>
    </Card>
  )
}

/**
 * One caveat line under the plot, with the rest behind an (i). Two stacked disclaimer paragraphs
 * were four lines of grey prose under a 300px chart.
 */
function BucketNotes({ model, mixedCategories }: { model: BucketChartModel; mixedCategories: boolean }) {
  const notes: { short: string; full: string }[] = []
  if (mixedCategories) {
    notes.push({
      // «сравнивайте однородное» had no antecedent and asked the reader to compensate for a data
      // problem the card can avoid — it now defaults to one category, so this is the rare case.
      short: 'В выборку попали разные категории боксов — сравнивайте внутри одной категории.',
      full: 'Контейнеры обычно дешевле за м², чем отапливаемые боксы. Выберите одну категорию в переключателе над графиком, чтобы сравнение было честным.',
    })
  }
  if (model.thinCells > 0) {
    const short =
      model.thinCells === model.cells
        ? 'В каждой ячейке одна-две позиции — это ориентир.'
        : `${formatCount(model.thinCells, ['ячейка', 'ячейки', 'ячеек'])} из ${formatInt(model.cells)} — по одной-двум позициям.`
    notes.push({
      short,
      full: 'Медиана по одной-двум позициям показывает конкретное объявление, а не уровень цен: относитесь к таким ячейкам как к ориентиру.',
    })
  }
  if (!notes.length) return null
  const [first, ...rest] = notes
  return (
    <p className="flex items-start gap-1.5 text-xs leading-5 text-fg-3">
      <span className="min-w-0">{first.short}</span>
      <Tooltip
        content={
          <span className="block space-y-1.5">
            {notes.map((n) => (
              <span key={n.short} className="block">
                {n.full}
              </span>
            ))}
          </span>
        }
      >
        <button type="button" className="focus-ring -m-1 shrink-0 rounded p-1 text-fg-3 hover:text-fg" aria-label="Подробнее об оговорках">
          <Info className="size-3.5" aria-hidden />
        </button>
      </Tooltip>
      {rest.length > 0 && <span className="sr-only">{rest.map((n) => n.short).join(' ')}</span>}
    </p>
  )
}

/** Table twin of the grouped bars: groups × size buckets, median kr/м² with the listing count. */
function BucketMatrix({ model, stale, groupLabel }: { model: BucketChartModel; stale: boolean; groupLabel: string }) {
  const theme = useChartTheme()
  return (
    <div className="space-y-2">
    <p className="text-right text-[11px] text-fg-3">медиана, kr/м² в месяц · число позиций</p>
    <Table
      className={cn('min-w-[36rem] transition-opacity', stale && 'opacity-60')}
      containerClassName="-mx-4 sm:-mx-5 w-auto"
    >
      <caption className="sr-only">Медианная цена за м² в месяц по размерам боксов</caption>
      <TableHeader>
        <TableRow>
          <TableHead className="sticky left-0 z-10 bg-surface">{groupLabel}</TableHead>
          {SIZE_BUCKETS.map((b) => (
            <TableHead key={b.key} align="right">
              {b.label}
            </TableHead>
          ))}
        </TableRow>
      </TableHeader>
      <TableBody>
        {model.series.map((s: BucketSeries) => (
          <TableRow key={s.key}>
            <TableCell className="sticky left-0 z-10 max-w-[11rem] bg-surface">
              <span className="flex min-w-0 items-center gap-2">
                <LegendSwatch color={resolveColor(theme, s.color)} shape="rect" />
                <span className="truncate text-[13px]">{s.label}</span>
              </span>
            </TableCell>
            {model.rows.map((row) => {
              const v = row[s.key]
              const n = row[countKey(s.key)]
              return (
                <TableCell key={row.category} align="right" className="whitespace-nowrap">
                  {typeof v === 'number' ? (
                    <>
                      <span className="text-[13px] text-fg">{formatInt(v)}</span>
                      <span className="block text-[11px] text-fg-3">{typeof n === 'number' ? `${n} поз.` : ''}</span>
                    </>
                  ) : (
                    <span className="text-fg-4" aria-label="нет данных">
                      —
                    </span>
                  )}
                </TableCell>
              )
            })}
          </TableRow>
        ))}
      </TableBody>
    </Table>
    </div>
  )
}
