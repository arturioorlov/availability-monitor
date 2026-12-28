/**
 * /prices — spec §4.5: price vs size scatter (colour = operator, filled = available), price per m²
 * by size bucket per district/operator, and the table of all current prices with promo badges.
 * One filter row (district, category, only available, only with promo) scopes every block below it;
 * filters live in the URL so a filtered view can be shared.
 */
import { SearchX, Tags } from 'lucide-react'
import { useCallback, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'

import { useAnalyticsSummary, useDistricts, useOverview, usePrices } from '@/api/hooks'
import { CATEGORIES, type PriceBucketGroupBy, type PriceRow } from '@/api/types'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader } from '@/components/ui/card'
import { FilterBar, FilterField, Section } from '@/components/ui/layout'
import { MultiSelect } from '@/components/ui/multi-select'
import { QueryState } from '@/components/ui/query-state'
import { Switch } from '@/components/ui/separator'
import { ChartSkeleton, Skeleton, TableSkeleton } from '@/components/ui/skeleton'
import { COLLECTION_STARTED_AT, DataSparseNotice, EmptyState } from '@/components/ui/states'
import type { SortState } from '@/components/ui/table'
import { formatCount, formatDayMonth, formatInt } from '@/lib/format'
import { useSearchParamList, useSearchParamState } from '@/lib/hooks'
import { categoryLabel } from '@/lib/i18n'

import { ListingHistorySheet } from './ListingHistorySheet'
import { BucketsCard, ScatterCard, withScatterDetails } from './PriceCharts'
import { PriceStats, PriceStatsSkeleton } from './PriceStats'
import { PriceTable, type PriceSortKey } from './PriceTable'
import {
  activeFilterCount,
  buildFacilityIndex,
  buildScatterPoints,
  countBy,
  districtNames,
  districtOrder,
  filterPriceRows,
  summarizePrices,
  type PriceFilters,
} from './price-model'

const POSITIONS: [string, string, string] = ['позиция', 'позиции', 'позиций']
const NO_ROWS: PriceRow[] = []

