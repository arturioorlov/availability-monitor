/**
 * Small page-local building blocks for the facility pages.
 */
import { BadgePercent, EyeOff } from 'lucide-react'
import { useMemo, useRef, type ReactNode } from 'react'

import type { Listing } from '@/api/types'
import { Badge } from '@/components/ui/badge'
import { StatusBadge } from '@/components/ui/status-badge'
import { cn } from '@/lib/cn'
import { formatDate } from '@/lib/format'

import { isListingPresent } from './listings'

/** Card-like panel title row with an h2 (pages have the shell h1, so panels start at h2). */
export function PanelHeader({
  title,
  description,
  actions,
  id,
  className,
}: {
  title: ReactNode
  description?: ReactNode
  actions?: ReactNode
  id?: string
  className?: string
}) {
  return (
    <div className={cn('flex flex-wrap items-start justify-between gap-x-3 gap-y-2 px-4 pt-4 sm:px-5 sm:pt-5', className)}>
      <div className="min-w-0 space-y-0.5">
        <h2 id={id} className="text-[15px] font-semibold leading-6 tracking-[-0.01em] text-fg">
          {title}
        </h2>
        {description && <p className="text-[13px] leading-5 text-fg-3">{description}</p>}
      </div>
      {actions && <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
    </div>
  )
}

/** Listing status, or "Нет на сайте" for listings that disappeared from the source. */
export function ListingStatusBadge({ listing, size = 'sm' }: { listing: Listing; size?: 'sm' | 'md' }) {
  if (!isListingPresent(listing)) {
    const since = listing.state?.absent_since
    return (
      <Badge variant="unknown" size={size} icon={<EyeOff aria-hidden />} title="Позиция пропала с сайта источника" className="num">
        {since ? `Нет на сайте с ${formatDate(since)}` : 'Нет на сайте'}
      </Badge>
    )
  }
  const s = listing.state
  return (
    <StatusBadge
      status={s?.status}
      availableFrom={s?.available_from}
      count={listing.granularity === 'type' ? s?.available_count : null}
      size={size}
    />
  )
}

/**
 * Non-interactive promo pill for rows and cards that are themselves clickable (the shared PromoBadge
 * adds a focusable tooltip trigger, which must not nest inside a button or clickable row).
 * The full Norwegian text is in `title` and in the listing drawer.
 */
/** `muted`: this is the column's dominant value — render it quietly so the exceptions stand out. */
export function PromoPill({ text, muted, className }: { text: string; muted?: boolean; className?: string }) {
  return (
    <Badge
      variant={muted ? 'neutral' : 'accent'}
      size="sm"
      icon={<BadgePercent aria-hidden />}
      title={text}
      aria-label={`Акция: ${text}`}
      className={cn('max-w-[13rem]', muted && 'border-transparent bg-transparent text-fg-3', className)}
    >
      {text}
    </Badge>
  )
}

/**
 * Focus return for Radix Dialog/Sheet opened without a DialogTrigger (controlled `open`): Radix then
 * focuses its (missing) trigger on close, which drops focus to <body>. Spread the handlers onto
 * DialogContent/SheetContent to return focus to whatever opened it (table row, button).
 */
export function useReturnFocus() {
  const opener = useRef<HTMLElement | null>(null)
  return useMemo(
    () => ({
      onOpenAutoFocus: () => {
        const active = document.activeElement
        opener.current = active instanceof HTMLElement && active !== document.body ? active : null
      },
      onCloseAutoFocus: (event: Event) => {
        const el = opener.current
        opener.current = null
        if (el?.isConnected) {
          event.preventDefault()
          el.focus({ preventScroll: true })
        }
      },
    }),
    [],
  )
}

/** Label/value row for fact lists. */
export function Fact({ label, children, className }: { label: ReactNode; children: ReactNode; className?: string }) {
  return (
    <div className={cn('grid grid-cols-[8rem_minmax(0,1fr)] gap-x-4 py-2.5 text-[13px] leading-5', className)}>
      <dt className="text-fg-3">{label}</dt>
      <dd className="min-w-0 text-fg [overflow-wrap:anywhere]">{children}</dd>
    </div>
  )
}
