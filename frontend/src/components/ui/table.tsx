import { ArrowDown, ArrowUp, ChevronsUpDown } from 'lucide-react'
import {
  Fragment,
  forwardRef,
  useCallback,
  useMemo,
  useState,
  type HTMLAttributes,
  type KeyboardEvent,
  type ReactNode,
  type TdHTMLAttributes,
  type ThHTMLAttributes,
} from 'react'

import { cn } from '@/lib/cn'
import { useIsDesktop } from '@/lib/hooks'

// ---------------------------------------------------------------------------------------------
// Primitives
// ---------------------------------------------------------------------------------------------

/** Scroll container + <table>. Numbers in cells should use align="right" (tabular figures are on). */
export const Table = forwardRef<HTMLTableElement, HTMLAttributes<HTMLTableElement> & { containerClassName?: string }>(
  function Table({ className, containerClassName, ...props }, ref) {
    return (
      <div className={cn('scrollbar-thin relative w-full overflow-x-auto', containerClassName)}>
        <table ref={ref} className={cn('num w-full caption-bottom border-collapse text-sm', className)} {...props} />
      </div>
    )
  },
)

export function TableHeader({ className, ...props }: HTMLAttributes<HTMLTableSectionElement>) {
  return <thead className={cn('[&_tr]:border-b [&_tr]:border-line', className)} {...props} />
}

export function TableBody({ className, ...props }: HTMLAttributes<HTMLTableSectionElement>) {
  return <tbody className={cn('[&_tr:last-child]:border-0', className)} {...props} />
}

export interface TableRowProps extends HTMLAttributes<HTMLTableRowElement> {
  /** Row is clickable: hover state, pointer, Enter/Space activates onClick. */
  interactive?: boolean
  selected?: boolean
}

export const TableRow = forwardRef<HTMLTableRowElement, TableRowProps>(function TableRow(
  { className, interactive, selected, onClick, onKeyDown, ...props },
  ref,
) {
  const handleKey = (e: KeyboardEvent<HTMLTableRowElement>) => {
    onKeyDown?.(e)
    if (interactive && onClick && (e.key === 'Enter' || e.key === ' ')) {
      e.preventDefault()
      e.currentTarget.click()
    }
  }
  return (
    <tr
      ref={ref}
      className={cn(
        'border-b border-line transition-colors duration-100',
        interactive && 'focus-ring cursor-pointer hover:bg-surface-2 focus-visible:bg-surface-2',
        selected && 'bg-accent-soft hover:bg-accent-soft',
        className,
      )}
      tabIndex={interactive ? 0 : undefined}
      aria-selected={selected || undefined}
      onClick={onClick}
      onKeyDown={handleKey}
      {...props}
    />
  )
})

type Align = 'left' | 'right' | 'center'
const alignClass: Record<Align, string> = { left: 'text-left', right: 'text-right', center: 'text-center' }

export interface TableHeadProps extends ThHTMLAttributes<HTMLTableCellElement> {
  align?: Align
}

export function TableHead({ className, align = 'left', ...props }: TableHeadProps) {
  return (
    <th
      className={cn(
        'h-10 whitespace-nowrap px-3 align-middle text-xs font-medium text-fg-3 first:pl-4 last:pr-4',
        alignClass[align],
        className,
      )}
      {...props}
    />
  )
}

export interface TableCellProps extends TdHTMLAttributes<HTMLTableCellElement> {
  align?: Align
}

export function TableCell({ className, align = 'left', ...props }: TableCellProps) {
  return (
    <td
      className={cn('px-3 py-2.5 align-middle text-fg first:pl-4 last:pr-4', alignClass[align], className)}
      {...props}
    />
  )
}

// ---------------------------------------------------------------------------------------------
// Sorting
// ---------------------------------------------------------------------------------------------

export type SortDirection = 'asc' | 'desc'
export interface SortState<K extends string = string> {
  key: K
  direction: SortDirection
}

/**
 * The value shared by at least `share` of the rows, when there is one and it is not unanimous.
 * A column that is 90% one value is not a column of data — it is one fact plus a few exceptions,
 * so callers dim the dominant value and let the exceptions carry the ink.
 */
export function dominantValue<T>(rows: readonly T[], get: (row: T) => string, share = 0.7): string | null {
  if (rows.length < 4) return null
  const counts = new Map<string, number>()
  for (const r of rows) {
    const v = get(r)
    if (v) counts.set(v, (counts.get(v) ?? 0) + 1)
  }
  let best: [string, number] | null = null
  for (const e of counts) if (!best || e[1] > best[1]) best = e
  if (!best || best[1] === rows.length) return null
  return best[1] / rows.length >= share ? best[0] : null
}

export type SortValue = number | string | boolean | null | undefined

/** Compare with nulls always last, strings with ru locale. */
export function compareValues(a: SortValue, b: SortValue, direction: SortDirection): number {
  const aNull = a === null || a === undefined || (typeof a === 'number' && Number.isNaN(a))
  const bNull = b === null || b === undefined || (typeof b === 'number' && Number.isNaN(b))
  if (aNull && bNull) return 0
  if (aNull) return 1
  if (bNull) return -1
  let result: number
  if (typeof a === 'string' && typeof b === 'string') result = a.localeCompare(b, 'ru', { numeric: true })
  else result = Number(a) - Number(b)
  return direction === 'asc' ? result : -result
}

