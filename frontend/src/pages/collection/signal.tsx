/** Signal-tone visuals for runs and sources (dot, icon, badge). Colour is never the only carrier. */
import { CircleAlert, CircleCheck, CircleDashed, LoaderCircle, TriangleAlert, type LucideIcon } from 'lucide-react'

import { Badge, SIGNAL_BADGE_VARIANT } from '@/components/ui/badge'
import { cn } from '@/lib/cn'
import type { SignalTone } from '@/lib/i18n'

export const SIGNAL_DOT: Record<SignalTone, string> = {
  success: 'bg-available',
  warning: 'bg-reserve',
  danger: 'bg-danger',
  info: 'bg-accent',
  neutral: 'bg-unknown',
}

export const SIGNAL_TEXT: Record<SignalTone, string> = {
  success: 'text-available',
  warning: 'text-reserve',
  danger: 'text-danger',
  info: 'text-accent',
  neutral: 'text-fg-3',
}

const SIGNAL_ICON: Record<SignalTone, LucideIcon> = {
  success: CircleCheck,
  warning: CircleAlert,
  danger: TriangleAlert,
  info: LoaderCircle,
  neutral: CircleDashed,
}

/** Decorative dot next to a text label (aria-hidden: the label says the same). */
export function SignalDot({ tone, pulse, className }: { tone: SignalTone; pulse?: boolean; className?: string }) {
  return (
    <span className={cn('relative inline-flex size-2 shrink-0', className)} aria-hidden>
      {pulse && <span className={cn('absolute inset-0 animate-pulse-dot rounded-full opacity-60', SIGNAL_DOT[tone])} />}
      <span className={cn('relative inline-block size-2 rounded-full', SIGNAL_DOT[tone])} />
    </span>
  )
}

export function SignalBadge({
  tone,
  label,
  size = 'sm',
  spinning,
  className,
}: {
  tone: SignalTone
  label: string
  size?: 'sm' | 'md'
  /** Spin the icon (running). */
  spinning?: boolean
  className?: string
}) {
  const Icon = SIGNAL_ICON[tone]
  return (
    <Badge
      variant={SIGNAL_BADGE_VARIANT[tone]}
      size={size}
      icon={<Icon aria-hidden className={cn(spinning && 'animate-spin-fast')} />}
      className={className}
    >
      {label}
    </Badge>
  )
}
