import { ArrowDownRight, ArrowUpRight } from 'lucide-react'
import { useMemo, useState } from 'react'

import type { PriceRow } from '@/api/types'
import { Badge, PromoBadge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Select } from '@/components/ui/select'
import { StatusBadge } from '@/components/ui/status-badge'
import { ResponsiveTable, compareValues, dominantValue, type ColumnDef, type SortState } from '@/components/ui/table'
import { cn } from '@/lib/cn'
import { displayListingName } from '@/lib/event-text'
import { EMPTY, formatCount, formatDate, formatInt, formatM2, formatNok, formatPercent } from '@/lib/format'
import { useIsDesktop } from '@/lib/hooks'
import { categoryLabel } from '@/lib/i18n'

import { priceChangePct, statusRank } from './price-model'

/** Rows shown before «Показать все»: the full list of ~100 positions is a long scroll on a phone. */
export const PRICE_ROWS_PREVIEW = 30

export type PriceSortKey = 'name' | 'category' | 'size' | 'price' | 'perm2' | 'promo' | 'status' | 'change'

export interface PriceTableProps {
  rows: readonly PriceRow[]
  districtName: (key: string) => string
  sort: SortState<PriceSortKey> | null
  onSortChange: (sort: SortState<PriceSortKey> | null) => void
  onSelect: (row: PriceRow) => void
  selectedId: number | null
  /** Show the "Изменение цены" column (hidden while no price has changed yet). */
  showChanges: boolean
  stale?: boolean
}

/** Header click: asc → desc → off (same cycle as the shared useSort). */
export function nextSort(prev: SortState<PriceSortKey> | null, key: PriceSortKey): SortState<PriceSortKey> | null {
  if (!prev || prev.key !== key) return { key, direction: 'asc' }
  if (prev.direction === 'asc') return { key, direction: 'desc' }
  return null
}

const MOBILE_SORTS: { value: string; label: string; sort: SortState<PriceSortKey> | null }[] = [
  { value: 'default', label: 'По районам и площадкам', sort: null },
  { value: 'size-asc', label: 'Размер: меньше → больше', sort: { key: 'size', direction: 'asc' } },
  { value: 'price-asc', label: 'Цена: дешевле → дороже', sort: { key: 'price', direction: 'asc' } },
  { value: 'price-desc', label: 'Цена: дороже → дешевле', sort: { key: 'price', direction: 'desc' } },
  { value: 'perm2-asc', label: 'За м²: дешевле → дороже', sort: { key: 'perm2', direction: 'asc' } },
  { value: 'perm2-desc', label: 'За м²: дороже → дешевле', sort: { key: 'perm2', direction: 'desc' } },
  { value: 'status-asc', label: 'Сначала свободные', sort: { key: 'status', direction: 'asc' } },
]

function PriceChangeCell({ row, compact }: { row: PriceRow; compact?: boolean }) {
  const change = row.last_price_change
  const pct = priceChangePct(change)
  if (!change || pct == null) return <span className="text-fg-4">{EMPTY}</span>
  const Icon = pct > 0 ? ArrowUpRight : pct < 0 ? ArrowDownRight : null
  const verb = pct > 0 ? 'выросла' : pct < 0 ? 'снизилась' : 'не изменилась'
  return (
    <span
      className="inline-flex flex-col items-end leading-tight"
      aria-label={`Цена ${verb} на ${formatPercent(Math.abs(pct))} ${formatDate(change.detected_at)}`}
      title={change.old_price_nok != null && change.new_price_nok != null ? `${formatNok(change.old_price_nok)} → ${formatNok(change.new_price_nok)}` : undefined}
    >
      <span className="inline-flex items-center gap-0.5 whitespace-nowrap text-fg">
        {Icon && <Icon className="size-3.5 text-fg-3" aria-hidden />}
        {formatPercent(pct, { signed: true })}
      </span>
      {!compact && <span className="whitespace-nowrap text-[11px] text-fg-3">{formatDate(change.detected_at)}</span>}
    </span>
  )
}