/**
 * Client-side sorting.
 *   const { sorted, sort, toggleSort } = useSort(rows, { size: r => r.size_m2, price: r => r.price_nok }, { key: 'size', direction: 'asc' })
 */
export function useSort<T, K extends string>(
  items: readonly T[] | undefined,
  accessors: Record<K, (item: T) => SortValue>,
  initial?: SortState<K> | null,
) {
  const [sort, setSort] = useState<SortState<K> | null>(initial ?? null)
  const toggleSort = useCallback((key: K) => {
    setSort((prev) => {
      if (!prev || prev.key !== key) return { key, direction: 'asc' }
      if (prev.direction === 'asc') return { key, direction: 'desc' }
      return null
    })
  }, [])
  const sorted = useMemo(() => {
    const list = items ? [...items] : []
    if (!sort) return list
    const get = accessors[sort.key]
    if (!get) return list
    return list.sort((a, b) => compareValues(get(a), get(b), sort.direction))
    // accessors are usually inline objects; sorting only depends on items + sort state
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items, sort])
  return { sorted, sort, setSort, toggleSort }
}

export interface SortableHeadProps<K extends string> extends Omit<TableHeadProps, 'onClick'> {
  sortKey: K
  sort: SortState<K> | null
  onSort: (key: K) => void
  children: ReactNode
}

/** Header cell with a sort button and aria-sort. */
export function SortableHead<K extends string>({ sortKey, sort, onSort, children, align = 'left', className, ...props }: SortableHeadProps<K>) {
  const active = sort?.key === sortKey
  const direction = active ? sort?.direction : undefined
  const Icon = direction === 'asc' ? ArrowUp : direction === 'desc' ? ArrowDown : ChevronsUpDown
  return (
    <TableHead
      align={align}
      aria-sort={direction === 'asc' ? 'ascending' : direction === 'desc' ? 'descending' : 'none'}
      className={cn('px-1.5 first:pl-2.5 last:pr-2.5', className)}
      {...props}
    >
      {/* The glyph hugs its label in EVERY column. `flex-row-reverse` on right-aligned headers put the
          chevron in front («⇅ Цена/мес») while left-aligned ones put it behind («Позиция ⇅»), and in a
          narrow right-aligned column it ended up floating a third of the cell away from its text. The
          button aligns left or right inside the cell; the label+chevron pair never breaks apart. */}
      <button
        type="button"
        onClick={() => onSort(sortKey)}
        className={cn(
          'focus-ring inline-flex h-7 items-center gap-1 rounded-md px-1.5 text-xs font-medium transition-colors hover:bg-surface-2 hover:text-fg',
          active ? 'text-fg' : 'text-fg-3',
        )}
      >
        {children}
        <Icon className={cn('size-3.5 shrink-0', !active && 'opacity-50')} aria-hidden />
      </button>
    </TableHead>
  )
}

// ---------------------------------------------------------------------------------------------
// Responsive table: table on md+, card list on mobile
// ---------------------------------------------------------------------------------------------

export interface ColumnDef<T, K extends string = string> {
  /** Stable id; also the sort key when `sortValue` is set. */
  id: K
  header: ReactNode
  cell: (row: T) => ReactNode
  sortValue?: (row: T) => SortValue
  align?: Align
  className?: string
  headClassName?: string
  /** Label in the mobile card (defaults to header when it's a string). Set false to hide on mobile. */
  mobileLabel?: ReactNode | false
}

export interface ResponsiveTableProps<T, K extends string = string> {
  data: readonly T[]
  columns: ColumnDef<T, K>[]
  getRowKey: (row: T) => string | number
  onRowClick?: (row: T) => void
  selectedKey?: string | number | null
  initialSort?: SortState<K> | null
  /** Controlled sort (optional). */
  sort?: SortState<K> | null
  onSortChange?: (key: K) => void
  /** Custom mobile card. Default: first column as title, the rest as label/value rows. */
  renderMobileCard?: (row: T) => ReactNode
  /**
   * Collapse a column that repeats the same value on every visible row into a group header band
   * (desktop only, and only while the table is in its natural order — a sort would fragment groups).
   * Nineteen consecutive rows repeating «facilities_1 · districts_1» is not data.
   */
  groupBy?: (row: T) => { key: string; label: ReactNode } | null
  /** Rows to render de-emphasised (e.g. already rented units, so the free ones pop). */
  dimRow?: (row: T) => boolean
  /** Compact row height (~40px) for long, scannable lists. */
  dense?: boolean
  /** Extra classes on every body row (e.g. a `group/row` for hover-revealed controls). */
  rowClassName?: string
  /** Shown instead of the table when data is empty. */
  empty?: ReactNode
  /** Dims the rows while refetching with placeholder data. */
  stale?: boolean
  caption?: string
  className?: string
}

