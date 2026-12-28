import * as TooltipPrimitive from '@radix-ui/react-tooltip'
import { forwardRef, type ComponentPropsWithoutRef, type ElementRef, type ReactNode } from 'react'

import { cn } from '@/lib/cn'

/** Mounted once in App (delay 300 ms, instant on subsequent hovers). */
export function TooltipProvider({ children }: { children: ReactNode }) {
  return (
    <TooltipPrimitive.Provider delayDuration={300} skipDelayDuration={400}>
      {children}
    </TooltipPrimitive.Provider>
  )
}

export const TooltipRoot = TooltipPrimitive.Root
export const TooltipTrigger = TooltipPrimitive.Trigger

export const TooltipContent = forwardRef<
  ElementRef<typeof TooltipPrimitive.Content>,
  ComponentPropsWithoutRef<typeof TooltipPrimitive.Content>
>(function TooltipContent({ className, sideOffset = 6, ...props }, ref) {
  return (
    <TooltipPrimitive.Portal>
      <TooltipPrimitive.Content
        ref={ref}
        sideOffset={sideOffset}
        collisionPadding={8}
        className={cn(
          'z-50 max-w-72 rounded-lg bg-surface-3 px-2.5 py-1.5 text-xs leading-snug text-fg shadow-popover',
          'origin-[var(--radix-tooltip-content-transform-origin)] data-[state=closed]:animate-fade-out data-[state=delayed-open]:animate-pop-in',
          className,
        )}
        {...props}
      />
    </TooltipPrimitive.Portal>
  )
})

export interface TooltipProps {
  content: ReactNode
  children: ReactNode
  side?: 'top' | 'right' | 'bottom' | 'left'
  align?: 'start' | 'center' | 'end'
  /** Skip the tooltip entirely (e.g. text not truncated). */
  disabled?: boolean
}

/**
 * Simple tooltip. The child must be focusable (button, link, or add tabIndex={0}) so keyboard
 * users get the same information. Tooltips enhance; never put the only copy of a value in one.
 */
export function Tooltip({ content, children, side = 'top', align = 'center', disabled }: TooltipProps) {
  if (disabled || content == null || content === '') return <>{children}</>
  return (
    <TooltipPrimitive.Root>
      <TooltipPrimitive.Trigger asChild>{children}</TooltipPrimitive.Trigger>
      <TooltipContent side={side} align={align}>
        {content}
      </TooltipContent>
    </TooltipPrimitive.Root>
  )
}
