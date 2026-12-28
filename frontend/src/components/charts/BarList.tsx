import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'

import { EmptyState } from '@/components/ui/states'
import { cn } from '@/lib/cn'
import { formatInt } from '@/lib/format'

import { resolveColor, useChartTheme, type ChartColor } from './theme'

export interface BarListItem {
  key: string
  label: ReactNode
  value: number | null | undefined
  /** Small text after the label (operator, district). */
  sublabel?: ReactNode
  /** Right-aligned text instead of the formatted value (e.g. "9 из 20"). */
  valueText?: ReactNode
  href?: string
  onClick?: () => void
  /** Bar colour: default series slot 1 (one series = one colour); status tones when the bar means status. */
  color?: ChartColor
}

export interface BarListProps {
  items: readonly BarListItem[]
  /** Accessible name of the list, e.g. "События за 7 дней по площадкам". */
  ariaLabel: string
  valueFormat?: (n: number) => string
  /** Scale maximum (default: the largest value). Use a shared max to compare lists. */
  max?: number
  /** 'desc' sorts by value (nulls last); 'none' keeps the given order. */
  sort?: 'desc' | 'none'
  /** Show only the first N items + "ещё N" line. */
  limit?: number
  color?: ChartColor
  emptyMessage?: ReactNode
  className?: string
}

/**
 * Ranked horizontal bars in plain HTML: label and value on one line, a 6px bar underneath with a 4px
 * rounded end. For "top N" lists (events per facility, price per m² per operator).
 * Rows with href/onClick are links/buttons with hover and focus states. Values are always visible
 * as text, so the bars never gate information.
 */
export function BarList({
  items,
  ariaLabel,
  valueFormat = formatInt,
  max,
  sort = 'desc',
  limit,
  color = 1,
  emptyMessage = 'Нет данных',
  className,
}: BarListProps) {
  const theme = useChartTheme()
  if (items.length === 0) return <EmptyState compact title={emptyMessage} className={className} />

  const sorted =
    sort === 'desc'
      ? [...items].sort((a, b) => (b.value ?? Number.NEGATIVE_INFINITY) - (a.value ?? Number.NEGATIVE_INFINITY))
      : items
  const visible = limit ? sorted.slice(0, limit) : sorted
  const hidden = sorted.length - visible.length
  const scaleMax = max ?? Math.max(0, ...items.map((i) => i.value ?? 0))

  return (
    <div className={cn('min-w-0', className)}>
      <ul className="space-y-1" aria-label={ariaLabel}>
        {visible.map((item) => {
          const v = item.value
          const ratio = v != null && scaleMax > 0 ? Math.max(0, Math.min(1, v / scaleMax)) : 0
          const barColor = resolveColor(theme, item.color ?? color, 1)
          const content = (
            <>
              <div className="flex min-w-0 items-baseline justify-between gap-3">
                <span className="min-w-0 truncate text-[13px] text-fg">
                  {item.label}
                  {item.sublabel && <span className="ml-1.5 text-xs text-fg-3">{item.sublabel}</span>}
                </span>
                <span className="num shrink-0 text-[13px] font-medium text-fg">
                  {item.valueText ?? (v != null ? valueFormat(v) : '—')}
                </span>
              </div>
              <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-inset" aria-hidden>
                {ratio > 0 && (
                  <div
                    className="h-full rounded-r-[4px] transition-[width] duration-500 ease-out"
                    style={{ width: `max(${ratio * 100}%, 4px)`, backgroundColor: barColor }}
                  />
                )}
              </div>
            </>
          )
          const rowClass = 'block w-full rounded-lg px-2 py-1.5 text-left'
          return (
            <li key={item.key}>
              {item.href ? (
                <Link to={item.href} onClick={item.onClick} className={cn(rowClass, 'focus-ring transition-colors hover:bg-surface-2')}>
                  {content}
                </Link>
              ) : item.onClick ? (
                <button type="button" onClick={item.onClick} className={cn(rowClass, 'focus-ring transition-colors hover:bg-surface-2')}>
                  {content}
                </button>
              ) : (
                <div className={rowClass}>{content}</div>
              )}
            </li>
          )
        })}
      </ul>
      {hidden > 0 && <p className="num mt-1 px-2 text-xs text-fg-3">и ещё {formatInt(hidden)}</p>}
    </div>
  )
}
