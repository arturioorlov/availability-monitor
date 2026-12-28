import {
  CalendarClock,
  CircleCheck,
  CircleDashed,
  CircleHelp,
  CircleSlash2,
  Hourglass,
  type LucideIcon,
} from 'lucide-react'

import type { FacilityState, ListingStatus } from '@/api/types'
import { cn } from '@/lib/cn'
import { formatDate, formatInt } from '@/lib/format'
import {
  FACILITY_STATE_LABELS,
  FACILITY_STATE_TONE,
  LISTING_STATUS_HINTS,
  LISTING_STATUS_LABELS,
  LISTING_STATUS_TONE,
  type StatusTone,
} from '@/lib/i18n'

import { Badge } from './badge'

/** Icon per tone: status is never colour-only. */
export const STATUS_TONE_ICON: Record<StatusTone, LucideIcon> = {
  available: CircleCheck,
  soldout: CircleSlash2,
  reserve: CalendarClock,
  waitlist: Hourglass,
  unknown: CircleHelp,
}

const LISTING_ICON: Record<ListingStatus, LucideIcon> = {
  available: CircleCheck,
  rented: CircleSlash2,
  reserve_from: CalendarClock,
  waitlist: Hourglass,
  listed: CircleDashed,
  unknown: CircleHelp,
}

/** Text colour class per tone (for icons/dots next to text). */
export const STATUS_TONE_TEXT: Record<StatusTone, string> = {
  available: 'text-available',
  soldout: 'text-soldout',
  reserve: 'text-reserve',
  waitlist: 'text-waitlist',
  unknown: 'text-unknown',
}

/** Background colour class per tone (bars, dots). */
export const STATUS_TONE_BG: Record<StatusTone, string> = {
  available: 'bg-available',
  soldout: 'bg-soldout',
  reserve: 'bg-reserve',
  waitlist: 'bg-waitlist',
  unknown: 'bg-unknown',
}

export interface StatusBadgeProps {
  /** Listing status from the API. Unknown strings fall back to "Нет данных". */
  status?: ListingStatus | string | null
  /** Or a derived facility state (takes precedence when set). */
  facilityState?: FacilityState
  /** reserve_from: "Освободится 1 окт". */
  availableFrom?: string | null
  /** available with a count: "Свободно · 3". */
  count?: number | null
  size?: 'sm' | 'md'
  /** Icon only (still has an accessible label + title). */
  iconOnly?: boolean
  className?: string
}

/**
 * Status → colour + icon + Russian label, e.g.
 *   <StatusBadge status="available" count={2} />         Свободно · 2
 *   <StatusBadge status="reserve_from" availableFrom="2026-10-01" />   Освободится 1 окт
 *   <StatusBadge facilityState="soldout" />               Всё занято
 */
export function StatusBadge({
  status,
  facilityState,
  availableFrom,
  count,
  size = 'md',
  iconOnly = false,
  className,
}: StatusBadgeProps) {
  let tone: StatusTone
  let label: string
  let hint: string | undefined
  let Icon: LucideIcon

  if (facilityState) {
    tone = FACILITY_STATE_TONE[facilityState]
    label = FACILITY_STATE_LABELS[facilityState]
    Icon = STATUS_TONE_ICON[tone]
  } else {
    const s = (status && status in LISTING_STATUS_LABELS ? status : 'unknown') as ListingStatus
    tone = LISTING_STATUS_TONE[s]
    label = LISTING_STATUS_LABELS[s]
    hint = LISTING_STATUS_HINTS[s]
    Icon = LISTING_ICON[s]
    if (s === 'reserve_from' && availableFrom) label = `Освободится ${formatDate(availableFrom)}`
    if (s === 'available' && count != null && count > 1) label = `${label} · ${formatInt(count)}`
  }

  if (iconOnly) {
    return (
      <span
        role="img"
        aria-label={label}
        title={label}
        className={cn('inline-flex shrink-0', STATUS_TONE_TEXT[tone], className)}
      >
        <Icon className={size === 'sm' ? 'size-3.5' : 'size-4'} aria-hidden />
      </span>
    )
  }

  return (
    <Badge variant={tone} size={size} icon={<Icon aria-hidden />} title={hint} className={cn('num', className)}>
      {label}
    </Badge>
  )
}

/** Small coloured dot + icon-free label for dense lists (still text-labelled). */
export function StatusDot({ tone, className, pulse }: { tone: StatusTone; className?: string; pulse?: boolean }) {
  return (
    <span
      aria-hidden
      className={cn('inline-block size-2 shrink-0 rounded-full', STATUS_TONE_BG[tone], pulse && 'animate-pulse-dot', className)}
    />
  )
}
