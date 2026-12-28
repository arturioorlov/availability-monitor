/**
 * Listings of a facility: category / status filters, a sortable table on desktop and cards on phones.
 * A row opens the listing history drawer.
 */
import { PackageSearch, SearchX } from 'lucide-react'
import { useMemo, useState } from 'react'

import type { Category, Listing } from '@/api/types'
import { Button } from '@/components/ui/button'
import { FilterBar, FilterField, Section } from '@/components/ui/layout'
import { Select } from '@/components/ui/select'
import { Switch } from '@/components/ui/separator'
import { EmptyState } from '@/components/ui/states'
import { ResponsiveTable, dominantValue, type ColumnDef } from '@/components/ui/table'
import { displayListingName } from '@/lib/event-text'
import { EMPTY, formatCount, formatDate, formatInt, formatM2, formatNok } from '@/lib/format'
import { categoryLabel, listingStatusLabel } from '@/lib/i18n'

import {
  activeListingFilters,
  DEFAULT_LISTING_FILTERS,
  filterListings,
  isListingPresent,
  listingFacets,
  pricePerM2,
  STATUS_GROUP_LABELS,
  statusRank,
  type ListingFilters,
  type StatusFilter,
} from './listings'
import { ListingStatusBadge, PromoPill } from './parts'

type ColumnId = 'name' | 'size' | 'category' | 'price' | 'ppm2' | 'promo' | 'status' | 'first'

export interface ListingsSectionProps {
  listings: readonly Listing[]
  selectedId: number | null
  onOpen: (listing: Listing) => void
  stale?: boolean
}

