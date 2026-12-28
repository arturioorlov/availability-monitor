/**
 * /facilities — every monitored facility as a card, grouped by district (or ranked by free share),
 * with filters by district, state and text in one row. Filters live in the URL (?district=&status=&sort=&q=).
 */
import { Search, SearchX, Warehouse } from 'lucide-react'
import { useMemo } from 'react'
import { Link } from 'react-router-dom'

import { useAnalyticsSummary, useDistricts, useFacilities } from '@/api/hooks'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { FilterBar, FilterField } from '@/components/ui/layout'
import { QueryState } from '@/components/ui/query-state'
import { SegmentedControl } from '@/components/ui/segmented-control'
import { Skeleton } from '@/components/ui/skeleton'
import { Select } from '@/components/ui/select'
import { EmptyState } from '@/components/ui/states'
import { StatusDot } from '@/components/ui/status-badge'
import { cn } from '@/lib/cn'
import { formatCount, osloDateKey } from '@/lib/format'
import { useIsDesktop, useNow, useSearchParamState } from '@/lib/hooks'
import { DISTRICT_ORDER, districtLabel, FACILITY_STATE_TONE } from '@/lib/i18n'

import {
  facilityStateCounts,
  filterFacilityCards,
  groupCardsByDistrict,
  sortFacilityCards,
  toFacilityCard,
  type FacilityCardModel,
  type FacilitySort,
  type FacilityStateFilter,
} from './facility-cards'
import { FacilityCard, FacilityCardSkeleton, SPARK_DAYS } from './FacilityCard'

const DAY = 86_400_000
const FACILITY_FORMS = ['площадка', 'площадки', 'площадок'] as const

const STATE_FILTERS: readonly FacilityStateFilter[] = ['all', 'available', 'soldout', 'unknown']
const STATE_FILTER_LABELS: Record<FacilityStateFilter, string> = {
  all: 'Все',
  available: 'Есть свободные',
  soldout: 'Всё занято',
  unknown: 'Нет данных',
}

const SORTS: readonly FacilitySort[] = ['district', 'free-desc', 'free-asc']
const SORT_LABELS: Record<FacilitySort, string> = {
  district: 'По районам',
  'free-desc': 'Больше свободных',
  'free-asc': 'Сначала заполненные',
}

const oneOf = <T extends string>(value: string, allowed: readonly T[], fallback: T): T =>
  (allowed as readonly string[]).includes(value) ? (value as T) : fallback

