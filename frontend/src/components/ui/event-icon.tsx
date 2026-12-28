import {
  ArrowDownRight,
  ArrowDownUp,
  ArrowUpRight,
  BadgePercent,
  CalendarClock,
  CircleCheck,
  CircleSlash2,
  Eye,
  EyeOff,
  Flag,
  PackagePlus,
  Ruler,
  type LucideIcon,
} from 'lucide-react'

import type { EventType } from '@/api/types'
import { cn } from '@/lib/cn'
import type { EventTone } from '@/lib/event-text'

const TYPE_ICON: Record<EventType, LucideIcon> = {
  baseline: Flag,
  listing_appeared: PackagePlus,
  listing_absent: EyeOff,
  listing_gone_confirmed: CircleSlash2,
  listing_returned: Eye,
  became_available: CircleCheck,
  became_unavailable: CircleSlash2,
  count_changed: ArrowDownUp,
  status_changed: ArrowDownUp,
  available_from_changed: CalendarClock,
  price_changed: ArrowDownUp,
  promo_started: BadgePercent,
  promo_ended: BadgePercent,
  promo_changed: BadgePercent,
  capacity_changed: Ruler,
}

const TONE_CLASS: Record<EventTone, string> = {
  available: 'border-available-line bg-available-soft text-available',
  soldout: 'border-soldout-line bg-soldout-soft text-soldout',
  reserve: 'border-reserve-line bg-reserve-soft text-reserve',
  waitlist: 'border-waitlist-line bg-waitlist-soft text-waitlist',
  unknown: 'border-unknown-line bg-unknown-soft text-unknown',
  accent: 'border-accent-line bg-accent-soft text-accent',
  neutral: 'border-line-strong bg-surface-2 text-fg-3',
}

export interface EventIconProps {
  type: EventType | string
  /** From describeEvent(event).tone. */
  tone: EventTone
  /** listing_appeared with available → "freed" icon. */
  direction?: 'freed' | 'taken' | null
  size?: 'sm' | 'md'
  className?: string
}

/** Rounded icon chip for event timelines (decorative; the sentence carries the meaning). */
export function EventIcon({ type, tone, direction, size = 'md', className }: EventIconProps) {
  let Icon = TYPE_ICON[type as EventType] ?? Flag
  // A rise and a fall must differ in shape, not only in colour: «1 → 0» and «1 → 2» both used the
  // same up-down glyph and were told apart by rose vs green alone.
  if (direction === 'freed') Icon = type === 'count_changed' ? ArrowUpRight : CircleCheck
  if (direction === 'taken') Icon = type === 'count_changed' ? ArrowDownRight : CircleSlash2
  return (
    <span
      aria-hidden
      className={cn(
        'grid shrink-0 place-items-center rounded-lg border',
        size === 'sm' ? 'size-6 [&_svg]:size-3.5' : 'size-8 [&_svg]:size-4',
        TONE_CLASS[tone],
        className,
      )}
    >
      <Icon />
    </span>
  )
}
