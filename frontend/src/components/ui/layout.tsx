import { ArrowLeft, RotateCcw } from 'lucide-react'
import type { HTMLAttributes, ReactNode } from 'react'
import { Link } from 'react-router-dom'

import { cn } from '@/lib/cn'

import { Button } from './button'

// ---------------------------------------------------------------------------------------------
// PageHeader
// ---------------------------------------------------------------------------------------------

export interface PageHeaderProps {
  /** The shell header already shows the route title; use this for a page-specific heading (h2). */
  title?: ReactNode
  /** Small line above the title (operator, district). */
  eyebrow?: ReactNode
  description?: ReactNode
  /** Right side on desktop, below on mobile. */
  actions?: ReactNode
  /** Badges/meta row under the title. */
  meta?: ReactNode
  back?: { to: string; label: string }
  /** e.g. `sm:hidden` when the shell header already shows the same name at wider widths. */
  titleClassName?: string
  className?: string
}

/**
 * In-page header. On list pages usually just description + actions (the shell shows the title);
 * on detail pages the entity name, meta badges and actions.
 */
export function PageHeader({ title, eyebrow, description, actions, meta, back, titleClassName, className }: PageHeaderProps) {
  return (
    <header className={cn('flex flex-col gap-3 md:flex-row md:items-end md:justify-between', className)}>
      <div className="min-w-0 space-y-1.5">
        {back && (
          <Link
            to={back.to}
            className="focus-ring -ml-1 inline-flex items-center gap-1 rounded-md px-1 text-[13px] text-fg-3 transition-colors hover:text-fg"
          >
            <ArrowLeft className="size-3.5" aria-hidden />
            {back.label}
          </Link>
        )}
        {eyebrow && <div className="text-[13px] text-fg-3">{eyebrow}</div>}
        {title && (
          <h2 className={cn('text-xl font-semibold tracking-[-0.02em] text-fg sm:text-2xl', titleClassName)}>{title}</h2>
        )}
        {description && <p className="max-w-[70ch] text-sm leading-6 text-fg-2">{description}</p>}
        {meta && <div className="flex flex-wrap items-center gap-2 pt-1">{meta}</div>}
      </div>
      {actions && <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
    </header>
  )
}

// ---------------------------------------------------------------------------------------------
// Section
// ---------------------------------------------------------------------------------------------

export interface SectionProps extends Omit<HTMLAttributes<HTMLElement>, 'title'> {
  title: ReactNode
  description?: ReactNode
  actions?: ReactNode
  /** Visually hide the heading (still announced). */
  hideTitle?: boolean
}

/** Page section with an h2-level heading and consistent spacing. Sections stack with gap-8 in pages. */
export function Section({ title, description, actions, hideTitle, className, children, ...props }: SectionProps) {
  return (
    <section className={cn('min-w-0 space-y-3', className)} {...props}>
      <div className={cn('flex flex-wrap items-end justify-between gap-x-4 gap-y-2', hideTitle && 'sr-only')}>
        <div className="min-w-0">
          <h2 className="text-base font-semibold tracking-[-0.01em] text-fg">{title}</h2>
          {description && <p className="mt-0.5 text-[13px] leading-5 text-fg-3">{description}</p>}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
      {children}
    </section>
  )
}

// ---------------------------------------------------------------------------------------------
// FilterBar
// ---------------------------------------------------------------------------------------------

export interface FilterBarProps {
  children: ReactNode
  /** Number of non-default filters; shows "Сбросить" when > 0. */
  activeCount?: number
  onReset?: () => void
  /** Right-aligned summary, e.g. "42 позиции". */
  summary?: ReactNode
  className?: string
}

/**
 * One row of filters above the content it scopes (dataviz rule). Wraps on narrow screens.
 *   <FilterBar activeCount={n} onReset={reset} summary={`${rows.length} позиций`}>
 *     <FilterField label="Район"><Select … size="sm" /></FilterField>
 *   </FilterBar>
 */
export function FilterBar({ children, activeCount = 0, onReset, summary, className }: FilterBarProps) {
  return (
    <div role="group" aria-label="Фильтры" className={cn('flex flex-col gap-2', className)}>
      {/* The summary used to sit INSIDE the filter row, stealing a third of the width from the grid:
          on a phone that left «Все рай…» and «Все пло…» truncating their own default labels, and on
          /manual it broke three selects into an L with a hole under the count. It belongs to the
          results, so it gets its own right-aligned line above them. */}
      {summary && <div className="num self-end text-[13px] leading-5 text-fg-3">{summary}</div>}
      <div className="flex flex-wrap items-end gap-x-3 gap-y-2.5">
        {/* Equal tracks: content-sized controls gave the row four different widths and no rhythm.
            auto-fit collapses the unused tracks, so 3 filters fill the band as evenly as 4 do.
            `[&>*]:min-w-0` is load-bearing: a grid item's default `min-width:auto` lets a wide child
            (a 4-option SegmentedControl) size the track to its content and paint across its
            neighbour. Give a genuinely wide field `sm:col-span-2` instead of letting it overflow. */}
        <div className="grid min-w-0 flex-1 grid-cols-2 items-end gap-x-3 gap-y-2.5 [&>*]:min-w-0 sm:grid-cols-[repeat(auto-fit,minmax(11rem,1fr))]">
          {children}
        </div>
        {onReset && activeCount > 0 && (
          <Button variant="ghost" size="sm" onClick={onReset} className="text-fg-3">
            <RotateCcw aria-hidden />
            Сбросить
          </Button>
        )}
      </div>
    </div>
  )
}

export interface FilterFieldProps {
  label: ReactNode
  children: ReactNode
  className?: string
  /** For controls with an id (Select id=…); otherwise give the control an aria-label. */
  htmlFor?: string
}

/** Small caption above a filter control. On phones, filters take full width in 2 columns. */
export function FilterField({ label, children, className, htmlFor }: FilterFieldProps) {
  return (
    <div className={cn('flex min-w-0 flex-col gap-1', className)}>
      <label htmlFor={htmlFor} className="truncate text-xs font-medium text-fg-3">
        {label}
      </label>
      {/* Second guard for the same failure: whatever the child's intrinsic width, it scrolls inside
          its track rather than escaping it. Focus rings need the 2px of padding room. */}
      <div className="scrollbar-thin -m-0.5 min-w-0 overflow-x-auto p-0.5">{children}</div>
    </div>
  )
}

// ---------------------------------------------------------------------------------------------
// AvailabilityBar (meter)
// ---------------------------------------------------------------------------------------------

export interface AvailabilityBarProps {
  /** Free listings or units. */
  available: number | null | undefined
  total: number | null | undefined
  /** Show "9 из 20" text next to the bar. */
  showLabel?: boolean
  className?: string
  /** Accessible name, e.g. "Свободно позиций". */
  label?: string
}

/**
 * Share of free listings: the filled part is "available" green on a track tinted the same hue;
 * a fully sold-out facility shows an empty rose-tinted track. Unknown → dashed neutral track.
 */
export function AvailabilityBar({ available, total, showLabel = true, className, label = 'Свободно' }: AvailabilityBarProps) {
  const known = available != null && total != null && total > 0
  const ratio = known ? Math.min(1, Math.max(0, available / total)) : 0
  const soldOut = known && available === 0
  return (
    <div className={cn('flex items-center gap-2.5', className)}>
      <div
        role="meter"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={known ? total : undefined}
        aria-valuenow={known ? available : undefined}
        aria-valuetext={known ? `${available} из ${total}` : 'нет данных'}
        className={cn(
          'relative h-1.5 min-w-12 flex-1 overflow-hidden rounded-full',
          !known && 'border border-dashed border-line-strong',
          known && (soldOut ? 'bg-soldout-soft' : 'bg-available-soft'),
          // A tint alone can lose its edge on a near-white card; the inset ring gives the empty
          // sold-out track a definite boundary at any tint, so it never reads as "bar failed to render".
          soldOut && 'shadow-[inset_0_0_0_1px_var(--soldout-line)]',
        )}
      >
        {known && ratio > 0 && (
          <div
            className="absolute inset-y-0 left-0 rounded-full bg-available"
            style={{ width: `max(${ratio * 100}%, 6px)` }}
          />
        )}
      </div>
      {showLabel && (
        <span className="num shrink-0 text-xs text-fg-3">
          {known ? (
            <>
              <span className={cn('font-medium', soldOut ? 'text-soldout' : 'text-fg')}>{available}</span> из {total}
            </>
          ) : (
            '—'
          )}
        </span>
      )}
    </div>
  )
}