export function ListingsSection({ listings, selectedId, onOpen, stale }: ListingsSectionProps) {
  const [filters, setFilters] = useState<ListingFilters>(DEFAULT_LISTING_FILTERS)
  const facets = useMemo(() => listingFacets(listings, filters), [listings, filters])
  const rows = useMemo(() => filterListings(listings, filters), [listings, filters])
  const active = activeListingFilters(filters)
  const reset = () => setFilters(DEFAULT_LISTING_FILTERS)

  const categoryOptions = [
    { value: 'all', label: 'Все категории' },
    ...facets.categories.map((c) => ({ value: c.value, label: `${categoryLabel(c.value)} · ${c.count}` })),
  ]
  const statusOptions = [
    { value: 'all', label: 'Все статусы' },
    ...facets.statuses.map((s) => ({ value: s.value, label: `${STATUS_GROUP_LABELS[s.value]} · ${s.count}` })),
  ]
  // keep a selected value visible even when its count dropped to zero
  if (filters.category !== 'all' && !categoryOptions.some((o) => o.value === filters.category))
    categoryOptions.push({ value: filters.category, label: `${categoryLabel(filters.category)} · 0` })
  if (filters.status !== 'all' && !statusOptions.some((o) => o.value === filters.status))
    statusOptions.push({ value: filters.status, label: `${STATUS_GROUP_LABELS[filters.status]} · 0` })

  /**
   * A column whose value is identical on every visible row is not data: it is a fact about the
   * selection. Those columns collapse into one line above the table («Все позиции: …»), which is
   * what kept two full columns of identical teal promo pills and green status chips on screen.
   */
  const constant = useMemo(() => {
    if (rows.length < 2) return { ids: new Set<ColumnId>(), facts: [] as string[], dominantPromo: null as string | null }
    const same = <T,>(get: (l: Listing) => T) => rows.every((l) => Object.is(get(l), get(rows[0])))
    const ids = new Set<ColumnId>()
    const facts: string[] = []
    if (same((l) => l.category)) {
      ids.add('category')
      facts.push(categoryLabel(rows[0].category))
    }
    const promoOf = (l: Listing) => l.state?.promo_text ?? ''
    if (same(promoOf)) {
      ids.add('promo')
      facts.push(promoOf(rows[0]) ? `акция: ${promoOf(rows[0])}` : 'без акций')
    }
    const statusOf = (l: Listing) => (isListingPresent(l) ? (l.state?.status ?? 'unknown') : '__absent')
    if (same(statusOf) && same((l) => l.state?.available_from ?? null)) {
      ids.add('status')
      facts.push(statusOf(rows[0]) === '__absent' ? 'нет на сайте' : listingStatusLabel(rows[0].state?.status))
    }
    // NEAR-uniform is the common case that the all-or-nothing collapse misses: «1 kr første måned» on
    // 8 of 9 rows is still an outlined teal badge stack that reads as decoration. Keep the column,
    // dim the majority value, and let the one row that differs be the thing the eye lands on.
    const dominant = dominantValue(rows, promoOf)
    return { ids, facts, dominantPromo: !ids.has('promo') && dominant ? dominant : null }
  }, [rows])

  const allColumns = useMemo<ColumnDef<Listing, ColumnId>[]>(
    () => [
      {
        id: 'name',
        header: 'Позиция',
        cell: (l) => <ListingName listing={l} />,
        sortValue: (l) => l.name,
        className: 'max-w-[18rem]',
      },
      {
        id: 'size',
        header: 'Размер',
        align: 'right',
        cell: (l) => formatM2(l.size_m2),
        sortValue: (l) => l.size_m2,
        className: 'whitespace-nowrap',
      },
      {
        id: 'category',
        header: 'Категория',
        cell: (l) => <span className="text-fg-2">{categoryLabel(l.category)}</span>,
        sortValue: (l) => categoryLabel(l.category),
        className: 'whitespace-nowrap',
      },
      {
        id: 'price',
        header: 'Цена/мес',
        align: 'right',
        cell: (l) => <PriceCell listing={l} />,
        sortValue: (l) => l.state?.price_nok,
        className: 'whitespace-nowrap',
      },
      {
        id: 'ppm2',
        // One convention across pages: «За м²» in the header, bare numbers in the cells, unit once.
        header: 'За м²',
        align: 'right',
        cell: (l) => {
          const v = pricePerM2(l)
          return v == null ? <span className="text-fg-3">{EMPTY}</span> : formatInt(v)
        },
        sortValue: (l) => pricePerM2(l),
      },
      {
        id: 'promo',
        header: 'Акция',
        cell: (l) =>
          l.state?.promo_text ? (
            <PromoPill text={l.state.promo_text} muted={l.state.promo_text === constant.dominantPromo} />
          ) : (
            <span className="text-fg-3">{EMPTY}</span>
          ),
      },
      {
        id: 'status',
        header: 'Статус',
        cell: (l) => <ListingStatusBadge listing={l} />,
        sortValue: (l) => statusRank(l),
      },
      {
        id: 'first',
        header: 'Появилась',
        align: 'right',
        cell: (l) => <span className="whitespace-nowrap text-fg-2">{formatDate(l.first_seen_at)}</span>,
        sortValue: (l) => Date.parse(l.first_seen_at),
      },
    ],
    [constant.dominantPromo],
  )
  const columns = useMemo(() => allColumns.filter((c) => !constant.ids.has(c.id)), [allColumns, constant])

  const description =
    listings.length > 0
      ? `${formatCount(facets.present, ['позиция', 'позиции', 'позиций'])} на сайте. Нажмите на позицию, чтобы увидеть историю цены и статуса.`
      : undefined

  return (
    <Section title="Позиции" description={description}>
      {listings.length === 0 ? (
        <div className="rounded-xl border border-line bg-surface">
          <EmptyState
            compact
            icon={PackageSearch}
            title="Позиций нет"
            description="Источник пока не прислал ни одного размера или бокса. Позиции появятся после первого успешного сбора."
          />
        </div>
      ) : (
        <>
          <FilterBar
            activeCount={active}
            onReset={reset}
            summary={active ? `${rows.length} из ${filters.showAbsent ? listings.length : facets.present}` : undefined}
          >
            <FilterField label="Категория" htmlFor="listings-category">
              <Select
                id="listings-category"
                size="sm"
                value={filters.category}
                onValueChange={(v) => setFilters((f) => ({ ...f, category: v as Category | 'all' }))}
                options={categoryOptions}
                className="sm:w-52"
              />
            </FilterField>
            <FilterField label="Статус" htmlFor="listings-status">
              <Select
                id="listings-status"
                size="sm"
                value={filters.status}
                onValueChange={(v) => setFilters((f) => ({ ...f, status: v as StatusFilter }))}
                options={statusOptions}
                className="sm:w-48"
              />
            </FilterField>
            {facets.absent > 0 && (
              <div className="flex h-8 items-center gap-2 self-end">
                <Switch
                  id="listings-absent"
                  checked={filters.showAbsent}
                  onCheckedChange={(checked) => setFilters((f) => ({ ...f, showAbsent: checked }))}
                />
                <label htmlFor="listings-absent" className="num cursor-pointer text-[13px] text-fg-2">
                  Пропавшие с сайта ({facets.absent})
                </label>
              </div>
            )}
          </FilterBar>

          {constant.facts.length > 0 && (
            <p className="text-[13px] leading-5 text-fg-3">
              У всех показанных позиций одинаково: <span className="text-fg-2">{constant.facts.join(' · ')}</span>
            </p>
          )}
          {constant.dominantPromo && (
            <p className="text-[13px] leading-5 text-fg-3">
              Почти у всех акция <span className="text-fg-2">{constant.dominantPromo}</span> — в колонке «Акция» выделены
              исключения.
            </p>
          )}

          <div className="md:overflow-hidden md:rounded-xl md:border md:border-line md:bg-surface">
            <ResponsiveTable
              data={rows}
              columns={columns}
              getRowKey={(l) => l.id}
              onRowClick={onOpen}
              selectedKey={selectedId}
              initialSort={{ key: 'size', direction: 'asc' }}
              stale={stale}
              dense
              dimRow={(l) => l.state?.available === false || !isListingPresent(l)}
              caption="Позиции площадки"
              renderMobileCard={(l) => <ListingMobileCard listing={l} />}
              empty={
                <div className="rounded-xl border border-line bg-surface md:border-0">
                  <EmptyState
                    compact
                    icon={SearchX}
                    title="Нет позиций под эти фильтры"
                    description="Измените категорию или статус."
                    action={
                      <Button variant="secondary" size="sm" onClick={reset}>
                        Сбросить фильтры
                      </Button>
                    }
                  />
                </div>
              }
            />
          </div>
        </>
      )}
    </Section>
  )
}

