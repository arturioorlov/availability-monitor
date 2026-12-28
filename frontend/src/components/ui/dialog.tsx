import * as DialogPrimitive from '@radix-ui/react-dialog'
import { X } from 'lucide-react'
import { forwardRef, useRef, type ComponentPropsWithoutRef, type ElementRef, type HTMLAttributes, type ReactNode } from 'react'

import { cn } from '@/lib/cn'

export const Dialog = DialogPrimitive.Root
export const DialogTrigger = DialogPrimitive.Trigger
export const DialogClose = DialogPrimitive.Close

const Overlay = forwardRef<ElementRef<typeof DialogPrimitive.Overlay>, ComponentPropsWithoutRef<typeof DialogPrimitive.Overlay>>(
  function Overlay({ className, ...props }, ref) {
    return (
      <DialogPrimitive.Overlay
        ref={ref}
        className={cn(
          'fixed inset-0 z-50 bg-overlay backdrop-blur-[2px] data-[state=open]:animate-fade-in data-[state=closed]:animate-fade-out',
          className,
        )}
        {...props}
      />
    )
  },
)

export interface DialogContentProps extends Omit<ComponentPropsWithoutRef<typeof DialogPrimitive.Content>, 'title'> {
  title: ReactNode
  description?: ReactNode
  size?: 'sm' | 'md' | 'lg'
  /** Hide the visible header (title stays for screen readers). */
  hideHeader?: boolean
}

const sizes = { sm: 'max-w-sm', md: 'max-w-lg', lg: 'max-w-2xl' }

/**
 * Centered modal. Use sparingly (confirmations, short forms); detail views belong in <Sheet>.
 *   <Dialog open={open} onOpenChange={setOpen}><DialogContent title="Новое наблюдение">…</DialogContent></Dialog>
 */
export const DialogContent = forwardRef<ElementRef<typeof DialogPrimitive.Content>, DialogContentProps>(function DialogContent(
  { className, children, title, description, size = 'md', hideHeader, ...props },
  ref,
) {
  return (
    <DialogPrimitive.Portal>
      <Overlay />
      <DialogPrimitive.Content
        ref={ref}
        className={cn(
          'fixed left-1/2 top-1/2 z-50 flex max-h-[calc(100dvh-2rem)] w-[calc(100vw-2rem)] -translate-x-1/2 -translate-y-1/2 flex-col rounded-2xl border border-line bg-surface shadow-popover outline-none',
          'data-[state=open]:animate-dialog-in data-[state=closed]:animate-dialog-out',
          sizes[size],
          className,
        )}
        {...(description ? {} : { 'aria-describedby': undefined })}
        {...props}
      >
        <div className={cn('flex items-start justify-between gap-4 px-5 pb-2 pt-5', hideHeader && 'sr-only')}>
          <div className="min-w-0 space-y-1">
            {/* Dialogs hold forms: Radix's default (first field) is the right focus target there. */}
            <DialogPrimitive.Title className="text-base font-semibold tracking-[-0.01em] text-fg">{title}</DialogPrimitive.Title>
            {description && <DialogPrimitive.Description className="text-[13px] text-fg-3">{description}</DialogPrimitive.Description>}
          </div>
          <DialogPrimitive.Close
            className="focus-ring pressable -mr-1.5 -mt-1 grid size-8 shrink-0 place-items-center rounded-lg text-fg-3 hover:bg-surface-2 hover:text-fg"
            aria-label="Закрыть"
          >
            <X className="size-4" aria-hidden />
          </DialogPrimitive.Close>
        </div>
        <div className="scrollbar-thin min-h-0 flex-1 overflow-y-auto px-5 pb-5 pt-2">{children}</div>
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  )
})

export function DialogFooter({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn('mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end', className)} {...props} />
}

// ---------------------------------------------------------------------------------------------
// Sheet (drawer)
// ---------------------------------------------------------------------------------------------

export const Sheet = DialogPrimitive.Root
export const SheetTrigger = DialogPrimitive.Trigger
export const SheetClose = DialogPrimitive.Close

