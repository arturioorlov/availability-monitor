/**
 * The product's single KPI presentation. Before the design pass every page invented its own:
 * a joined panel on «/», a different joined panel on /prices and four separate bordered cards with
 * leading icons on /facilities/:key — three models for one idea.
 *
 * One model now, used by all three:
 *  - joined card, 1px dividers, one border around the band;
 *  - 1 column below 480px (the Russian labels are long), 2×2 up to 1024px, 4 across above it;
 *  - `auto-rows-fr` + a three-row cell skeleton (label / value / support) so tiles in a row share a
 *    baseline and the bottom of the band is never ragged. Support content is bottom-aligned, which
 *    is what fills the void under tiles that carry no micro-chart.
 *  - no leading icons anywhere (status colour lives in the support row, where it carries data).
 *
 *   <KpiPanel>
 *     <KpiCell label="Свободно боксов сейчас" info="…" value={<KpiValue value={42} />} support={<p>…</p>} />
 *   </KpiPanel>
 */
import { Info } from 'lucide-react'
import type { HTMLAttributes, ReactNode } from 'react'

import { cn } from '@/lib/cn'
import { EMPTY, formatInt } from '@/lib/format'

import { AnimatedNumber } from './animated-number'
import { Skeleton } from './skeleton'
import { Tooltip } from './tooltip'

// `auto-rows-fr` equalises row heights, which only means anything once cells sit SIDE BY SIDE.
// In the single-column phone layout it gave all four stacked cells the height of the tallest —
// ~50px of dead space under three of them, ~200px of empty scroll before any content on a 390px
// screen. Equal rows are therefore opted into at the 2-column breakpoint.
export const KPI_PANEL_GRID =
  'grid auto-rows-auto grid-cols-1 gap-px overflow-hidden rounded-xl border border-line bg-line min-[480px]:auto-rows-fr min-[480px]:grid-cols-2 lg:grid-cols-4'

export function KpiPanel({
  children,
  stale,
  className,
  ...rest
}: {
  children: ReactNode
  stale?: boolean
  className?: string
} & Omit<HTMLAttributes<HTMLDivElement>, 'children' | 'className'>) {
  return (
    <div className={cn(KPI_PANEL_GRID, 'transition-opacity', stale && 'opacity-60', className)} {...rest}>
      {children}
    </div>
  )
}

export interface KpiCellProps {
  label: ReactNode
  /** Definition of the metric, behind an (i) button. */
  info?: ReactNode
  /** Headline row — usually <KpiValue>. */
  value: ReactNode
  /** Bottom row: hint text, a bar, a sparkline. Bottom-aligned across the row. */
  support?: ReactNode
  /** Accessible name for the info button; defaults to the label when it is a plain string. */
  infoLabel?: string
  className?: string
}

export function KpiCell({ label, info, value, support, infoLabel, className }: KpiCellProps) {
  const name = infoLabel ?? (typeof label === 'string' ? label : 'показатель')
  return (
    <div className={cn('flex min-w-0 flex-col bg-surface p-4 sm:p-5', className)}>
      <div className="flex min-h-5 items-start gap-2">
        <p className="min-w-0 flex-1 text-[13px] leading-5 text-fg-2">{label}</p>
        {info && (
          <Tooltip content={info}>
            {/* 22×22 measured on a phone. -m-2/p-2 makes the box 36px without moving the glyph, and
                the inset pseudo-element extends the hit area to ~48px. */}
            <button
              type="button"
              className="focus-ring relative -m-2 shrink-0 rounded p-2 text-fg-3 transition-colors after:absolute after:-inset-1.5 after:content-[''] hover:text-fg"
              aria-label={`Пояснение: ${name}`}
            >
              <Info className="size-3.5" aria-hidden />
            </button>
          </Tooltip>
        )}
      </div>
      <div className="mt-2 flex min-h-9 items-end">{value}</div>
      {/* The reserve keeps support rows on a shared baseline across a row of cells; in one column
          there is no row to align to, so the cell sizes to its content. */}
      <div className="mt-auto min-h-0 pt-2 min-[480px]:min-h-[2.75rem]">{support}</div>
    </div>
  )
}

/**
 * Headline figure + optional unit/denominator suffix.
 *
 * `tone` carries semantics the number itself has, and must agree with how the SAME fact is painted
 * elsewhere: a sold-out facility's «0 свободно» is rose on its /facilities card, so it is rose here
 * too. Use it only where the figure is directional or stateful — a neutral count stays 'fg'.
 */
const VALUE_TONE = {
  fg: 'text-fg',
  'fg-3': 'text-fg-3',
  available: 'text-available',
  soldout: 'text-soldout',
} as const

export type KpiValueTone = keyof typeof VALUE_TONE

export function KpiValue({
  value,
  format = formatInt,
  suffix,
  animate = true,
  tone = 'fg',
}: {
  value: number | null | undefined
  format?: (n: number) => string
  suffix?: ReactNode
  animate?: boolean
  tone?: KpiValueTone
}) {
  return (
    <p className="flex min-w-0 items-baseline gap-1.5">
      <span className={cn('num text-kpi', VALUE_TONE[tone])}>
        {value == null ? EMPTY : animate ? <AnimatedNumber value={value} format={format} /> : format(value)}
      </span>
      {suffix && <span className="num truncate text-sm text-fg-3">{suffix}</span>}
    </p>
  )
}

/** Support-row caption. */
export function KpiHint({ children, className }: { children: ReactNode; className?: string }) {
  return <p className={cn('text-[13px] leading-5 text-fg-3', className)}>{children}</p>
}

export function KpiPanelSkeleton({ cells = 4, label }: { cells?: number; label?: string }) {
  return (
    <div className={KPI_PANEL_GRID} role="status" aria-label={label ?? 'Загрузка показателей'}>
      {Array.from({ length: cells }, (_, i) => (
        <div key={i} className="flex min-w-0 flex-col bg-surface p-4 sm:p-5" aria-hidden>
          <Skeleton className="h-5 w-3/4 max-w-40" />
          <Skeleton className="mt-2 h-9 w-20" />
          <Skeleton className="mt-auto h-[2.75rem] w-5/6" />
        </div>
      ))}
    </div>
  )
}