function ListingName({ listing }: { listing: Listing }) {
  const s = listing.state
  const extra: string[] = []
  if (listing.granularity === 'type') {
    extra.push('тип')
    if (s?.total_count != null) extra.push(`всего ${formatInt(s.total_count)}`)
    if (s?.capacity_lower_bound != null && s.capacity_lower_bound > 0) extra.push(`не меньше ${formatInt(s.capacity_lower_bound)}`)
  }
  return (
    <div className="min-w-0">
      {/* the «Размер» column already carries «1,3 м²»; the raw «1,3 m2 / 4,6 m3» suffix put 1.3 and 1,3 side by side */}
      <span className={isListingPresent(listing) ? 'font-medium' : 'font-medium text-fg-3'} title={listing.name}>
        {displayListingName(listing.name)}
      </span>
      {extra.length > 0 && <span className="num block text-xs text-fg-3">{extra.join(' · ')}</span>}
    </div>
  )
}

function PriceCell({ listing }: { listing: Listing }) {
  const s = listing.state
  if (s?.price_nok == null) return <span className="text-fg-3">{EMPTY}</span>
  return (
    <div>
      <span className="text-fg">{formatNok(s.price_nok)}</span>
      {s.promo_price_nok != null && <span className="block text-xs text-accent">по акции {formatNok(s.promo_price_nok)}</span>}
    </div>
  )
}

function ListingMobileCard({ listing }: { listing: Listing }) {
  const s = listing.state
  const ppm2 = pricePerM2(listing)
  return (
    <div className="space-y-2.5">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <ListingName listing={listing} />
          <span className="num mt-0.5 block text-xs text-fg-3">
            {formatM2(listing.size_m2)} · {categoryLabel(listing.category)}
          </span>
        </div>
        <ListingStatusBadge listing={listing} />
      </div>
      <div className="num flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 text-[13px]">
        <span className="text-fg">
          {s?.price_nok != null ? formatNok(s.price_nok) : EMPTY}
          <span className="text-fg-3">/мес</span>
          {s?.promo_price_nok != null && <span className="text-accent"> · по акции {formatNok(s.promo_price_nok)}</span>}
        </span>
        <span className="text-fg-3">{ppm2 != null ? `${formatInt(ppm2)} kr/м²` : 'цена за м² —'}</span>
      </div>
      {s?.promo_text && <PromoPill text={s.promo_text} className="max-w-full" />}
    </div>
  )
}