export interface SheetContentProps extends Omit<ComponentPropsWithoutRef<typeof DialogPrimitive.Content>, 'title'> {
  title: ReactNode
  description?: ReactNode
  /** 'right' panel on desktop; 'bottom' sheet. Default 'auto': right on ≥768px, bottom on phones. */
  side?: 'right' | 'bottom' | 'auto'
  /** Width of the right panel (default 32rem). */
  width?: string
  /** Extra content in the header row (badges, actions). */
  headerExtra?: ReactNode
}

/**
 * Side drawer for details (e.g. listing price/status history).
 *   <Sheet open={id != null} onOpenChange={(o) => !o && setId(null)}>
 *     <SheetContent title="Large 6 m2 #130" description="facilities_2">…</SheetContent>
 *   </Sheet>
 */
export const SheetContent = forwardRef<ElementRef<typeof DialogPrimitive.Content>, SheetContentProps>(function SheetContent(
  { className, children, title, description, side = 'auto', width = '32rem', headerExtra, style, onOpenAutoFocus, ...props },
  ref,
) {
  // Radix focuses the first tabbable element, which is «Закрыть» — so the drawer opened with a teal
  // ring around "close". Focus lands on the title instead; the close button stays first in tab order.
  const titleRef = useRef<HTMLHeadingElement>(null)
  const handleOpenAutoFocus = (event: Event) => {
    onOpenAutoFocus?.(event)
    if (event.defaultPrevented) return
    event.preventDefault()
    titleRef.current?.focus({ preventScroll: true })
  }
  const sideClass =
    side === 'right'
      ? 'inset-y-0 right-0 h-dvh w-full border-l data-[state=open]:animate-sheet-in-right data-[state=closed]:animate-sheet-out-right'
      : side === 'bottom'
        ? 'inset-x-0 bottom-0 max-h-[88dvh] rounded-t-2xl border-t data-[state=open]:animate-sheet-in-bottom data-[state=closed]:animate-sheet-out-bottom'
        : [
            'inset-x-0 bottom-0 max-h-[88dvh] rounded-t-2xl border-t data-[state=open]:animate-sheet-in-bottom data-[state=closed]:animate-sheet-out-bottom',
            'md:inset-x-auto md:inset-y-0 md:right-0 md:h-dvh md:max-h-none md:w-full md:rounded-none md:border-l md:border-t-0',
            'md:data-[state=open]:animate-sheet-in-right md:data-[state=closed]:animate-sheet-out-right',
          ].join(' ')
  return (
    <DialogPrimitive.Portal>
      <Overlay />
      <DialogPrimitive.Content
        ref={ref}
        className={cn('fixed z-50 flex flex-col border-line bg-surface shadow-popover outline-none', sideClass, className)}
        style={{ maxWidth: side === 'bottom' ? undefined : width, ...style }}
        {...(description ? {} : { 'aria-describedby': undefined })}
        onOpenAutoFocus={handleOpenAutoFocus}
        {...props}
      >
        {side !== 'right' && (
          <div className={cn('mx-auto mt-2 h-1 w-10 shrink-0 rounded-full bg-line-strong', side === 'auto' && 'md:hidden')} aria-hidden />
        )}
        <div className="flex items-start justify-between gap-3 border-b border-line px-5 pb-4 pt-4">
          <div className="min-w-0 space-y-1">
            <DialogPrimitive.Title ref={titleRef} tabIndex={-1} className="text-base font-semibold tracking-[-0.01em] text-fg outline-none">
              {title}
            </DialogPrimitive.Title>
            {description && <DialogPrimitive.Description className="text-[13px] text-fg-3">{description}</DialogPrimitive.Description>}
            {headerExtra && <div className="flex flex-wrap items-center gap-2 pt-1">{headerExtra}</div>}
          </div>
          <DialogPrimitive.Close
            className="focus-ring pressable -mr-1.5 grid size-8 shrink-0 place-items-center rounded-lg text-fg-3 hover:bg-surface-2 hover:text-fg"
            aria-label="Закрыть"
          >
            <X className="size-4" aria-hidden />
          </DialogPrimitive.Close>
        </div>
        <div className="scrollbar-thin min-h-0 flex-1 overflow-y-auto px-5 py-5">{children}</div>
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  )
})