/**
 * Sortable table that becomes a card list below 768px (spec: tables → cards on mobile).
 * Sorting is client-side via column.sortValue.
 */
export function ResponsiveTable<T, K extends string = string>({
  data,
  columns,
  getRowKey,
  onRowClick,
  selectedKey,
  initialSort,
  sort: controlledSort,
  onSortChange,
  renderMobileCard,
  groupBy,
  dimRow,
  dense,
  rowClassName,
  empty,
  stale,
  caption,
  className,
}: ResponsiveTableProps<T, K>) {
  const isDesktop = useIsDesktop()
  const accessors = useMemo(() => {
    const out = {} as Record<K, (row: T) => SortValue>
    for (const c of columns) if (c.sortValue) out[c.id] = c.sortValue
    return out
  }, [columns])
  const internal = useSort(data, accessors, initialSort)
  const sort = controlledSort !== undefined ? controlledSort : internal.sort
  const onSort = onSortChange ?? internal.toggleSort
  const rows = useMemo(() => {
    if (controlledSort === undefined) return internal.sorted
    if (!controlledSort || !accessors[controlledSort.key]) return [...data]
    const get = accessors[controlledSort.key]
    return [...data].sort((a, b) => compareValues(get(a), get(b), controlledSort.direction))
  }, [controlledSort, internal.sorted, data, accessors])

  // A sort would scatter a facility's listings across the table, so grouping only holds in natural order.
  const grouping = Boolean(groupBy) && !sort

  if (data.length === 0 && empty) return <>{empty}</>

  if (!isDesktop) {
    return (
      <ul className={cn('space-y-2 transition-opacity', stale && 'opacity-60', className)} aria-label={caption}>
        {rows.map((row) => {
          const key = getRowKey(row)
          const content = renderMobileCard ? (
            renderMobileCard(row)
          ) : (
            <DefaultMobileCard row={row} columns={columns} />
          )
          return (
            <li key={key}>
              {onRowClick ? (
                <button
                  type="button"
                  onClick={() => onRowClick(row)}
                  className={cn(
                    'pressable focus-ring block w-full rounded-xl border border-line bg-surface p-3.5 text-left hover:bg-surface-2',
                    selectedKey === key && 'border-accent-line bg-accent-soft',
                  )}
                >
                  {content}
                </button>
              ) : (
                <div className="rounded-xl border border-line bg-surface p-3.5">{content}</div>
              )}
            </li>
          )
        })}
      </ul>
    )
  }

  return (
    <Table className={cn('transition-opacity', stale && 'opacity-60')} containerClassName={className}>
      {caption && <caption className="sr-only">{caption}</caption>}
      <TableHeader>
        <TableRow>
          {columns.map((c) =>
            c.sortValue ? (
              <SortableHead key={c.id} sortKey={c.id} sort={sort} onSort={onSort} align={c.align} className={c.headClassName}>
                {c.header}
              </SortableHead>
            ) : (
              <TableHead key={c.id} align={c.align} className={c.headClassName}>
                {c.header}
              </TableHead>
            ),
          )}
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((row, i) => {
          const key = getRowKey(row)
          const group = grouping ? groupBy?.(row) : null
          const prevGroup = grouping && i > 0 ? groupBy?.(rows[i - 1]) : null
          const dim = dimRow?.(row)
          return (
            <Fragment key={key}>
              {group && group.key !== prevGroup?.key && (
                <tr>
                  <th
                    scope="colgroup"
                    colSpan={columns.length}
                    className="border-y border-line bg-surface-2 px-4 py-1.5 text-left text-xs font-medium text-fg-2"
                  >
                    {group.label}
                  </th>
                </tr>
              )}
              <TableRow
                interactive={Boolean(onRowClick)}
                selected={selectedKey === key}
                onClick={onRowClick ? () => onRowClick(row) : undefined}
                className={cn(dim && 'text-fg-2', rowClassName)}
              >
                {columns.map((c) => (
                  <TableCell
                    key={c.id}
                    align={c.align}
                    className={cn(dense && 'py-1.5', dim && 'text-fg-2', c.className)}
                  >
                    {c.cell(row)}
                  </TableCell>
                ))}
              </TableRow>
            </Fragment>
          )
        })}
      </TableBody>
    </Table>
  )
}

function DefaultMobileCard<T>({ row, columns }: { row: T; columns: ColumnDef<T, string>[] }) {
  const [first, ...rest] = columns
  return (
    <div className="space-y-2">
      {first && <div className="font-medium text-fg">{first.cell(row)}</div>}
      <dl className="grid grid-cols-2 gap-x-3 gap-y-1.5 text-[13px]">
        {rest
          .filter((c) => c.mobileLabel !== false)
          .map((c) => (
            <div key={c.id} className="min-w-0">
              <dt className="text-xs text-fg-3">{c.mobileLabel ?? c.header}</dt>
              <dd className="num min-w-0 truncate text-fg">{c.cell(row)}</dd>
            </div>
          ))}
      </dl>
    </div>
  )
}
