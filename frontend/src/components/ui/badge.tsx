import { cva, type VariantProps } from 'class-variance-authority'
import { BadgePercent } from 'lucide-react'
import type { HTMLAttributes, ReactNode } from 'react'

import { cn } from '@/lib/cn'
import type { SignalTone } from '@/lib/i18n'

import { Tooltip } from './tooltip'

export const badgeVariants = cva(
  'inline-flex max-w-full shrink-0 items-center gap-1 whitespace-nowrap rounded-full border font-medium leading-none [&_svg]:shrink-0',
  {
    variants: {
      variant: {
        neutral: 'border-line-strong bg-surface-2 text-fg-2',
        outline: 'border-line-strong bg-transparent text-fg-2',
        accent: 'border-accent-line bg-accent-soft text-accent',
        available: 'border-available-line bg-available-soft text-available',
        soldout: 'border-soldout-line bg-soldout-soft text-soldout',
        reserve: 'border-reserve-line bg-reserve-soft text-reserve',
        unknown: 'border-unknown-line bg-unknown-soft text-unknown',
        waitlist: 'border-waitlist-line bg-waitlist-soft text-waitlist',
        danger: 'border-danger-line bg-danger-soft text-danger',
      },
      size: {
        sm: 'h-5 px-1.5 text-[11px] [&_svg]:size-3',
        md: 'h-6 px-2 text-xs [&_svg]:size-3.5',
      },
    },
    defaultVariants: { variant: 'neutral', size: 'md' },
  },
)

export type BadgeVariant = NonNullable<VariantProps<typeof badgeVariants>['variant']>

export interface BadgeProps extends HTMLAttributes<HTMLSpanElement>, VariantProps<typeof badgeVariants> {
  icon?: ReactNode
}

/** Small label pill. For listing/facility status use <StatusBadge>, for promos <PromoBadge>. */
export function Badge({ className, variant, size, icon, children, ...props }: BadgeProps) {
  return (
    <span className={cn(badgeVariants({ variant, size }), className)} {...props}>
      {icon}
      {children != null && <span className="truncate">{children}</span>}
    </span>
  )
}

/** Signal tone (runs, health, severity) → badge variant. */
export const SIGNAL_BADGE_VARIANT: Record<SignalTone, BadgeVariant> = {
  success: 'available',
  warning: 'reserve',
  danger: 'danger',
  neutral: 'neutral',
  info: 'accent',
}

export interface PromoBadgeProps {
  /** Promo text as published (Norwegian, not translated). */
  text?: string | null
  /** Promo price, shown in the tooltip when text is long. */
  promoPrice?: string | null
  size?: 'sm' | 'md'
  className?: string
  /** Max visible characters before truncation (full text in tooltip). */
  maxChars?: number
}

/** «Акция» pill with the operator's promo text; long texts truncate with a tooltip. */
export function PromoBadge({ text, promoPrice, size = 'sm', className, maxChars = 28 }: PromoBadgeProps) {
  if (!text && !promoPrice) return null
  const label = text ?? promoPrice ?? ''
  const short = label.length > maxChars ? `${label.slice(0, maxChars - 1).trimEnd()}…` : label
  const badge = (
    <Badge
      variant="accent"
      size={size}
      icon={<BadgePercent aria-hidden />}
      className={cn('max-w-[18rem]', className)}
      aria-label={`Акция: ${label}${promoPrice && text ? `, ${promoPrice}` : ''}`}
    >
      {short}
    </Badge>
  )
  if (short === label && !(promoPrice && text)) return badge
  return (
    <Tooltip
      content={
        <span>
          {label}
          {promoPrice && text ? <span className="num block text-fg-3">{promoPrice}</span> : null}
        </span>
      }
    >
      <span className="inline-flex" tabIndex={0}>
        {badge}
      </span>
    </Tooltip>
  )
}