export default function FacilitiesPage() {
  const facilities = useFacilities()
  const summary = useAnalyticsSummary()
  const districts = useDistricts()
  const isDesktop = useIsDesktop()
  const now = useNow(60_000)

  const [districtParam, setDistrict] = useSearchParamState<string>('district', 'all')
  const [stateParam, setState] = useSearchParamState<string>('status', 'all')
  const [sortParam, setSort] = useSearchParamState<string>('sort', 'district')
  const [query, setQuery] = useSearchParamState<string>('q', '')
  const state = oneOf(stateParam, STATE_FILTERS, 'all')
  const sort = oneOf(sortParam, SORTS, 'district')

  const cards = useMemo<FacilityCardModel[]>(
    () => (facilities.data ?? []).map((f) => toFacilityCard(f, summary.data)),
    [facilities.data, summary.data],
  )

  const districtOptions = useMemo(() => {
    const fromApi = [...(districts.data ?? [])].sort((a, b) => a.sort_order - b.sort_order)
    const list = fromApi.length
      ? fromApi.map((d) => ({ key: d.key, name: d.name_ru }))
      : DISTRICT_ORDER.map((k) => ({ key: k as string, name: districtLabel(k) }))
    // districts that only appear in facility data
    for (const c of cards) if (!list.some((d) => d.key === c.districtKey)) list.push({ key: c.districtKey, name: districtLabel(c.districtKey) })
    return [
      { value: 'all', label: 'Все районы' },
      ...list.map((d) => ({ value: d.key, label: d.name })),
    ]
  }, [districts.data, cards])
  const district = districtOptions.some((o) => o.value === districtParam) ? districtParam : 'all'

  const counts = useMemo(() => facilityStateCounts(cards, { district, query }), [cards, district, query])
  const visible = useMemo(
    () => sortFacilityCards(filterFacilityCards(cards, { district, state, query }), sort),
    [cards, district, state, query, sort],
  )
  const groups = useMemo(
    () => (sort === 'district' ? groupCardsByDistrict(visible, districts.data ?? []) : []),
    [sort, visible, districts.data],
  )

  const activeCount = (district !== 'all' ? 1 : 0) + (state !== 'all' ? 1 : 0) + (query.trim() ? 1 : 0)
  const resetFilters = () => {
    setDistrict('all')
    setState('all')
    setQuery('')
  }

  // One query start per day for all card sparklines (a changing `from` would refetch every minute).
  const today = osloDateKey(now)
  const sparkFrom = useMemo(() => osloDateKey(Date.parse(`${today}T12:00:00Z`) - (SPARK_DAYS - 1) * DAY), [today])
  const nowMs = now.getTime()

  const stateOptions = STATE_FILTERS.map((s) => ({
    value: s,
    label: STATE_FILTER_LABELS[s],
    count: facilities.data ? counts[s] : undefined,
    icon: s === 'all' ? undefined : <StatusDot tone={FACILITY_STATE_TONE[s]} />,
  }))

  return (
    <div className="space-y-6">
      <FilterBar
        activeCount={activeCount}
        onReset={resetFilters}
        summary={facilities.data ? `${formatCount(visible.length, FACILITY_FORMS)}${activeCount ? ` из ${cards.length}` : ''}` : undefined}
      >
        <FilterField label="Район" htmlFor="facilities-district">
          <Select
            id="facilities-district"
            size="sm"
            value={district}
            onValueChange={setDistrict}
            options={districtOptions}
            className="sm:w-48"
          />
        </FilterField>
        {isDesktop ? (
          // Four state options need ~440px; one auto-fit track is ~250px, and the control used to
          // overflow and paint straight across «Порядок». Two tracks give it the room it needs.
          <FilterField label="Состояние" className="min-w-0 sm:col-span-2">
            <SegmentedControl
              aria-label="Состояние площадки"
              size="sm"
              value={state}
              onValueChange={setState}
              options={stateOptions}
            />
          </FilterField>
        ) : (
          <FilterField label="Состояние" htmlFor="facilities-state">
            <Select
              id="facilities-state"
              size="sm"
              value={state}
              onValueChange={setState}
              options={stateOptions.map((o) => ({
                value: o.value,
                label: o.count != null ? `${o.label} · ${o.count}` : o.label,
              }))}
            />
          </FilterField>
        )}
        <FilterField label="Порядок" htmlFor="facilities-sort">
          <Select
            id="facilities-sort"
            size="sm"
            value={sort}
            onValueChange={setSort}
            options={SORTS.map((s) => ({ value: s, label: SORT_LABELS[s] }))}
            className="sm:w-44"
          />
        </FilterField>
        <FilterField label="Поиск" htmlFor="facilities-q" className="basis-full sm:basis-auto">
          <Input
            id="facilities-q"
            type="search"
            size="sm"
            leading={<Search aria-hidden />}
            placeholder="Название или адрес"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className="sm:w-52"
            autoComplete="off"
          />
        </FilterField>
      </FilterBar>

      <QueryState
        query={facilities}
        skeleton={<FacilitiesSkeleton />}
        isEmpty={(d) => d.length === 0}
        empty={
          <EmptyState
            icon={Warehouse}
            title="Площадок пока нет"
            description="Реестр площадок пуст. Площадки появятся после настройки сбора."
            action={
              <Button asChild variant="secondary" size="sm">
                <Link to="/collection">Сбор данных</Link>
              </Button>
            }
          />
        }
      >
        {(_, { stale }) =>
          visible.length === 0 ? (
            <EmptyState
              icon={SearchX}
              title="Нет площадок под эти фильтры"
              description="Измените район, состояние или текст поиска."
              action={
                <Button variant="secondary" size="sm" onClick={resetFilters}>
                  Сбросить фильтры
                </Button>
              }
            />
          ) : sort === 'district' ? (
            <div className={cn('space-y-8 transition-opacity', stale && 'opacity-60')}>
              {groups.map((g) => (
                <section key={g.key} aria-labelledby={`district-${g.key}`} className="space-y-3">
                  <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                    <h2 id={`district-${g.key}`} className="text-base font-semibold tracking-[-0.01em] text-fg">
                      {g.name}
                    </h2>
                    <p className="num text-[13px] text-fg-3">
                      {formatCount(g.cards.length, FACILITY_FORMS)}
                      {g.available > 0 && ` · свободно в ${g.available}`}
                      {g.soldOut > 0 && ` · заполнено ${g.soldOut}`}
                    </p>
                  </div>
                  <CardGrid cards={g.cards} sparkFrom={sparkFrom} nowMs={nowMs} />
                </section>
              ))}
            </div>
          ) : (
            <div className={cn('transition-opacity', stale && 'opacity-60')}>
              <h2 className="sr-only">{SORT_LABELS[sort]}</h2>
              <CardGrid cards={visible} sparkFrom={sparkFrom} nowMs={nowMs} />
            </div>
          )
        }
      </QueryState>
    </div>
  )
}

function CardGrid({ cards, sparkFrom, nowMs }: { cards: FacilityCardModel[]; sparkFrom: string; nowMs: number }) {
  return (
    <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
      {cards.map((card) => (
        <li key={card.key} className="min-w-0">
          <FacilityCard card={card} sparkFrom={sparkFrom} nowMs={nowMs} />
        </li>
      ))}
    </ul>
  )
}

function FacilitiesSkeleton() {
  return (
    <div className="space-y-8" role="status" aria-label="Загрузка площадок">
      {[3, 2].map((n, i) => (
        <div key={i} className="space-y-3">
          <Skeleton className="h-5 w-40" />
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {Array.from({ length: n }, (_, j) => (
              <FacilityCardSkeleton key={j} />
            ))}
          </div>
        </div>
      ))}
    </div>
  )
}
