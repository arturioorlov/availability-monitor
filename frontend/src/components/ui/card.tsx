import { Slot } from '@radix-ui/react-slot'
import { forwardRef, type HTMLAttributes, type ReactNode } from 'react'

import { cn } from '@/lib/cn'

export interface CardProps extends HTMLAttributes<HTMLDivElement> {
  /** Hover lift for clickable cards (wrap in a <Link> or pass asChild). */
  interactive?: boolean
  asChild?: boolean
}

/**
 * Surface container: 1px hairline border, 14px radius, no shadow by default.
 * Don't nest cards; inside a card use <Separator/> or bg-inset blocks.
 */
export const Card = forwardRef<HTMLDivElement, CardProps>(function Card(
  { className, interactive, asChild, ...props },
  ref,
) {
  const Comp = asChild ? Slot : 'div'
  return (
    <Comp
      ref={ref}
      className={cn(
        'relative rounded-xl border border-line bg-surface',
        interactive &&
          'focus-ring block transition-[background-color,border-color,transform] duration-150 ease-out hover:border-line-strong hover:bg-surface-2 active:scale-[0.995]',
        className,
      )}
      {...props}
    />
  )
})

export interface CardHeaderProps extends Omit<HTMLAttributes<HTMLDivElement>, 'title'> {
  title?: ReactNode
  description?: ReactNode
  /** Right-aligned controls (buttons, segmented control). */
  actions?: ReactNode
}

/** Title row. Either pass title/description/actions, or custom children. */
export function CardHeader({ className, title, description, actions, children, ...props }: CardHeaderProps) {
  return (
    <div className={cn('flex items-start justify-between gap-3 px-4 pt-4 sm:px-5 sm:pt-5', className)} {...props}>
      {children ?? (
        <div className="min-w-0 space-y-0.5">
          {title && <CardTitle>{title}</CardTitle>}
          {description && <CardDescription>{description}</CardDescription>}
        </div>
      )}
      {/* min-w-0 + flex-wrap, not shrink-0: three controls in one card header overflowed a 390px
          phone instead of wrapping onto a second line. */}
      {actions && <div className="flex min-w-0 flex-wrap items-center justify-end gap-2">{actions}</div>}
    </div>
  )
}

export function CardTitle({ className, ...props }: HTMLAttributes<HTMLHeadingElement>) {
  return <h3 className={cn('text-[15px] font-semibold leading-6 tracking-[-0.01em] text-fg', className)} {...props} />
}

export function CardDescription({ className, ...props }: HTMLAttributes<HTMLParagraphElement>) {
  return <p className={cn('text-[13px] leading-5 text-fg-3', className)} {...props} />
}

export function CardContent({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn('px-4 py-4 sm:px-5', className)} {...props} />
}

export function CardFooter({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn('flex items-center gap-2 border-t border-line px-4 py-3 text-[13px] text-fg-3 sm:px-5', className)}
      {...props}
    />
  )
}