export default function PricesPage() {
  const prices = usePrices()
  const overview = useOverview()
  const districts = useDistricts()
  const summary = useAnalyticsSummary()
  const since = summary.data?.data_since ?? null

  const [districtFilter, setDistrictFilter] = useSearchParamList('district')
  const [categoryFilter, setCategoryFilter] = useSearchParamList('category')
  const [availableParam, setAvailableParam] = useSearchParamState<string>('available', '')
  const [promoParam, setPromoParam] = useSearchParamState<string>('promo', '')
  const [groupParam, setGroupParam] = useSearchParamState<string>('group', 'district')
  const groupBy: PriceBucketGroupBy = groupParam === 'operator' ? 'operator' : 'district'

  const filters = useMemo<PriceFilters>(
    () => ({
      districts: districtFilter,
      categories: categoryFilter,
      onlyAvailable: availableParam === '1',
      onlyPromo: promoParam === '1',
    }),
    [districtFilter, categoryFilter, availableParam, promoParam],
  )
  const resetFilters = useCallback(() => {
    setDistrictFilter([])
    setCategoryFilter([])
    setAvailableParam('')
    setPromoParam('')
  }, [setDistrictFilter, setCategoryFilter, setAvailableParam, setPromoParam])

  const index = useMemo(() => buildFacilityIndex(overview.data), [overview.data])
  const districtName = useMemo(() => districtNames(districts.data), [districts.data])
  const order = useMemo(() => districtOrder(districts.data), [districts.data])

  const allRows = prices.data ?? NO_ROWS
  const rows = useMemo(() => filterPriceRows(allRows, filters), [allRows, filters])
  const stats = useMemo(() => summarizePrices(rows, index), [rows, index])
  // Operator names come from /api/overview; wait for it (or its failure) so legend labels don't jump.
  const operatorsReady = overview.data !== undefined || overview.isError
  const scatter = useMemo(() => {
    const { points, skipped } = buildScatterPoints(rows, index)
    return { points: withScatterDetails(points, districtName), skipped }
  }, [rows, index, districtName])

  const districtOptions = useMemo(
    () => countBy(allRows, (r) => r.district_key, order).map((o) => ({ value: o.value, label: districtName(o.value), count: o.count })),
    [allRows, order, districtName],
  )
  const categoryOptions = useMemo(
    () => countBy(allRows, (r) => r.category, CATEGORIES).map((o) => ({ value: o.value, label: categoryLabel(o.value), count: o.count })),
    [allRows],
  )
  const hasChanges = useMemo(() => allRows.some((r) => r.last_price_change != null), [allRows])

  const [sort, setSort] = useState<SortState<PriceSortKey> | null>(null)
  const [selected, setSelected] = useState<PriceRow | null>(null)
  const [sheetOpen, setSheetOpen] = useState(false)
  const openerRef = useRef<HTMLElement | null>(null)
  const selectedRow = selected ? (allRows.find((r) => r.listing_id === selected.listing_id) ?? selected) : null
  const openRow = useCallback((row: PriceRow) => {
    openerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    setSelected(row)
    setSheetOpen(true)
  }, [])

  const activeCount = activeFilterCount(filters)

  return (
    <div className="space-y-5">
      <QueryState
        query={prices}
        skeleton={<PricesSkeleton />}
        isEmpty={(data) => data.length === 0}
        empty={
          <EmptyState
            icon={Tags}
            title="Цен пока нет"
            description="Цены появятся после первого успешного сбора. Проверьте, работают ли источники."
            action={
              <Button asChild variant="secondary" size="sm">
                <Link to="/collection">Открыть «Сбор данных»</Link>
              </Button>
            }
          />
        }
      >
        {(_data, { stale }) => (
          <div className="space-y-5">
            <FilterBar
              activeCount={activeCount}
              onReset={resetFilters}
              summary={
                activeCount
                  ? `${formatCount(rows.length, POSITIONS)} из ${formatInt(allRows.length)}`
                  : formatCount(allRows.length, POSITIONS)
              }
            >
              <FilterField label="Район">
                <MultiSelect
                  aria-label="Район"
                  allLabel="Все районы"
                  size="sm"
                  value={districtFilter}
                  onValueChange={setDistrictFilter}
                  options={districtOptions}
                />
              </FilterField>
              <FilterField label="Категория">
                <MultiSelect
                  aria-label="Категория"
                  allLabel="Все категории"
                  size="sm"
                  value={categoryFilter}
                  onValueChange={setCategoryFilter}
                  options={categoryOptions}
                />
              </FilterField>
              <label className="flex h-8 cursor-pointer items-center gap-2 self-end whitespace-nowrap text-[13px] text-fg-2">
                <Switch checked={filters.onlyAvailable} onCheckedChange={(on) => setAvailableParam(on ? '1' : '')} />
                Только свободные
              </label>
              <label className="flex h-8 cursor-pointer items-center gap-2 self-end whitespace-nowrap text-[13px] text-fg-2">
                <Switch checked={filters.onlyPromo} onCheckedChange={(on) => setPromoParam(on ? '1' : '')} />
                Только с акцией
              </label>
            </FilterBar>

            {rows.length === 0 ? (
              <Card>
                <EmptyState
                  icon={SearchX}
                  title="Под фильтры ничего не подходит"
                  description={
                    filters.onlyAvailable && filters.onlyPromo
                      ? 'Свободных позиций с акцией в этом срезе нет. Снимите один из переключателей.'
                      : 'Попробуйте другой район или категорию.'
                  }
                  action={
                    <Button size="sm" onClick={resetFilters}>
                      Сбросить фильтры
                    </Button>
                  }
                />
              </Card>
            ) : (
              <div className="space-y-8">
                <PriceStats summary={stats} stale={stale} />

                <div className="grid items-start gap-4 xl:grid-cols-2">
                  {operatorsReady ? (
                    <ScatterCard
                      points={scatter.points}
                      skipped={scatter.skipped}
                      stale={stale}
                      filtersActive={activeCount > 0}
                      onResetFilters={resetFilters}
                      onSelect={openRow}
                      since={since}
                    />
                  ) : (
                    <ChartCardSkeleton title="Цена и площадь" height={340} />
                  )}
                  <BucketsCard
                    filters={filters}
                    rows={rows}
                    index={index}
                    districtName={districtName}
                    districtOrder={order}
                    groupBy={groupBy}
                    onGroupByChange={(g) => setGroupParam(g)}
                  />
                </div>

                <Section
                  title="Все текущие цены"
                  description="Цены, которые операторы показывают сейчас. Нажмите на позицию, чтобы увидеть историю цены и статуса."
                >
                  {!hasChanges && (
                    <DataSparseNotice variant="inline">
                      {`Изменений цен пока не было: история копится с ${formatDayMonth(since ?? COLLECTION_STARTED_AT)}. Когда оператор поменяет цену, здесь появится колонка с изменением.`}
                    </DataSparseNotice>
                  )}
                  <PriceTable
                    rows={rows}
                    districtName={districtName}
                    sort={sort}
                    onSortChange={setSort}
                    onSelect={openRow}
                    selectedId={sheetOpen ? (selectedRow?.listing_id ?? null) : null}
                    showChanges={hasChanges}
                    stale={stale}
                  />
                </Section>
              </div>
            )}
          </div>
        )}
      </QueryState>

      <ListingHistorySheet
        row={selectedRow}
        open={sheetOpen}
        onOpenChange={setSheetOpen}
        districtName={districtName}
        returnFocusRef={openerRef}
      />
    </div>
  )
}

function ChartCardSkeleton({ title, height }: { title: string; height: number }) {
  return (
    <Card>
      <CardHeader title={title} />
      <CardContent>
        <ChartSkeleton height={height} />
      </CardContent>
    </Card>
  )
}

function PricesSkeleton() {
  return (
    <div className="space-y-5" role="status" aria-label="Загрузка цен">
      <div className="flex flex-wrap gap-3">
        <Skeleton className="h-8 w-40" />
        <Skeleton className="h-8 w-40" />
        <Skeleton className="h-8 w-36" />
      </div>
      <div className="space-y-8">
        <PriceStatsSkeleton />
        <div className="grid gap-4 xl:grid-cols-2">
          <ChartCardSkeleton title="Цена и площадь" height={340} />
          <ChartCardSkeleton title="Цена за м² по размерам" height={300} />
        </div>
        <div className="rounded-xl border border-line bg-surface">
          <TableSkeleton rows={8} columns={6} />
        </div>
      </div>
    </div>
  )
}
