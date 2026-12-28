import { Slot } from '@radix-ui/react-slot'
import { cva, type VariantProps } from 'class-variance-authority'
import { forwardRef, type ButtonHTMLAttributes } from 'react'

import { cn } from '@/lib/cn'

export const buttonVariants = cva(
  [
    'pressable focus-ring relative inline-flex shrink-0 select-none items-center justify-center gap-2 whitespace-nowrap font-medium',
    'disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0',
  ],
  {
    variants: {
      variant: {
        /** One per view: the main action. */
        primary: 'bg-accent text-on-accent hover:bg-accent-hover shadow-raised',
        /** Default for most actions. */
        secondary: 'border border-line-strong bg-surface-2 text-fg hover:bg-surface-3',
        outline: 'border border-line-strong bg-transparent text-fg hover:bg-surface-2',
        ghost: 'bg-transparent text-fg-2 hover:bg-surface-2 hover:text-fg',
        danger: 'border border-danger-line bg-danger-soft text-danger hover:bg-surface-3',
        link: 'h-auto px-0 text-accent underline-offset-4 hover:underline active:scale-100',
      },
      size: {
        xs: 'h-7 rounded-md px-2 text-xs [&_svg]:size-3.5',
        sm: 'h-8 rounded-lg px-3 text-[13px] [&_svg]:size-4',
        md: 'h-9 rounded-lg px-3.5 text-sm [&_svg]:size-4',
        lg: 'h-11 rounded-xl px-5 text-[15px] [&_svg]:size-[18px]',
        icon: 'size-9 rounded-lg [&_svg]:size-[18px]',
        'icon-sm': 'size-8 rounded-lg [&_svg]:size-4',
        'icon-xs': 'size-7 rounded-md [&_svg]:size-3.5',
      },
    },
    compoundVariants: [{ variant: 'link', className: 'h-auto px-0' }],
    defaultVariants: { variant: 'secondary', size: 'md' },
  },
)

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement>, VariantProps<typeof buttonVariants> {
  /** Render the child element (e.g. <Link>) with button styles. */
  asChild?: boolean
  /** Shows a spinner, keeps the width, disables the button. */
  loading?: boolean
}

/**
 * <Button variant="primary" size="md" loading={m.isPending}>Сохранить</Button>
 * <Button asChild variant="ghost"><Link to="/events">Все события</Link></Button>
 * Icon-only buttons need aria-label.
 */
export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { className, variant, size, asChild = false, loading = false, disabled, children, type, ...props },
  ref,
) {
  const Comp = asChild ? Slot : 'button'
  return (
    <Comp
      ref={ref}
      className={cn(buttonVariants({ variant, size }), className)}
      disabled={asChild ? undefined : disabled || loading}
      aria-busy={loading || undefined}
      type={asChild ? undefined : (type ?? 'button')}
      {...props}
    >
      {asChild ? (
        children
      ) : (
        <>
          {loading && (
            <span className="absolute inset-0 grid place-items-center" aria-hidden>
              <Spinner />
            </span>
          )}
          <span className={cn('inline-flex items-center gap-[inherit]', loading && 'invisible')}>{children}</span>
        </>
      )}
    </Comp>
  )
})

export function Spinner({ className }: { className?: string }) {
  return (
    <svg className={cn('size-4 animate-spin-fast', className)} viewBox="0 0 16 16" fill="none" aria-hidden>
      <circle cx="8" cy="8" r="6.25" stroke="currentColor" strokeOpacity="0.25" strokeWidth="1.5" />
      <path d="M14.25 8A6.25 6.25 0 0 0 8 1.75" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  )
}