export function PriceTable({
  rows,
  districtName,
  sort,
  onSortChange,
  onSelect,
  selectedId,
  showChanges,
  stale,
}: PriceTableProps) {
  const isDesktop = useIsDesktop()

  // In natural order the table groups by facility, so the facility line under every name would just
  // repeat the group header directly above it.
  const grouped = sort === null

  /**
   * A column whose value is identical on every visible row is not data, it is a fact about the
   * selection — the same rule the facility page's listings table already applies. «Отапливаемый» on
   * 20 consecutive rows is one word said twenty times.
   */
  const uniformCategory = useMemo(() => {
    if (rows.length < 2) return null
    const first = rows[0].category
    return rows.every((r) => r.category === first) ? first : null
  }, [rows])

  // Near-uniform: keep the column, but render the majority value quietly so the exceptions — the
  // only rows a reader is actually scanning this column for — are what the eye lands on.
  const dominantCategory = useMemo(
    () => (uniformCategory ? null : dominantValue(rows, (r) => r.category)),
    [rows, uniformCategory],
  )

  const columns = useMemo(() => {
    const cols: ColumnDef<PriceRow, PriceSortKey>[] = [
      {
        id: 'name',
        header: 'Позиция',
        sortValue: (r) => `${r.facility_name} ${r.name}`,
        className: 'max-w-[19rem]',
        cell: (r) => (
          <div className="min-w-0">
            <p className="truncate font-medium" title={r.name}>
              {displayListingName(r.name)}
            </p>
            {!grouped && (
              <p className="truncate text-xs text-fg-3" title={`${r.facility_name} · ${districtName(r.district_key)}`}>
                {r.facility_name} · {districtName(r.district_key)}
                {/* the category column only fits from xl */}
                {!uniformCategory && <span className="xl:hidden"> · {categoryLabel(r.category)}</span>}
              </p>
            )}
          </div>
        ),
      },
      {
        id: 'category',
        header: 'Категория',
        sortValue: (r) => categoryLabel(r.category),
        className: 'hidden xl:table-cell',
        headClassName: 'hidden xl:table-cell',
        cell: (r) => (
          <span className={cn('whitespace-nowrap text-[13px]', r.category === dominantCategory ? 'text-fg-4' : 'text-fg-2')}>
            {categoryLabel(r.category)}
          </span>
        ),
      },
      {
        id: 'size',
        header: 'Размер',
        align: 'right',
        sortValue: (r) => r.size_m2,
        cell: (r) => <span className="whitespace-nowrap">{formatM2(r.size_m2)}</span>,
      },
      {
        id: 'price',
        header: 'Цена/мес',
        align: 'right',
        sortValue: (r) => r.price_nok,
        cell: (r) => (
          <span className="inline-flex flex-col items-end whitespace-nowrap leading-tight">
            {/* no explicit ink: rented rows are dimmed at the row level so free ones pop */}
            <span className="font-medium">{formatNok(r.price_nok)}</span>
            {r.promo_price_nok != null && <span className="text-[11px] text-accent">по акции {formatNok(r.promo_price_nok)}</span>}
          </span>
        ),
      },
      {
        id: 'perm2',
        header: 'За м²',
        align: 'right',
        sortValue: (r) => r.price_per_m2_nok,
        // The header states the unit; the cells stay bare tabular numbers, as on the facility page.
        cell: (r) => (
          <span className="whitespace-nowrap text-fg-2">
            {r.price_per_m2_nok == null ? EMPTY : formatInt(r.price_per_m2_nok)}
          </span>
        ),
      },
      {
        id: 'status',
        header: 'Статус',
        sortValue: (r) => statusRank(r.status),
        cell: (r) => <StatusBadge status={r.status} count={r.available_count} size="sm" />,
      },
    ]
    if (uniformCategory) {
      const i = cols.findIndex((c) => c.id === 'category')
      if (i >= 0) cols.splice(i, 1)
    }
    if (showChanges) {
      cols.push({
        id: 'change',
        header: 'Изм. цены',
        align: 'right',
        sortValue: (r) => priceChangePct(r.last_price_change),
        cell: (r) => <PriceChangeCell row={r} />,
      })
    }
    return cols
  }, [districtName, showChanges, grouped, uniformCategory, dominantCategory])

  // facility → visible listing count / shared promo text, for the sticky group headers
  const groupCounts = useMemo(() => {
    const m = new Map<string, number>()
    for (const r of rows) m.set(r.facility_key, (m.get(r.facility_key) ?? 0) + 1)
    return m
  }, [rows])
  const groupPromo = useMemo(() => {
    const m = new Map<string, string | null>()
    for (const r of rows) {
      const text = r.promo_text ?? null
      if (!m.has(r.facility_key)) m.set(r.facility_key, text)
      else if (m.get(r.facility_key) !== text) m.set(r.facility_key, null)
    }
    return m
  }, [rows])

  const [expanded, setExpanded] = useState(false)
  const sorted = useMemo(() => {
    const get = sort ? columns.find((c) => c.id === sort.key)?.sortValue : undefined
    if (!sort || !get) return rows
    return [...rows].sort((a, b) => compareValues(get(a), get(b), sort.direction))
  }, [rows, columns, sort])
  const visible = expanded || sorted.length <= PRICE_ROWS_PREVIEW + 5 ? sorted : sorted.slice(0, PRICE_ROWS_PREVIEW)

  const mobileSortValue =
    MOBILE_SORTS.find((o) => o.sort?.key === sort?.key && o.sort?.direction === sort?.direction)?.value ??
    (sort ? 'custom' : 'default')

  return (
    <div className="space-y-3">
      {uniformCategory && (
        <p className="text-[13px] leading-5 text-fg-3">
          У всех показанных позиций одна категория: <span className="text-fg-2">{categoryLabel(uniformCategory)}</span>
        </p>
      )}
      {!isDesktop && (
        <div className="flex items-center justify-between gap-3">
          <label htmlFor="prices-sort" className="text-xs font-medium text-fg-3">
            Сортировка
          </label>
          <Select
            id="prices-sort"
            size="sm"
            className="w-auto min-w-52"
            value={mobileSortValue}
            onValueChange={(v) => onSortChange(MOBILE_SORTS.find((o) => o.value === v)?.sort ?? null)}
            options={[
              ...MOBILE_SORTS.map((o) => ({ value: o.value, label: o.label })),
              ...(mobileSortValue === 'custom' ? [{ value: 'custom', label: 'Своя сортировка' }] : []),
            ]}
          />
        </div>
      )}
      <ResponsiveTable
        data={visible}
        columns={columns}
        getRowKey={(r) => r.listing_id}
        onRowClick={onSelect}
        selectedKey={selectedId}
        sort={sort}
        onSortChange={(key) => onSortChange(nextSort(sort, key))}
        stale={stale}
        dense
        dimRow={(r) => r.available === false}
        groupBy={(r) => ({
          key: r.facility_key,
          label: (
            <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
              <span className="text-fg">{r.facility_name}</span>
              <span className="text-fg-3">· {districtName(r.district_key)}</span>
              <span className="num text-fg-3">
                · {formatInt(groupCounts.get(r.facility_key) ?? 0)} поз.
              </span>
              {groupPromo.get(r.facility_key) && (
                <PromoBadge text={groupPromo.get(r.facility_key)} maxChars={40} className="ml-1" />
              )}
            </span>
          ),
        })}
        caption="Текущие цены: позиции, размер, цена в месяц, цена за м² и статус. Нажмите на строку, чтобы открыть историю."
        className={isDesktop ? 'rounded-xl border border-line bg-surface' : undefined}
        renderMobileCard={(r) => (
          <div className="space-y-2.5">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="font-medium text-fg">{displayListingName(r.name)}</p>
                <p className="truncate text-xs text-fg-3">
                  {r.facility_name} · {districtName(r.district_key)}
                </p>
              </div>
              <StatusBadge status={r.status} count={r.available_count} size="sm" />
            </div>
            {/* micro-labelled stats: without the table header, three bare numbers say nothing */}
            <dl className="grid grid-cols-3 gap-x-3">
              <div className="min-w-0">
                <dt className="text-[11px] leading-4 text-fg-3">Цена/мес</dt>
                <dd className="num text-[15px] font-semibold text-fg">{formatNok(r.price_nok)}</dd>
              </div>
              <div className="min-w-0">
                <dt className="text-[11px] leading-4 text-fg-3">Размер</dt>
                <dd className="num text-[15px] text-fg-2">{formatM2(r.size_m2)}</dd>
              </div>
              <div className="min-w-0">
                <dt className="text-[11px] leading-4 text-fg-3">За м²</dt>
                <dd className="num text-[15px] text-fg-2">{r.price_per_m2_nok == null ? EMPTY : formatInt(r.price_per_m2_nok)}</dd>
              </div>
            </dl>
            {r.promo_price_nok != null && (
              <p className="num text-[13px] text-accent">по акции {formatNok(r.promo_price_nok)}</p>
            )}
            <div className="flex flex-wrap items-center gap-1.5">
              <Badge variant="outline" size="sm">
                {categoryLabel(r.category)}
              </Badge>
              {/* No tooltip inside the card button: the full promo text is in the badge's aria-label. */}
              {r.promo_text && <PromoBadge text={r.promo_text} maxChars={200} className="max-w-full" />}
              {showChanges && r.last_price_change && (
                <span className="num ml-auto text-xs text-fg-3">
                  <PriceChangeCell row={r} compact />
                </span>
              )}
            </div>
          </div>
        )}
      />
      {sorted.length > visible.length || expanded ? (
        sorted.length > PRICE_ROWS_PREVIEW + 5 && (
          <div className="flex flex-wrap items-center gap-3">
            <Button variant="secondary" size="sm" onClick={() => setExpanded((v) => !v)} aria-expanded={expanded}>
              {expanded ? 'Свернуть' : `Показать все ${formatCount(sorted.length, ['позицию', 'позиции', 'позиций'])}`}
            </Button>
            {!expanded && (
              <span className="num text-xs text-fg-3">
                показаны первые {PRICE_ROWS_PREVIEW} — сортировка применяется ко всему списку
              </span>
            )}
          </div>
        )
      ) : null}
    </div>
  )
}
