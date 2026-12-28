import * as SeparatorPrimitive from '@radix-ui/react-separator'
import * as SwitchPrimitive from '@radix-ui/react-switch'
import * as ScrollAreaPrimitive from '@radix-ui/react-scroll-area'
import { forwardRef, type ComponentPropsWithoutRef, type ElementRef } from 'react'

import { cn } from '@/lib/cn'

export const Separator = forwardRef<ElementRef<typeof SeparatorPrimitive.Root>, ComponentPropsWithoutRef<typeof SeparatorPrimitive.Root>>(
  function Separator({ className, orientation = 'horizontal', decorative = true, ...props }, ref) {
    return (
      <SeparatorPrimitive.Root
        ref={ref}
        decorative={decorative}
        orientation={orientation}
        className={cn('shrink-0 bg-line', orientation === 'horizontal' ? 'h-px w-full' : 'h-full w-px', className)}
        {...props}
      />
    )
  },
)

/** Toggle switch: <Switch checked={onlyAvailable} onCheckedChange={setOnlyAvailable} id="only-available" /> + <Label htmlFor>. */
export const Switch = forwardRef<ElementRef<typeof SwitchPrimitive.Root>, ComponentPropsWithoutRef<typeof SwitchPrimitive.Root>>(
  function Switch({ className, ...props }, ref) {
    return (
      <SwitchPrimitive.Root
        ref={ref}
        className={cn(
          'focus-ring peer inline-flex h-5 w-9 shrink-0 items-center rounded-full border border-transparent transition-colors duration-150',
          'bg-line-strong data-[state=checked]:bg-accent disabled:cursor-not-allowed disabled:opacity-50',
          className,
        )}
        {...props}
      >
        <SwitchPrimitive.Thumb
          className={cn(
            // Resting thumb must read as EMPTY. bg-fg-2 in the LIGHT theme is a dark slate knob on a
            // light track — the universal look of an ON toggle, so «Только свободные» looked applied
            // when it was not. Light now gets a pale knob with a defined edge; dark keeps the light
            // knob on a dark track, which already read correctly.
            'pointer-events-none block size-4 rounded-full shadow-raised transition duration-200 ease-out',
            'translate-x-0.5 border border-line-strong bg-surface dark:border-transparent dark:bg-fg-2',
            'data-[state=checked]:translate-x-[18px] data-[state=checked]:border-transparent data-[state=checked]:bg-on-accent',
          )}
        />
      </SwitchPrimitive.Root>
    )
  },
)

/** Styled scroll area for long lists inside fixed-height panels. */
export const ScrollArea = forwardRef<ElementRef<typeof ScrollAreaPrimitive.Root>, ComponentPropsWithoutRef<typeof ScrollAreaPrimitive.Root>>(
  function ScrollArea({ className, children, ...props }, ref) {
    return (
      <ScrollAreaPrimitive.Root ref={ref} className={cn('relative overflow-hidden', className)} {...props}>
        <ScrollAreaPrimitive.Viewport className="size-full rounded-[inherit]">{children}</ScrollAreaPrimitive.Viewport>
        <ScrollAreaPrimitive.Scrollbar orientation="vertical" className="flex w-2 touch-none select-none p-px">
          <ScrollAreaPrimitive.Thumb className="relative flex-1 rounded-full bg-line-strong" />
        </ScrollAreaPrimitive.Scrollbar>
        <ScrollAreaPrimitive.Corner />
      </ScrollAreaPrimitive.Root>
    )
  },
)
